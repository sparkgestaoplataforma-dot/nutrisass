import bcrypt from 'bcryptjs';
import { prisma, type Prisma } from '@/shared/providers/prisma';
import { AppError } from '@/shared/middlewares/errorHandler';
import { isViolacaoUnicidade } from '@/shared/utils/prisma-errors';
import {
  normalizarCpf,
  PERFIS_RECEBEM_PROPRIEDADE,
  type AuthTokens,
  type OnboardingInput,
  type UpdateClinicaInput,
} from '@nutricao/shared';
import { emitirSessao } from '@/modules/auth/application/sessao';
import { garantirCpfDisponivelParaUsuario } from '@/modules/usuarios/infra/usuarios.service';
import {
  comTravaDaClinica,
  garantirClinicaTravada,
  relerPerfilDoAtor,
  type TransacaoTravada,
} from '@/modules/vinculos/infra/vinculos.service';
import { criarAssinaturaPadrao } from '@/modules/assinaturas/infra/assinaturas.service';

type TipoClinica = 'CLINICA' | 'AUTONOMO';
type DadosNovaClinica = OnboardingInput['clinica'];

async function garantirCnpjDisponivel(cnpj?: string) {
  if (!cnpj) return;
  const existente = await prisma.clinica.findUnique({ where: { cnpj }, select: { id: true } });
  if (existente) throw new AppError('CNPJ já cadastrado', 409);
}

/**
 * Cria a clínica com o vínculo ATIVO do responsável, o convênio padrão "Particular" e
 * a assinatura GRATUITO, tudo na transação de quem chama (SAASN-206).
 * Quem cria a clínica é sempre o PROPRIETARIO, nos dois modos (SAASN-200).
 */
async function criarClinicaComResponsavel(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  tipo: TipoClinica,
  clinica: DadosNovaClinica,
) {
  const criada = await tx.clinica.create({
    data: {
      nome: clinica.nome,
      cnpj: clinica.cnpj || null,
      telefone: clinica.telefone || null,
      email: clinica.email || null,
      endereco: clinica.endereco || null,
      tipo,
      vinculosUsuarios: {
        create: { usuarioId, perfil: 'PROPRIETARIO', status: 'ATIVO' },
      },
      convenios: { create: { nome: 'Particular' } },
    },
  });
  await criarAssinaturaPadrao(tx, criada.id);
  return criada;
}

function conflitoDeCadastro(err: unknown): never {
  if (isViolacaoUnicidade(err)) {
    throw new AppError('E-mail, CPF ou CNPJ já cadastrado', 409);
  }
  throw err;
}

/**
 * Cadastro público (mesmo fluxo de antes): cria a identidade global do responsável,
 * a clínica e o vínculo ATIVO entre eles, com o perfil PROPRIETARIO.
 */
export async function realizarOnboardingClinica(dados: OnboardingInput) {
  const { tipo, clinica, admin } = dados;
  const cpf = normalizarCpf(admin.cpf);

  const emailExistente = await prisma.usuario.findUnique({
    where: { email: admin.email },
    select: { id: true },
  });
  if (emailExistente) throw new AppError('E-mail já cadastrado', 409);

  await garantirCpfDisponivelParaUsuario(cpf);
  await garantirCnpjDisponivel(clinica.cnpj);

  const senhaHash = await bcrypt.hash(admin.senha, 10);

  const { novaClinica, usuarioId } = await prisma
    .$transaction(async (tx) => {
      const usuario = await tx.usuario.create({
        data: { nome: admin.nome, email: admin.email, cpf, senha: senhaHash },
        select: { id: true },
      });
      const criada = await criarClinicaComResponsavel(tx, usuario.id, tipo, clinica);
      return { novaClinica: criada, usuarioId: usuario.id };
    })
    .catch(conflitoDeCadastro);

  const tokens: AuthTokens = await emitirSessao(usuarioId, novaClinica.id);

  return { clinica: novaClinica, tokens };
}

export async function obterClinicaPorId(clinicaId: string) {
  return prisma.clinica.findUnique({
    where: { id: clinicaId },
  });
}

/**
 * Confere, com a clínica já travada, que o ator ainda é o PROPRIETARIO (SAASN-214): o
 * perfil da sessão é lido antes da trava e uma transferência pode ter terminado no meio.
 */
async function garantirAindaProprietario(tx: Prisma.TransactionClient, clinicaId: string, atorId: string) {
  const perfil = await relerPerfilDoAtor(tx, clinicaId, atorId);
  if (perfil !== 'PROPRIETARIO') {
    throw new AppError('Apenas o proprietário pode alterar os dados ou o modo da clínica', 403);
  }
}

/** Dados cadastrais da clínica: só o proprietário, conferido com a clínica travada. */
export async function atualizarDadosClinica(clinicaId: string, atorId: string, dados: UpdateClinicaInput) {
  return comTravaDaClinica(clinicaId, async (tx) => {
    await garantirAindaProprietario(tx, clinicaId, atorId);

    return tx.clinica.update({
      where: { id: clinicaId },
      // CNPJ vazio vira null: evita colisão na restrição de unicidade.
      data: { ...dados, ...(dados.cnpj !== undefined && { cnpj: dados.cnpj || null }) },
    });
  }).catch(conflitoDeCadastro);
}

/**
 * Troca o modo da clínica (CLINICA ↔ AUTONOMO). O perfil do vínculo não muda: o
 * proprietário continua PROPRIETARIO nos dois modos (SAASN-200). Para ir ao modo
 * Autônomo, o único vínculo ATIVO deve ser o do proprietário.
 *
 * Roda com a clínica bloqueada (`comTravaDaClinica`): a contagem de vínculos e a troca de
 * modo acontecem sem que outro usuário seja incluído ou reativado no meio do caminho, e o
 * ator é conferido de novo como PROPRIETARIO já com a trava (SAASN-214).
 */
