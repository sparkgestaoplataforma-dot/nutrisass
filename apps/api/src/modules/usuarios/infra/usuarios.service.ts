import bcrypt from "bcryptjs";
import {
  normalizarCpf,
  PERFIS_ADMINISTRADORES,
  PERFIS_CLINICOS,
  type CreateUsuarioInput,
  type Perfil,
  type UpdateMeuPerfilInput,
  type UpdateUsuarioInput,
} from "@nutricao/shared";
import { env } from "@/config/env";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { travarClinica } from "@/modules/vinculos/infra/vinculos.service";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import { gerarToken, hashToken } from "@/shared/utils/token";
import { redisDel, redisGet, redisGetDel, redisSetComValidade } from "@/shared/providers/redis";
import { enviarEmail } from "@/shared/providers/email";
import { emailRedefinicaoSenha } from "./usuarios.emails.js";

/**
 * Gestão de usuários da clínica ativa — mesmo contrato e mesmas regras da tela atual,
 * traduzidos para a nova estrutura:
 * - `Usuario` é identidade global; a participação na clínica (perfil e situação) é o
 *   vínculo `ClinicaUsuario`.
 * - "Excluir" encerra o vínculo (INATIVO): a identidade e o histórico nunca são apagados.
 * - Dados da identidade só são alterados pela clínica enquanto a identidade não for
 *   compartilhada com outra clínica.
 * - O vínculo PROPRIETARIO (dono da clínica, SAASN-200) é intocável por aqui: ninguém o
 *   concede, exclui ou altera; o próprio dono só edita os dados pessoais. Ele nasce no
 *   onboarding/criação de clínica e muda de mãos apenas pela transferência de propriedade.
 */

/** Quem executa a operação, com o perfil do vínculo na clínica ativa. */
export interface AtorGestaoUsuarios {
  usuarioId: string;
  perfil: Perfil;
}

const selectUsuarioDaClinica = {
  perfil: true,
  usuario: { select: { id: true, nome: true, email: true, crn: true, criadoEm: true } },
} as const;

interface VinculoComUsuario {
  perfil: Perfil;
  usuario: { id: string; nome: string; email: string; crn: string | null; criadoEm: Date };
}

function paraUsuarioDaClinica(v: VinculoComUsuario) {
  return {
    id: v.usuario.id,
    nome: v.usuario.nome,
    email: v.usuario.email,
    perfil: v.perfil,
    crn: v.usuario.crn,
    criadoEm: v.usuario.criadoEm,
  };
}

function chaveVinculo(usuarioId: string, clinicaId: string) {
  return { clinicaId_usuarioId: { clinicaId, usuarioId } };
}

/**
 * SECRETARIA gerencia apenas vínculos SECRETARIA (SAASN-175). Conceder um perfil
 * clínico (ADMIN/NUTRICIONISTA) ou mexer na conta de um clínico (PROPRIETARIO incluído) daria
 * a ela acesso a prontuário, que a LGPD/CFN reserva a profissionais de saúde.
 * Como o alvo também precisa ser SECRETARIA e o destino só pode ser SECRETARIA, a
 * autopromoção fica impedida pela mesma regra. Qualquer perfil novo é negado por padrão.
 */
function garantirPermissaoSobrePerfil(
  ator: AtorGestaoUsuarios,
  perfilDestino: Perfil | undefined,
  alvo?: { perfilAtual: Perfil },
) {
  if (ator.perfil !== "SECRETARIA") return;

  const concedePerfilClinico = perfilDestino !== undefined && perfilDestino !== "SECRETARIA";
  const alvoClinico = alvo !== undefined && alvo.perfilAtual !== "SECRETARIA";
  if (concedePerfilClinico || alvoClinico) {
    throw new AppError("Sem permissão para conceder ou alterar este perfil", 403);
  }
}

const MSG_PROPRIETARIO_INTOCAVEL = "O proprietário da clínica não pode ser alterado";

