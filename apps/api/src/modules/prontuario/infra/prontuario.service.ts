import type {
  CreateEvolucaoInput,
  CreateMedidaInput,
  UpdateEvolucaoInput,
  UpdateMedidaInput,
} from '@nutricao/shared';
import { prisma } from '@/shared/providers/prisma';
import { AppError } from '@/shared/middlewares/errorHandler';
import {
  escopoLeituraHistorico,
  garantirPacienteVinculado,
  incluirClinicaDeOrigem,
} from '@/modules/vinculos/infra/vinculos.service';

/**
 * Prontuário (evoluções e medidas). Isolamento:
 * - leitura: histórico da própria clínica e, com aceite vigente do termo de
 *   compartilhamento solicitado por esta clínica, todo o histórico do paciente
 *   (`escopoLeituraHistorico`);
 * - edição/exclusão: somente registros com o `clinicaId` da sessão (a clínica de
 *   origem é a proprietária, mesmo com o histórico compartilhado);
 * - criação grava o `clinicaId` da sessão e exige vínculo ATIVO do paciente;
 * - vínculo encerrado: a clínica ainda lê o próprio histórico, mas não o altera;
 * - o profissional responsável (`usuarioId`) vem sempre da sessão, nunca do cliente.
 */

/** Profissional que registrou o evento (nulo em registros anteriores a este campo) e clínica de origem. */
const incluirResponsavel = {
  usuario: { select: { id: true, nome: true } },
  ...incluirClinicaDeOrigem,
} as const;

// ==========================================
// Evolução Clínica
// ==========================================

export async function listarEvolucoesPaciente(pacienteId: string, clinicaId: string) {
  const escopo = await escopoLeituraHistorico(pacienteId, clinicaId);

  return prisma.evolucaoClinica.findMany({
    where: escopo,
    include: incluirResponsavel,
    orderBy: { criadoEm: 'desc' },
  });
}

export async function criarEvolucaoPaciente(
  pacienteId: string,
  clinicaId: string,
  dados: CreateEvolucaoInput,
  usuarioId: string,
) {
  await garantirPacienteVinculado(pacienteId, clinicaId);

  const { pacienteId: _ignorado, ...campos } = dados;
  return prisma.evolucaoClinica.create({
    data: { ...campos, pacienteId, clinicaId, usuarioId },
  });
}

async function buscarEvolucaoEditavel(id: string, clinicaId: string) {
  const existente = await prisma.evolucaoClinica.findFirst({
    where: { id, clinicaId },
    select: { pacienteId: true },
  });
  if (!existente) throw new AppError('Evolução não encontrada', 404);
  await garantirPacienteVinculado(existente.pacienteId, clinicaId);
}

export async function editarEvolucaoPaciente(
  id: string,
  clinicaId: string,
  dados: UpdateEvolucaoInput,
) {
  await buscarEvolucaoEditavel(id, clinicaId);

  return prisma.evolucaoClinica.update({
    where: { id },
    data: dados,
  });
}

export async function excluirEvolucaoPaciente(id: string, clinicaId: string) {
  await buscarEvolucaoEditavel(id, clinicaId);

  await prisma.evolucaoClinica.delete({ where: { id } });
}

// ==========================================
// Medidas Antropométricas
// ==========================================

export async function listarMedidasPaciente(pacienteId: string, clinicaId: string) {
  const escopo = await escopoLeituraHistorico(pacienteId, clinicaId);

  return prisma.medida.findMany({
    where: escopo,
    include: incluirResponsavel,
    orderBy: { data: 'desc' },
  });
}

export async function criarMedidaPaciente(
  pacienteId: string,
  clinicaId: string,
  dados: CreateMedidaInput,
  usuarioId: string,
) {
  await garantirPacienteVinculado(pacienteId, clinicaId);

  const { pacienteId: _ignorado, data, ...campos } = dados;
  return prisma.medida.create({
    data: {
      ...campos,
      pacienteId,
      clinicaId,
      usuarioId,
      data: new Date(data),
    },
  });
}

async function buscarMedidaEditavel(id: string, clinicaId: string) {
  const existente = await prisma.medida.findFirst({
    where: { id, clinicaId },
    select: { pacienteId: true },
  });
  if (!existente) throw new AppError('Medida não encontrada', 404);
  await garantirPacienteVinculado(existente.pacienteId, clinicaId);
}

export async function editarMedidaPaciente(
  id: string,
  clinicaId: string,
  dados: UpdateMedidaInput,
) {
  await buscarMedidaEditavel(id, clinicaId);

  const { data, ...campos } = dados;
  return prisma.medida.update({
    where: { id },
    data: { ...campos, ...(data && { data: new Date(data) }) },
  });
}

export async function excluirMedidaPaciente(id: string, clinicaId: string) {
  await buscarMedidaEditavel(id, clinicaId);

  await prisma.medida.delete({ where: { id } });
}
