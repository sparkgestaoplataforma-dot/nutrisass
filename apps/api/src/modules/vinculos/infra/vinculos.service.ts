import type { Perfil, TipoClinica } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";

/**
 * Ponto único de verificação dos vínculos entre identidades globais
 * (`Usuario`, `Paciente`) e clínicas (`ClinicaUsuario`, `ClinicaPaciente`).
 *
 * Regras:
 * - Perfil e tipo da clínica vêm SEMPRE do vínculo, nunca do token ou do cliente.
 * - Somente vínculos de usuário ATIVOS autorizam operações.
 * - O vínculo do paciente autoriza o uso da identidade na clínica; ele NÃO libera
 *   acesso a registros históricos de outras clínicas (esses continuam filtrados
 *   pelo `clinicaId` do próprio registro).
 * - Vínculo de paciente encerrado (INATIVO): a clínica lê o próprio histórico,
 *   mas não cria nem altera registros.
 */

export interface VinculoUsuarioAtivo {
  usuarioId: string;
  clinicaId: string;
  email: string;
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

export async function buscarVinculoUsuarioAtivo(
  usuarioId: string,
  clinicaId: string,
): Promise<VinculoUsuarioAtivo | null> {
  const vinculo = await prisma.clinicaUsuario.findUnique({
    where: { clinicaId_usuarioId: { clinicaId, usuarioId } },
    select: {
      perfil: true,
      status: true,
      usuario: { select: { email: true } },
      clinica: { select: { tipo: true } },
    },
  });

  if (!vinculo || vinculo.status !== "ATIVO") return null;

  return {
    usuarioId,
    clinicaId,
    email: vinculo.usuario.email,
    perfil: vinculo.perfil,
    tipoClinica: vinculo.clinica.tipo,
  };
}

/** Clínica em que o usuário possui vínculo ATIVO, com o perfil daquele vínculo. */
export interface ClinicaDoUsuario {
  clinicaId: string;
  nome: string;
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

export async function listarClinicasAtivasDoUsuario(usuarioId: string): Promise<ClinicaDoUsuario[]> {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { usuarioId, status: "ATIVO" },
    select: {
      perfil: true,
      clinica: { select: { id: true, nome: true, tipo: true } },
    },
    orderBy: { clinica: { nome: "asc" } },
  });

  return vinculos.map((v) => ({
    clinicaId: v.clinica.id,
    nome: v.clinica.nome,
    perfil: v.perfil,
    tipoClinica: v.clinica.tipo,
  }));
}

/**
 * Garante que o profissional informado possui vínculo ATIVO com a clínica e um
 * dos perfis permitidos. Responde 404 para não revelar identidades de outras clínicas.
 */
export async function garantirProfissionalVinculado(
  usuarioId: string,
  clinicaId: string,
  perfisPermitidos: readonly Perfil[],
): Promise<VinculoUsuarioAtivo> {
  const vinculo = await buscarVinculoUsuarioAtivo(usuarioId, clinicaId);
  if (!vinculo || !perfisPermitidos.includes(vinculo.perfil)) {
    throw new AppError("Profissional não encontrado", 404);
  }
  return vinculo;
}

/**
 * Garante que o paciente (identidade global) possui vínculo com a clínica.
 * - Padrão (escrita): exige vínculo ATIVO.
 * - `{ permitirEncerrado: true }` (leitura do histórico da própria clínica): aceita
 *   também vínculo INATIVO.
 * Responde 404 para não revelar a existência do paciente em outras clínicas.
 */
export async function garantirPacienteVinculado(
  pacienteId: string,
  clinicaId: string,
  opcoes: { permitirEncerrado?: boolean } = {},
): Promise<void> {
  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
    select: { status: true },
  });

  const permitido =
    vinculo?.status === "ATIVO" ||
    (opcoes.permitirEncerrado === true && vinculo?.status === "INATIVO");

  if (!permitido) throw new AppError("Paciente não encontrado", 404);
}