/** O perfil PROPRIETARIO nunca é concedido pela gestão de usuários (defesa além do Zod). */
function garantirPerfilConcedivel(perfil: Perfil | undefined) {
  if (perfil === "PROPRIETARIO") {
    throw new AppError("O perfil de proprietário não pode ser atribuído pela gestão de usuários", 403);
  }
}

/**
 * Vínculo do proprietário: só o próprio dono mexe, e apenas nos dados pessoais. Trocar o
 * perfil dele (inclusive por ele mesmo) deixaria a clínica sem dono.
 */
function garantirProprietarioIntocado(
  alvo: { usuarioId: string; perfilAtual: Perfil },
  ator: AtorGestaoUsuarios,
  perfilDestino: Perfil | undefined,
) {
  if (alvo.perfilAtual !== "PROPRIETARIO") return;
  if (ator.usuarioId !== alvo.usuarioId || perfilDestino !== undefined) {
    throw new AppError(MSG_PROPRIETARIO_INTOCAVEL, 403);
  }
}

/**
 * Quantos administradores (PROPRIETARIO + ADMIN) ativos a clínica tem. Deve rodar com
 * a clínica bloqueada (`travarClinica`): operações simultâneas que tiram administradores
 * são serializadas e a segunda vê a contagem já atualizada.
 */
function contarAdministradoresAtivos(tx: Prisma.TransactionClient, clinicaId: string) {
  return tx.clinicaUsuario.count({
    where: { clinicaId, status: "ATIVO", perfil: { in: [...PERFIS_ADMINISTRADORES] } },
  });
}

export async function pegarUsuarios(clinicaId: string) {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { clinicaId, status: "ATIVO" },
    select: selectUsuarioDaClinica,
    orderBy: { usuario: { nome: "asc" } },
  });
  return vinculos.map(paraUsuarioDaClinica);
}

/** Profissionais que podem atender na clínica ativa (vínculo ATIVO, perfil clínico). */
export async function pegarTodosNutricionistas(clinicaId: string) {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { clinicaId, status: "ATIVO", perfil: { in: [...PERFIS_CLINICOS] } },
    select: { perfil: true, usuario: { select: { id: true, nome: true, crn: true } } },
    orderBy: { usuario: { nome: "asc" } },
  });

  return vinculos.map((v) => ({
    id: v.usuario.id,
    nome: v.usuario.nome,
    perfil: v.perfil,
    crn: v.usuario.crn,
  }));
}

