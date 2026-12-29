import bcrypt from "bcryptjs";
import {
  normalizarCpf,
  PERFIS_CLINICOS,
  perfisGeridosPor,
  TipoEmail,
  type CreateUsuarioInput,
  type Perfil,
  type UpdateMeuPerfilInput,
  type UpdateUsuarioInput,
} from "@nutricao/shared";
import { env } from "@/config/env";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { comTravaDaClinica, relerPerfilDoAtor } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { chaveCotaDoPerfil } from "@/modules/assinaturas/infra/contadores-uso";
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
 * - Quem concede, edita e exclui cada perfil segue a matriz `perfisGeridosPor`
 *   (`@nutricao/shared`, SAASN-201), a mesma que a tela usa. Como a clínica sempre tem o
 *   proprietário, não há regra de "último ADMIN" nem de "único usuário".
 * - O perfil do ator é relido do vínculo com a clínica já travada (SAASN-214): o perfil da
 *   sessão é lido antes da trava e pode ter mudado por uma transferência de propriedade.
 */

/** Quem executa a operação. O perfil não vem da sessão: é relido depois da trava. */
export interface AtorGestaoUsuarios {
  usuarioId: string;
}

/** Ator com o perfil do vínculo relido com a clínica travada (`atorComPerfilAtual`). */
interface AtorComPerfil extends AtorGestaoUsuarios {
  perfil: Perfil;
}

async function atorComPerfilAtual(
  tx: Prisma.TransactionClient,
  clinicaId: string,
  ator: AtorGestaoUsuarios,
): Promise<AtorComPerfil> {
  return { usuarioId: ator.usuarioId, perfil: await relerPerfilDoAtor(tx, clinicaId, ator.usuarioId) };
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
 * Matriz da gestão de usuários (SAASN-175 e SAASN-201), na tabela `perfisGeridosPor`:
 * o ator só concede perfis que gerencia e só edita ou exclui quem tem um desses perfis.
 * - ADMIN, gestor operacional, gerencia NUTRICIONISTA e SECRETARIA: não concede ADMIN
 *   nem mexe em outro ADMIN. O PROPRIETARIO gerencia também o ADMIN.
 * - SECRETARIA gerencia só SECRETARIA: conceder perfil clínico ou mexer na conta de um
 *   clínico daria a ela acesso a prontuário, que a LGPD/CFN reserva a profissionais de
 *   saúde. A autopromoção fica impedida pela mesma regra.
 * Qualquer perfil novo é negado por padrão. A exceção do próprio cadastro fica em
 * `edicaoDosPropriosDados`, aplicada só na edição (excluir o próprio vínculo segue a matriz).
 */
function garantirPermissaoSobrePerfil(
  ator: AtorComPerfil,
  perfilDestino: Perfil | undefined,
  alvo?: { usuarioId: string; perfilAtual: Perfil },
) {
  const geridos = perfisGeridosPor(ator.perfil);
  const destinoPermitido = perfilDestino === undefined || geridos.includes(perfilDestino);
  const alvoPermitido = alvo === undefined || geridos.includes(alvo.perfilAtual);
  if (!destinoPermitido || !alvoPermitido) {
    throw new AppError("Sem permissão para conceder ou alterar este perfil", 403);
  }
}

/**
 * Exceção da matriz, só para a edição: quem gerencia usuários edita os próprios dados
 * pessoais mantendo o perfil (ex.: o ADMIN no próprio cadastro).
 */
function edicaoDosPropriosDados(
  ator: AtorComPerfil,
  perfilDestino: Perfil | undefined,
  alvo: { usuarioId: string; perfilAtual: Perfil },
) {
  const mantemPerfil = perfilDestino === undefined || perfilDestino === alvo.perfilAtual;
  return alvo.usuarioId === ator.usuarioId && mantemPerfil && perfisGeridosPor(ator.perfil).length > 0;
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
 * (`comTravaDaClinica`) e lê o modo dentro da transação: uma troca simultânea para
 * AUTONOMO (`alterarModoClinica`, que usa a mesma trava) não deixa a clínica no modo
 * Autônomo com um segundo vínculo ativo.
 *
 * Criar e reativar ocupam assento (SAASN-220, regra 05 §2): `assertQuota` pela categoria
 * do perfil informado, depois dos 403/409 e antes de gravar. Sem saldo → 402.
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

  const vinculo = await comTravaDaClinica(clinicaId, async (tx) => {
    const atorAtual = await atorComPerfilAtual(tx, clinicaId, ator);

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

    garantirPermissaoSobrePerfil(atorAtual, data.perfil);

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

      // Reativar ocupa assento, qualquer que seja o motivo da saída (inclusive
      // DOWNGRADE_PLANO). Vale a categoria do perfil novo, não a do vínculo antigo.
      await assertQuota(tx, clinicaId, chaveCotaDoPerfil(data.perfil));

      return tx.clinicaUsuario.update({
        where: chaveVinculo(existente.id, clinicaId),
        // Reativar limpa o motivo e a data da inativação anterior (SAASN-205).
        data: { status: "ATIVO", perfil: data.perfil, motivoInativacao: null, inativadoEm: null },
        select: selectUsuarioDaClinica,
      });
    }

    // O e-mail foi lido antes da trava: outra requisição pode tê-lo gravado enquanto esta
    // esperava. Relido aqui, o conflito responde 409 antes da cota (SAASN-220), não 402.
    if (await tx.usuario.findUnique({ where: { email: data.email }, select: { id: true } })) {
      throw new AppError("E-mail já cadastrado", 409);
    }

    const cpf = normalizarCpf(data.cpf);
    await garantirCpfDisponivelParaUsuario(cpf, undefined, tx);
    await assertQuota(tx, clinicaId, chaveCotaDoPerfil(data.perfil));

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
  }).catch(conflitoDeIdentidade);

  return paraUsuarioDaClinica(vinculo);
}

