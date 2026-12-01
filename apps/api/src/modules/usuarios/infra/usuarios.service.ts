import bcrypt from "bcryptjs";
import {
  normalizarCpf,
  type CreateUsuarioInput,
  type Perfil,
  type UpdateMeuPerfilInput,
  type UpdateUsuarioInput,
} from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";

/**
 * Gestão de usuários da clínica ativa — mesmo contrato e mesmas regras da tela atual,
 * traduzidos para a nova estrutura:
 * - `Usuario` é identidade global; a participação na clínica (perfil e situação) é o
 *   vínculo `ClinicaUsuario`.
 * - "Excluir" encerra o vínculo (INATIVO): a identidade e o histórico nunca são apagados.
 * - Dados da identidade só são alterados pela clínica enquanto a identidade não for
 *   compartilhada com outra clínica.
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
 * SECRETARIA gerencia usuários, mas não pode conceder nem alterar o perfil ADMIN,
 * nem alterar o próprio vínculo (evita autopromoção).
 */
function garantirPermissaoSobrePerfil(
  ator: AtorGestaoUsuarios,
  perfilDestino: Perfil | undefined,
  alvo?: { usuarioId: string; perfilAtual: Perfil },
) {
  if (ator.perfil !== "SECRETARIA") return;

  const alteraProprioVinculo = alvo?.usuarioId === ator.usuarioId && perfilDestino !== undefined
    && perfilDestino !== alvo.perfilAtual;
  if (perfilDestino === "ADMIN" || alvo?.perfilAtual === "ADMIN" || alteraProprioVinculo) {
    throw new AppError("Sem permissão para conceder ou alterar este perfil", 403);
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
    where: { clinicaId, status: "ATIVO", perfil: { in: ["NUTRICIONISTA", "ADMIN"] } },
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
async function identidadeCompartilhada(usuarioId: string, clinicaId: string): Promise<boolean> {
  const outros = await prisma.clinicaUsuario.count({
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
export async function garantirCpfDisponivelParaUsuario(cpf: string, usuarioIdPermitido?: string) {
  const dono = await prisma.usuario.findUnique({ where: { cpf }, select: { id: true } });
  if (dono && dono.id !== usuarioIdPermitido) {
    throw new AppError("CPF já cadastrado", 409);
  }
}

export async function criarUsuario(
  clinicaId: string,
  data: CreateUsuarioInput,
  ator: AtorGestaoUsuarios,
) {
  const clinica = await prisma.clinica.findUnique({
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

  const cpf = normalizarCpf(data.cpf);

  const existente = await prisma.usuario.findUnique({
    where: { email: data.email },
    select: { id: true },
  });

  if (existente) {
    // Mesmo comportamento de antes: e-mail em uso → 409. Única exceção: usuário que já
    // foi "excluído" desta clínica e não pertence a nenhuma outra — recadastrá-lo
    // reativa o vínculo (equivale à recriação do cadastro na tela atual).
    const vinculo = await prisma.clinicaUsuario.findUnique({
      where: chaveVinculo(existente.id, clinicaId),
      select: { status: true },
    });
    const podeReativar =
      vinculo?.status === "INATIVO" && !(await identidadeCompartilhada(existente.id, clinicaId));
    if (!podeReativar) throw new AppError("E-mail já cadastrado", 409);
  }

  await garantirCpfDisponivelParaUsuario(cpf, existente?.id);

  const senhaHash = await bcrypt.hash(data.senha, 10);
  const dadosIdentidade = {
    nome: data.nome,
    email: data.email,
    cpf,
    senha: senhaHash,
    crn: data.crn?.trim() || null,
  };

  if (existente) {
    const reativado = await prisma
      .$transaction(async (tx) => {
        await tx.usuario.update({ where: { id: existente.id }, data: dadosIdentidade });
        return tx.clinicaUsuario.update({
          where: chaveVinculo(existente.id, clinicaId),
          data: { status: "ATIVO", perfil: data.perfil },
          select: selectUsuarioDaClinica,
        });
      })
      .catch(conflitoDeIdentidade);
    return paraUsuarioDaClinica(reativado);
  }

  const vinculo = await prisma.clinicaUsuario
    .create({
      data: {
        perfil: data.perfil,
        status: "ATIVO",
        clinica: { connect: { id: clinicaId } },
        usuario: { create: dadosIdentidade },
      },
      select: selectUsuarioDaClinica,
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
  const atual = await prisma.clinicaUsuario.findUnique({
    where: chaveVinculo(id, clinicaId),
    select: { perfil: true, status: true },
  });
  if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);

  garantirPermissaoSobrePerfil(ator, body.perfil, { usuarioId: id, perfilAtual: atual.perfil });

  const dadosIdentidade: { nome?: string; email?: string; crn?: string | null; senha?: string } = {};
  if (body.nome !== undefined) dadosIdentidade.nome = body.nome;
  if (body.email !== undefined) dadosIdentidade.email = body.email;
  if (body.crn !== undefined) dadosIdentidade.crn = body.crn?.trim() || null;
  if (body.senha) dadosIdentidade.senha = await bcrypt.hash(body.senha, 10);

  if (Object.keys(dadosIdentidade).length > 0 && (await identidadeCompartilhada(id, clinicaId))) {
    throw new AppError(
      "Os dados pessoais deste usuário são compartilhados com outra clínica e só podem ser alterados por ele mesmo.",
      403,
    );
  }

  const vinculo = await prisma
    .$transaction(async (tx) => {
      if (Object.keys(dadosIdentidade).length > 0) {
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
 */
export async function excluirUsuario(id: string, clinicaId: string) {
  const atual = await prisma.clinicaUsuario.findUnique({
    where: chaveVinculo(id, clinicaId),
    select: { perfil: true, status: true },
  });
  if (!atual || atual.status !== "ATIVO") throw new AppError("Usuário não encontrado", 404);

  const totalUsuarios = await prisma.clinicaUsuario.count({
    where: { clinicaId, status: "ATIVO" },
  });
  if (totalUsuarios <= 1) {
    throw new AppError("Não é possível excluir o único usuário do consultório/clínica.", 400);
  }

  if (atual.perfil === "ADMIN") {
    const totalAdmins = await prisma.clinicaUsuario.count({
      where: { clinicaId, status: "ATIVO", perfil: "ADMIN" },
    });
    if (totalAdmins <= 1) {
      throw new AppError("Não é possível excluir o último administrador", 400);
    }
  }

  await prisma.clinicaUsuario.update({
    where: chaveVinculo(id, clinicaId),
    data: { status: "INATIVO" },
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

export async function esqueciSenha(email: string) {
  const existente = await prisma.usuario.findUnique({
    where: { email },
  });

  if (!existente) throw new AppError("Email não encontrado", 404);

  return { email, found: !!existente };
}

export async function alterarSenha(email: string, novaSenha: string) {
  const senhaHash = await bcrypt.hash(novaSenha, 10);
  const atualizarSenha = await prisma.usuario.update({
    where: { email },
    data: { senha: senhaHash },
  });

  return { email, senhaAtualizada: !!atualizarSenha };
}