/** Indica se a identidade possui vínculo (de qualquer situação) com outra clínica. */
async function identidadeCompartilhada(
  usuarioId: string,
  clinicaId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<boolean> {
  const outros = await db.clinicaUsuario.count({
    where: { usuarioId, clinicaId: { not: clinicaId } },
  });
  return outros > 0;
}

function conflitoDeIdentidade(err: unknown): never {
  if (isViolacaoUnicidade(err)) throw new AppError("E-mail ou CPF já cadastrado", 409);
  throw err;
}

/**
 * CPF é único entre usuários (já normalizado, somente dígitos). A verificação
 * consulta apenas `Usuario`: o mesmo CPF pode existir em `Paciente`.
 * `usuarioIdPermitido` é a própria identidade em uma reativação.
 */
export async function garantirCpfDisponivelParaUsuario(
  cpf: string,
  usuarioIdPermitido?: string,
  db: Prisma.TransactionClient = prisma,
) {
  const dono = await db.usuario.findUnique({ where: { cpf }, select: { id: true } });
  if (dono && dono.id !== usuarioIdPermitido) {
    throw new AppError("CPF já cadastrado", 409);
  }
}

/**
 * Cadastra (ou reativa) um usuário na clínica. Roda com a clínica bloqueada
 * (`travarClinica`) e lê o modo dentro da transação: uma troca simultânea para
 * AUTONOMO (`alterarModoClinica`, que usa a mesma trava) não deixa a clínica no modo
 * Autônomo com um segundo vínculo ativo.
 */
export async function criarUsuario(
  clinicaId: string,
  data: CreateUsuarioInput,
  ator: AtorGestaoUsuarios,
) {
  garantirPerfilConcedivel(data.perfil);

  // A identidade global é buscada antes da transação (usuários nunca são apagados e a
  // unicidade do e-mail é garantida pelo banco). O hash só é gerado para cadastro novo e
  // fora da transação, para não segurar o bloqueio da clínica durante o bcrypt.
  const existente = await prisma.usuario.findUnique({
    where: { email: data.email },
    select: { id: true },
  });
  const senhaHash = existente ? null : await bcrypt.hash(data.senha, 10);

  const vinculo = await prisma
    .$transaction(async (tx) => {
      await travarClinica(tx, clinicaId);

      const clinica = await tx.clinica.findUnique({
        where: { id: clinicaId },
        select: { tipo: true },
      });
      if (clinica?.tipo === "AUTONOMO") {
        throw new AppError(
          "Não é possível adicionar novos usuários no modo Autônomo. Migre para o modo Clínica primeiro.",
          400,
        );
      }

      garantirPermissaoSobrePerfil(ator, data.perfil);

      if (existente) {
        // Mesmo comportamento de antes: e-mail em uso → 409. Única exceção: usuário que já
        // foi "excluído" desta clínica e não pertence a nenhuma outra — recadastrá-lo
        // reativa o VÍNCULO. A reativação altera somente o vínculo (situação e perfil
        // permitido): nome, e-mail, CPF e senha da identidade global nunca são
        // sobrescritos por esta operação.
        const atual = await tx.clinicaUsuario.findUnique({
          where: chaveVinculo(existente.id, clinicaId),
          select: { status: true },
        });
        const podeReativar =
          atual?.status === "INATIVO" && !(await identidadeCompartilhada(existente.id, clinicaId, tx));
        if (!podeReativar) throw new AppError("E-mail já cadastrado", 409);

        return tx.clinicaUsuario.update({
          where: chaveVinculo(existente.id, clinicaId),
          data: { status: "ATIVO", perfil: data.perfil },
          select: selectUsuarioDaClinica,
        });
      }

      const cpf = normalizarCpf(data.cpf);
      await garantirCpfDisponivelParaUsuario(cpf, undefined, tx);

      return tx.clinicaUsuario.create({
        data: {
          perfil: data.perfil,
          status: "ATIVO",
          clinica: { connect: { id: clinicaId } },
          usuario: {
            create: {
              nome: data.nome,
              email: data.email,
              cpf,
              senha: senhaHash as string,
              crn: data.crn?.trim() || null,
            },
          },
        },
        select: selectUsuarioDaClinica,
      });
    })
    .catch(conflitoDeIdentidade);

  return paraUsuarioDaClinica(vinculo);
}

export async function editarUsuario(
  id: string,
  clinicaId: string,
  body: UpdateUsuarioInput,
  ator: AtorGestaoUsuarios,
) {
  garantirPerfilConcedivel(body.perfil);

  const dadosIdentidade: { nome?: string; email?: string; crn?: string | null; senha?: string } = {};
  if (body.nome !== undefined) dadosIdentidade.nome = body.nome;
  if (body.email !== undefined) dadosIdentidade.email = body.email;
  if (body.crn !== undefined) dadosIdentidade.crn = body.crn?.trim() || null;
  // Hash fora da transação: não segura o bloqueio da clínica durante o bcrypt.
  if (body.senha) dadosIdentidade.senha = await bcrypt.hash(body.senha, 10);
  const alteraIdentidade = Object.keys(dadosIdentidade).length > 0;

  const vinculo = await prisma
    .$transaction(async (tx) => {
      // Bloqueio antes da leitura: o perfil lido (proprietário, último administrador)
      // não muda até o fim da transação.
      await travarClinica(tx, clinicaId);
      const atual = await tx.clinicaUsuario.findUnique({
        where: chaveVinculo(id, clinicaId),
        select: { perfil: true, status: true },
      });
      if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);

      garantirProprietarioIntocado({ usuarioId: id, perfilAtual: atual.perfil }, ator, body.perfil);
      garantirPermissaoSobrePerfil(ator, body.perfil, { perfilAtual: atual.perfil });

      if (alteraIdentidade && (await identidadeCompartilhada(id, clinicaId, tx))) {
        throw new AppError(
          "Os dados pessoais deste usuário são compartilhados com outra clínica e só podem ser alterados por ele mesmo.",
          403,
        );
      }

      const rebaixaAdmin = atual.perfil === "ADMIN" && body.perfil !== undefined && body.perfil !== "ADMIN";
      if (rebaixaAdmin && (await contarAdministradoresAtivos(tx, clinicaId)) <= 1) {
        throw new AppError("Não é possível rebaixar o último administrador", 400);
      }

      if (alteraIdentidade) {
        await tx.usuario.update({ where: { id }, data: dadosIdentidade });
      }
      return tx.clinicaUsuario.update({
        where: chaveVinculo(id, clinicaId),
        data: body.perfil !== undefined ? { perfil: body.perfil } : {},
        select: selectUsuarioDaClinica,
      });
    })
    .catch(conflitoDeIdentidade);

  return paraUsuarioDaClinica(vinculo);
}