type DadosIdentidade = { nome?: string; email?: string; crn?: string | null; senha?: string };

/**
 * Campos da identidade global que a edição realmente muda (SAASN-213). O formulário
 * reenvia nome, e-mail e CRN sempre; só conta o que difere do valor atual (CRN
 * normalizado com `trim() || null`). Senha informada sempre conta como alteração.
 */
function alteracoesDeIdentidade(
  body: UpdateUsuarioInput,
  atual: { nome: string; email: string; crn: string | null } | null,
  senhaHash: string | undefined,
): DadosIdentidade {
  const dados: DadosIdentidade = {};
  if (body.nome !== undefined && body.nome !== atual?.nome) dados.nome = body.nome;
  if (body.email !== undefined && body.email !== atual?.email) dados.email = body.email;
  if (body.crn !== undefined) {
    const crn = body.crn?.trim() || null;
    if (crn !== atual?.crn) dados.crn = crn;
  }
  if (senhaHash) dados.senha = senhaHash;
  return dados;
}

export async function editarUsuario(
  id: string,
  clinicaId: string,
  body: UpdateUsuarioInput,
  ator: AtorGestaoUsuarios,
) {
  garantirPerfilConcedivel(body.perfil);

  // Hash fora da transação: não segura o bloqueio da clínica durante o bcrypt.
  const senhaHash = body.senha ? await bcrypt.hash(body.senha, 10) : undefined;

  const vinculo = await comTravaDaClinica(clinicaId, async (tx) => {
    // Bloqueio antes da leitura: os perfis lidos (ator e alvo) não mudam até o fim da transação.
    const atorAtual = await atorComPerfilAtual(tx, clinicaId, ator);
    const atual = await tx.clinicaUsuario.findUnique({
      where: chaveVinculo(id, clinicaId),
      select: { perfil: true, status: true },
    });
    if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);

    garantirProprietarioIntocado({ usuarioId: id, perfilAtual: atual.perfil }, atorAtual, body.perfil);
    const alvo = { usuarioId: id, perfilAtual: atual.perfil };
    if (!edicaoDosPropriosDados(atorAtual, body.perfil, alvo)) {
      garantirPermissaoSobrePerfil(atorAtual, body.perfil, alvo);
    }

    const identidadeAtual = await tx.usuario.findUnique({
      where: { id },
      select: { nome: true, email: true, crn: true },
    });
    const dadosIdentidade = alteracoesDeIdentidade(body, identidadeAtual, senhaHash);
    const alteraIdentidade = Object.keys(dadosIdentidade).length > 0;

    // A identidade é do próprio usuário: na própria linha a trava não se aplica.
    const proprioUsuario = id === atorAtual.usuarioId;
    if (alteraIdentidade && !proprioUsuario && (await identidadeCompartilhada(id, clinicaId, tx))) {
      throw new AppError(
        "Os dados pessoais deste usuário são compartilhados com outra clínica e só podem ser alterados por ele mesmo.",
        403,
      );
    }

    // E-mail de outra identidade → 409 antes da cota (SAASN-220): sem esta checagem o
    // conflito só aparecia na escrita, depois do 402. A corrida continua coberta pelo
    // P2002 (`conflitoDeIdentidade`).
    if (dadosIdentidade.email !== undefined) {
      const dono = await tx.usuario.findFirst({
        where: { email: dadosIdentidade.email, id: { not: id } },
        select: { id: true },
      });
      if (dono) throw new AppError("E-mail já cadastrado", 409);
    }

    // Trocar de categoria (clínico ↔ secretária) ocupa um assento da nova (SAASN-220);
    // ADMIN ↔ NUTRICIONISTA fica na mesma categoria e não passa pela cota.
    if (body.perfil !== undefined && chaveCotaDoPerfil(body.perfil) !== chaveCotaDoPerfil(atual.perfil)) {
      await assertQuota(tx, clinicaId, chaveCotaDoPerfil(body.perfil));
    }

    if (alteraIdentidade) {
      await tx.usuario.update({ where: { id }, data: dadosIdentidade });
    }
    return tx.clinicaUsuario.update({
      where: chaveVinculo(id, clinicaId),
      data: body.perfil !== undefined ? { perfil: body.perfil } : {},
      select: selectUsuarioDaClinica,
    });
  }).catch(conflitoDeIdentidade);

  return paraUsuarioDaClinica(vinculo);
}

