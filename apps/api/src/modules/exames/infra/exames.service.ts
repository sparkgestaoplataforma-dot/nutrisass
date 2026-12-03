import type {
  CreateExameBaseInput,
  LancarExameExternoInput,
  RegistrarResultadoInput,
  UpdateExameBaseInput,
} from '@nutricao/shared';
import { prisma, type Prisma } from '@/shared/providers/prisma';
import { AppError } from '@/shared/middlewares/errorHandler';
import { apagarOuOcultar } from '@/shared/utils/apagar-ou-ocultar';
import {
  escopoLeituraHistorico,
  garantirPacienteVinculado,
  incluirClinicaDeOrigem,
} from '@/modules/vinculos/infra/vinculos.service';

function normalizeText(str: string): string {
  return (str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

// ==========================================
// Exames Base (Configuração / Catálogo)
// ==========================================

export async function listarExamesBase(
  clinicaId: string,
  params: {
    tipo?: string;
    search?: string;
    page?: number;
    limit?: number;
    hasExplicitPage?: boolean;
  },
) {
  const { tipo, search, page = 1, limit } = params;
  // Exames ocultos (excluídos) não aparecem no catálogo (SAASN-184).
  const where: Prisma.ExameBaseWhereInput = { clinicaId, ativo: true };
  if (tipo === 'base') where.isBase = true;
  if (tipo === 'custom') where.isBase = false;

  const pageNum = Math.max(1, page || 1);
  const requestedLimit = limit !== undefined ? limit : params.hasExplicitPage ? 20 : 100;
  const limitNum = Math.min(Math.max(1, requestedLimit || 20), 100);

  let exames = await prisma.exameBase.findMany({
    where,
    orderBy: { nome: 'asc' },
  });

  if (search && search.trim()) {
    const term = normalizeText(search.trim());
    exames = exames.filter(
      (e) => normalizeText(e.nome).includes(term) || normalizeText(e.codigo).includes(term),
    );
  }

  const total = exames.length;
  const skip = (pageNum - 1) * limitNum;
  const paginatedExames = exames.slice(skip, skip + limitNum);

  return {
    data: paginatedExames,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum) || 1,
  };
}

export async function criarExameBase(clinicaId: string, dados: CreateExameBaseInput) {
  const existente = await prisma.exameBase.findFirst({
    where: { clinicaId, codigo: dados.codigo },
  });
  if (existente?.ativo) throw new AppError('Código de exame já existe', 409);
  if (existente) {
    // Código de um exame oculto: reativa o mesmo registro (o código é único por clínica).
    return prisma.exameBase.update({
      where: { id: existente.id },
      data: { ...dados, ativo: true },
    });
  }

  return prisma.exameBase.create({
    data: { ...dados, clinicaId, isBase: false },
  });
}

export async function editarExameBase(
  id: string,
  clinicaId: string,
  dados: UpdateExameBaseInput,
) {
  const existente = await prisma.exameBase.findFirst({ where: { id, clinicaId, ativo: true } });
  if (!existente) throw new AppError('Exame não encontrado', 404);
  if (existente.isBase) throw new AppError('Exames base não podem ser editados', 403);

  // Somente campos do schema de edição: clínica e `isBase` nunca vêm do cliente.
  return prisma.exameBase.update({ where: { id }, data: dados });
}

export async function excluirExameBase(id: string, clinicaId: string) {
  const existente = await prisma.exameBase.findFirst({ where: { id, clinicaId, ativo: true } });
  if (!existente) throw new AppError('Exame não encontrado', 404);
  if (existente.isBase) throw new AppError('Exames base não podem ser excluídos', 403);

  // Sem uso é apagado; com solicitações já feitas é só ocultado.
  await apagarOuOcultar(
    () => prisma.exameBase.delete({ where: { id } }),
    () => prisma.exameBase.update({ where: { id }, data: { ativo: false } }),
  );
}

// ==========================================
// Solicitações e Resultados de Exame (Paciente)
// ==========================================
// Isolamento: solicitações são alteradas/excluídas somente pela clínica do PRÓPRIO
// registro; a leitura inclui as de outras clínicas apenas com aceite vigente do termo
// de compartilhamento solicitado por esta clínica (`escopoLeituraHistorico`). Criação grava o `clinicaId` da sessão e exige
// vínculo ATIVO do paciente; vínculo encerrado deixa o histórico da clínica somente
// leitura. O profissional responsável (`usuarioId`) vem sempre da sessão.

export async function listarSolicitacoesPaciente(pacienteId: string, clinicaId: string) {
  const escopo = await escopoLeituraHistorico(pacienteId, clinicaId);

  return prisma.solicitacaoExame.findMany({
    where: escopo,
    include: {
      usuario: { select: { id: true, nome: true } },
      ...incluirClinicaDeOrigem,
      itens: {
        include: { exameBase: true },
      },
    },
    orderBy: { dataSolicitada: 'desc' },
  });
}

async function garantirExamesDaClinica(exameIds: string[], clinicaId: string) {
  const examesValidos = await prisma.exameBase.count({
    where: { id: { in: exameIds }, clinicaId },
  });
  if (examesValidos !== exameIds.length) throw new AppError('Exame inválido', 400);
}

export async function solicitarExamePaciente(
  pacienteId: string,
  clinicaId: string,
  exameBaseIds: string[],
  usuarioId: string,
) {
  await garantirPacienteVinculado(pacienteId, clinicaId);

  const exameIds = [...new Set<string>(exameBaseIds)];
  await garantirExamesDaClinica(exameIds, clinicaId);

  return prisma.solicitacaoExame.create({
    data: {
      pacienteId,
      clinicaId,
      usuarioId,
      itens: {
        create: exameIds.map((exameBaseId) => ({ exameBaseId })),
      },
    },
    include: {
      itens: { include: { exameBase: true } },
    },
  });
}

export async function lancarExameExternoPaciente(
  pacienteId: string,
  clinicaId: string,
  payload: LancarExameExternoInput,
  usuarioId: string,
) {
  const { dataResultado, itens } = payload;

  await garantirPacienteVinculado(pacienteId, clinicaId);

  await garantirExamesDaClinica([...new Set(itens.map((i) => i.exameBaseId))], clinicaId);

  const data = new Date(dataResultado);

  return prisma.solicitacaoExame.create({
    data: {
      pacienteId,
      clinicaId,
      usuarioId,
      dataSolicitada: data,
      itens: {
        create: itens.map((item) => ({
          exameBaseId: item.exameBaseId,
          resultado: item.resultado,
          dataResultado: data,
        })),
      },
    },
    include: {
      itens: { include: { exameBase: true } },
    },
  });
}

export async function registrarResultadoExame(clinicaId: string, payload: RegistrarResultadoInput) {
  const { itemId, dataResultado, resultado } = payload;

  const item = await prisma.solicitacaoExameItem.findFirst({
    where: { id: itemId, solicitacao: { clinicaId } },
    select: { solicitacao: { select: { pacienteId: true } } },
  });
  if (!item) throw new AppError('Item de solicitação não encontrado', 404);
  await garantirPacienteVinculado(item.solicitacao.pacienteId, clinicaId);

  return prisma.solicitacaoExameItem.update({
    where: { id: itemId },
    data: {
      dataResultado: new Date(dataResultado),
      resultado,
    },
    include: { exameBase: true },
  });
}

export async function excluirSolicitacaoExame(id: string, clinicaId: string) {
  const existente = await prisma.solicitacaoExame.findFirst({
    where: { id, clinicaId },
    select: { pacienteId: true },
  });
  if (!existente) throw new AppError('Solicitação não encontrada', 404);
  await garantirPacienteVinculado(existente.pacienteId, clinicaId);

  await prisma.solicitacaoExame.delete({ where: { id } });
}