/**
 * "Excluir usuário" da tela atual: encerra o vínculo com a clínica (INATIVO), com as
 * mesmas regras de antes. A identidade global e o histórico não são apagados.
 * O vínculo do proprietário não pode ser encerrado (403). Roda com a clínica bloqueada:
 * duas exclusões simultâneas não deixam a clínica sem usuário ou sem administrador.
 */
export async function excluirUsuario(id: string, clinicaId: string) {
  await prisma.$transaction(async (tx) => {
    await travarClinica(tx, clinicaId);
    const atual = await tx.clinicaUsuario.findUnique({
      where: chaveVinculo(id, clinicaId),
      select: { perfil: true, status: true },
    });
    if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);
    if (atual.perfil === "PROPRIETARIO") throw new AppError(MSG_PROPRIETARIO_INTOCAVEL, 403);

    const totalUsuarios = await tx.clinicaUsuario.count({
      where: { clinicaId, status: "ATIVO" },
    });
    if (totalUsuarios <= 1) {
      throw new AppError("Não é possível excluir o único usuário do consultório/clínica.", 400);
    }

    if (atual.perfil === "ADMIN" && (await contarAdministradoresAtivos(tx, clinicaId)) <= 1) {
      throw new AppError("Não é possível excluir o último administrador", 400);
    }

    await tx.clinicaUsuario.update({
      where: chaveVinculo(id, clinicaId),
      data: { status: "INATIVO" },
    });
  });
  return { message: "Usuário excluído" };
}

const selectMeuPerfil = {
  perfil: true,
  usuario: { select: { id: true, nome: true, email: true, crn: true } },
} as const;

export async function obterMeuPerfil(usuarioId: string, clinicaId: string) {
  const vinculo = await prisma.clinicaUsuario.findUnique({
    where: chaveVinculo(usuarioId, clinicaId),
    select: selectMeuPerfil,
  });
  if (!vinculo) throw new AppError("Usuário não encontrado", 404);

  return { ...vinculo.usuario, perfil: vinculo.perfil };
}

/** O próprio usuário edita os dados da sua identidade global. */
export async function atualizarMeuPerfil(
  usuarioId: string,
  clinicaId: string,
  body: UpdateMeuPerfilInput,
) {
  const data: { nome?: string; crn?: string | null } = {};
  if (body.nome !== undefined) data.nome = body.nome;
  if (body.crn !== undefined) data.crn = body.crn?.trim() || null;

  await prisma.usuario.update({ where: { id: usuarioId }, data });

  return obterMeuPerfil(usuarioId, clinicaId);
}