/**
 * "Excluir usuário" da tela atual: encerra o vínculo com a clínica (INATIVO, motivo MANUAL
 * e data da inativação, SAASN-205). A identidade
 * global e o histórico não são apagados. O vínculo do proprietário não pode ser encerrado
 * (403) e o ator só exclui perfis que gerencia (o ADMIN não exclui outro ADMIN). Roda com
 * a clínica bloqueada, para os perfis lidos (ator e alvo) não mudarem até o fim da transação.
 */
export async function excluirUsuario(id: string, clinicaId: string, ator: AtorGestaoUsuarios) {
  await comTravaDaClinica(clinicaId, async (tx) => {
    const atorAtual = await atorComPerfilAtual(tx, clinicaId, ator);
    const atual = await tx.clinicaUsuario.findUnique({
      where: chaveVinculo(id, clinicaId),
      select: { perfil: true, status: true },
    });
    if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);
    if (atual.perfil === "PROPRIETARIO") throw new AppError(MSG_PROPRIETARIO_INTOCAVEL, 403);
    garantirPermissaoSobrePerfil(atorAtual, undefined, { usuarioId: id, perfilAtual: atual.perfil });

    await tx.clinicaUsuario.update({
      where: chaveVinculo(id, clinicaId),
      data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: new Date() },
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
      TipoEmail.REDEFINICAO_SENHA,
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
