import bcrypt from 'bcryptjs';
import { prisma, type Prisma } from '@/shared/providers/prisma';
import { AppError } from '@/shared/middlewares/errorHandler';
import { isViolacaoUnicidade } from '@/shared/utils/prisma-errors';
import {
  normalizarCpf,
  type AuthTokens,
  type OnboardingInput,
  type UpdateClinicaInput,
} from '@nutricao/shared';
import { emitirSessao } from '@/modules/auth/application/sessao';
import { garantirCpfDisponivelParaUsuario } from '@/modules/usuarios/infra/usuarios.service';
import { travarClinica } from '@/modules/vinculos/infra/vinculos.service';

type TipoClinica = 'CLINICA' | 'AUTONOMO';
type DadosNovaClinica = OnboardingInput['clinica'];

async function garantirCnpjDisponivel(cnpj?: string) {
  if (!cnpj) return;
  const existente = await prisma.clinica.findUnique({ where: { cnpj }, select: { id: true } });
  if (existente) throw new AppError('CNPJ já cadastrado', 409);
}

/**
 * Cria a clínica com o vínculo ATIVO do responsável e o convênio padrão "Particular".
 * Quem cria a clínica é sempre o PROPRIETARIO, nos dois modos (SAASN-200).
 */
function criarClinicaComResponsavel(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  tipo: TipoClinica,
  clinica: DadosNovaClinica,
) {
  return tx.clinica.create({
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

export async function atualizarDadosClinica(clinicaId: string, dados: UpdateClinicaInput) {
  return prisma.clinica
    .update({
      where: { id: clinicaId },
      // CNPJ vazio vira null: evita colisão na restrição de unicidade.
      data: { ...dados, ...(dados.cnpj !== undefined && { cnpj: dados.cnpj || null }) },
    })
    .catch(conflitoDeCadastro);
}

/**
 * Troca o modo da clínica (CLINICA ↔ AUTONOMO). O perfil do vínculo não muda: o
 * proprietário continua PROPRIETARIO nos dois modos (SAASN-200). Para ir ao modo
 * Autônomo, o único vínculo ATIVO deve ser o do proprietário.
 *
 * Roda com a clínica bloqueada (`travarClinica`): a contagem de vínculos e a troca de
 * modo acontecem sem que outro usuário seja incluído ou reativado no meio do caminho.
 */
export async function alterarModoClinica(params: {
  clinicaId: string;
  userId: string;
  sid: string;
  tipo: 'AUTONOMO' | 'CLINICA';
}) {
  const { clinicaId, userId, sid, tipo } = params;

  const perfil = await prisma.$transaction(async (tx) => {
    await travarClinica(tx, clinicaId);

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

    const vinculo = await tx.clinicaUsuario.findUnique({
      where: { clinicaId_usuarioId: { clinicaId, usuarioId: userId } },
      select: { perfil: true },
    });
    if (!vinculo) throw new AppError('Usuário não encontrado', 404);
    return vinculo.perfil;
  });

  // Perfil e tipo são resolvidos do vínculo a cada requisição; a sessão atual é
  // apenas renovada (mesmo `sid`) para manter o contrato de resposta do frontend.
  const tokens = await emitirSessao(userId, clinicaId, sid);

  return {
    tipo,
    perfil,
    tokens,
  };
}