// ---------------------------------------------------------------------------
// Recuperação de senha por link enviado ao e-mail
// ---------------------------------------------------------------------------
//
// - O token (256 bits) fica no Redis somente como hash, com validade
//   (`VALIDADE_REDEFINICAO_MINUTOS`), e é consumido de forma atômica (GETDEL): uso único.
// - Um novo link invalida o anterior do mesmo usuário; pedidos repetidos dentro de
//   `INTERVALO_REENVIO_SEGUNDOS` não geram outro e-mail.
// - A resposta da solicitação é sempre a mesma, exista ou não o e-mail (não revela
//   quais e-mails estão cadastrados).

export const VALIDADE_REDEFINICAO_MINUTOS = 30;
export const INTERVALO_REENVIO_SEGUNDOS = 60;

const chaveTokenSenha = (hash: string) => `redefinir-senha:token:${hash}`;
const chaveTokenAtualDoUsuario = (usuarioId: string) => `redefinir-senha:usuario:${usuarioId}`;
const chaveReenvio = (usuarioId: string) => `redefinir-senha:reenvio:${usuarioId}`;

/**
 * Solicitação de redefinição de senha. Se o e-mail pertencer a um usuário, gera um link
 * de uso único e o envia. Não lança nem informa ao chamador se o e-mail existe.
 */
export async function solicitarRedefinicaoSenha(email: string): Promise<void> {
  const usuario = await prisma.usuario.findUnique({
    where: { email },
    select: { id: true, nome: true, email: true },
  });
  if (!usuario) return;

  // Cliques repetidos: no máximo um e-mail por intervalo.
  const segundos = VALIDADE_REDEFINICAO_MINUTOS * 60;
  if (!(await redisSetComValidade(chaveReenvio(usuario.id), "1", INTERVALO_REENVIO_SEGUNDOS, true))) return;

  // Um novo link invalida o anterior.
  const hashAnterior = await redisGet(chaveTokenAtualDoUsuario(usuario.id));
  if (hashAnterior) await redisDel(chaveTokenSenha(hashAnterior));

  const { token, hash } = gerarToken();
  const registrado =
    (await redisSetComValidade(chaveTokenSenha(hash), usuario.id, segundos)) &&
    (await redisSetComValidade(chaveTokenAtualDoUsuario(usuario.id), hash, segundos));

  // Só envia um link que de fato pode ser usado.
  const enviado =
    registrado &&
    (await enviarEmail(
      emailRedefinicaoSenha({
        para: usuario.email,
        nome: usuario.nome,
        link: `${env.APP_WEB_URL}/redefinir-senha/${token}`,
        validadeMinutos: VALIDADE_REDEFINICAO_MINUTOS,
        chaveIdempotencia: `redefinir-senha/${hash}`,
      }),
    ));

  if (!enviado) {
    // Falha no registro ou no envio: nenhum link fica válido e o usuário pode tentar de novo.
    console.error("[Senha] Não foi possível enviar o link de redefinição de senha");
    await redisDel(chaveTokenSenha(hash));
    await redisDel(chaveTokenAtualDoUsuario(usuario.id));
    await redisDel(chaveReenvio(usuario.id));
  }
}

/** Redefine a senha com o token recebido por e-mail (consumido na primeira utilização). */
export async function redefinirSenhaComToken(token: string, novaSenha: string): Promise<void> {
  const linkInvalido = () =>
    new AppError("Este link é inválido ou expirou. Solicite uma nova redefinição de senha.", 400);

  const usuarioId = await redisGetDel(chaveTokenSenha(hashToken(token)));
  if (!usuarioId) throw linkInvalido();
  await redisDel(chaveTokenAtualDoUsuario(usuarioId));

  const senha = await bcrypt.hash(novaSenha, 10);
  await prisma.usuario.update({ where: { id: usuarioId }, data: { senha } }).catch(() => {
    throw linkInvalido();
  });
}