export async function alterarModoClinica(params: {
  clinicaId: string;
  userId: string;
  sid: string;
  tipo: 'AUTONOMO' | 'CLINICA';
}) {
  const { clinicaId, userId, sid, tipo } = params;

  await comTravaDaClinica(clinicaId, async (tx) => {
    await garantirAindaProprietario(tx, clinicaId, userId);

    const clinica = await tx.clinica.findUnique({ where: { id: clinicaId }, select: { tipo: true } });
    if (!clinica) throw new AppError('Clínica não encontrada', 404);

    if (clinica.tipo === tipo) {
      throw new AppError(`A clínica já está no modo ${tipo}`, 400);
    }

    if (tipo === 'AUTONOMO') {
      // Vínculos INATIVOS (usuários excluídos) não contam.
      const outrosVinculosAtivos = await tx.clinicaUsuario.count({
        where: { clinicaId, status: 'ATIVO', perfil: { not: 'PROPRIETARIO' } },
      });
      if (outrosVinculosAtivos > 0) {
        throw new AppError(
          'Para migrar para o modo Autônomo, a clínica deve ter apenas o proprietário. Remova os demais usuários primeiro.',
          400,
        );
      }
    }

    await tx.clinica.update({
      where: { id: clinicaId },
      data: { tipo },
    });
  });

  // Perfil e tipo são resolvidos do vínculo a cada requisição; a sessão atual é
  // apenas renovada (mesmo `sid`) para manter o contrato de resposta do frontend.
  const tokens = await emitirSessao(userId, clinicaId, sid);

  // O ator foi conferido como PROPRIETARIO com a clínica travada; trocar o modo não muda o perfil.
  return {
    tipo,
    perfil: 'PROPRIETARIO' as const,
    tokens,
  };
}

/** Vínculo de um usuário com a clínica, pela chave única. */
const chaveVinculo = (clinicaId: string, usuarioId: string) => ({ clinicaId_usuarioId: { clinicaId, usuarioId } });

/**
 * Troca o PROPRIETARIO da clínica (SAASN-251): o destino, um ADMIN ou NUTRICIONISTA com
 * vínculo ATIVO nela, vira PROPRIETARIO e o dono atual vira ADMIN. Não confere quem pede:
 * isso é de quem chama (o próprio dono em `transferirPropriedade`, o operador no backoffice).
 * Exige a clínica já travada: duas transferências simultâneas não passam juntas.
 */
export async function transferirPropriedadeNaTransacao(
  tx: TransacaoTravada,
  clinicaId: string,
  destinoUsuarioId: string,
) {
  garantirClinicaTravada(tx, clinicaId);

  // No máximo um por clínica (índice `clinica_usuario_um_proprietario`).
  const dono = await tx.clinicaUsuario.findFirst({
    where: { clinicaId, perfil: 'PROPRIETARIO' },
    select: { usuarioId: true },
  });
  if (!dono) throw new AppError('A clínica não tem proprietário', 409);
  if (dono.usuarioId === destinoUsuarioId) {
    throw new AppError('Este usuário já é o proprietário da clínica', 409);
  }

  // 404 sem distinguir "não existe" de "é de outra clínica" ou "foi excluído".
  const destino = await tx.clinicaUsuario.findUnique({
    where: chaveVinculo(clinicaId, destinoUsuarioId),
    select: { perfil: true, status: true },
  });
  if (destino?.status !== 'ATIVO') {
    throw new AppError('Usuário não encontrado', 404);
  }
  if (!(PERFIS_RECEBEM_PROPRIEDADE as readonly string[]).includes(destino.perfil)) {
    throw new AppError('A propriedade só pode ser transferida para um ADMIN ou NUTRICIONISTA da clínica', 400);
  }

  // Nesta ordem: o índice único parcial `clinica_usuario_um_proprietario` admite um
  // só PROPRIETARIO por clínica, então o antigo dono deixa o perfil antes do destino.
  await tx.clinicaUsuario.update({ where: chaveVinculo(clinicaId, dono.usuarioId), data: { perfil: 'ADMIN' } });
  await tx.clinicaUsuario.update({ where: chaveVinculo(clinicaId, destinoUsuarioId), data: { perfil: 'PROPRIETARIO' } });

  return { proprietarioAnteriorId: dono.usuarioId, perfilAnteriorDoDestino: destino.perfil };
}

/**
 * Transferência de propriedade pelo próprio proprietário (SAASN-202): o ator vira ADMIN.
 *
 * Roda com a clínica bloqueada (`comTravaDaClinica`) e confere de novo, já com a trava, que
 * o ator ainda é o proprietário.
 */
export async function transferirPropriedade(clinicaId: string, atorId: string, destinoUsuarioId: string) {
  if (destinoUsuarioId === atorId) {
    throw new AppError('Você já é o proprietário desta clínica', 400);
  }

  await comTravaDaClinica(clinicaId, async (tx) => {
    const ator = await tx.clinicaUsuario.findUnique({
      where: chaveVinculo(clinicaId, atorId),
      select: { perfil: true, status: true },
    });
    if (ator?.status !== 'ATIVO' || ator.perfil !== 'PROPRIETARIO') {
      throw new AppError('Apenas o proprietário pode transferir a propriedade da clínica', 403);
    }

    await transferirPropriedadeNaTransacao(tx, clinicaId, destinoUsuarioId);
  });

  return { proprietarioId: destinoUsuarioId, perfil: 'ADMIN' as const };
}
