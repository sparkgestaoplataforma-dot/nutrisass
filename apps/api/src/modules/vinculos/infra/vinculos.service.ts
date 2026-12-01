import type { ClinicaDisponivel, Perfil, TipoClinica } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";

/**
 * Ponto único de verificação dos vínculos entre identidades globais
 * (`Usuario`, `Paciente`) e clínicas (`ClinicaUsuario`, `ClinicaPaciente`).
 *
 * Regras:
 * - Perfil e tipo da clínica vêm SEMPRE do vínculo, nunca do token ou do cliente.
 * - Somente vínculos de usuário ATIVOS autorizam operações.
 * - O vínculo do paciente autoriza o uso da identidade na clínica; sozinho, ele NÃO
 *   libera acesso a registros históricos de outras clínicas. Isso só acontece, para
 *   LEITURA, com o consentimento do paciente (`escopoLeituraHistorico`); escrita e
 *   exclusão continuam filtradas pelo `clinicaId` do próprio registro.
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

/**
 * Vínculo válido para operar na clínica: vínculo ATIVO em clínica ativa
 * (`Clinica.ativa = false` bloqueia todos os usuários daquela clínica).
 */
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
      clinica: { select: { tipo: true, ativa: true } },
    },
  });

  if (!vinculo || vinculo.status !== "ATIVO" || vinculo.clinica.ativa === false) return null;

  return {
    usuarioId,
    clinicaId,
    email: vinculo.usuario.email,
    perfil: vinculo.perfil,
    tipoClinica: vinculo.clinica.tipo,
  };
}

/**
 * Clínicas em que o usuário possui vínculo válido (vínculo ATIVO em clínica ativa),
 * com o perfil de cada vínculo — as opções da tela de seleção de clínica.
 */
export async function listarClinicasAtivasDoUsuario(usuarioId: string): Promise<ClinicaDisponivel[]> {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { usuarioId, status: "ATIVO", clinica: { ativa: true } },
    select: {
      perfil: true,
      clinica: { select: { id: true, nome: true, tipo: true, logomarca: true } },
    },
    orderBy: { clinica: { nome: "asc" } },
  });

  return vinculos.map((v) => ({
    clinicaId: v.clinica.id,
    nome: v.clinica.nome,
    logomarca: v.clinica.logomarca,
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

/**
 * Filtro Prisma de LEITURA do histórico clínico de um paciente (evoluções, medidas,
 * exames, avaliações e planos alimentares), comum a todos os modelos históricos.
 */
export interface EscopoHistorico {
  pacienteId: string;
  /** Clínica da sessão, ou as clínicas cujo histórico o paciente autorizou compartilhar. */
  clinicaId: string | { in: string[] };
}

/**
 * Define quais registros históricos a clínica da sessão pode CONSULTAR:
 * - exige vínculo do paciente com a clínica da sessão (ATIVO ou encerrado), senão 404;
 * - padrão: somente os registros da própria clínica;
 * - com o consentimento GLOBAL do paciente (`Paciente.termoAssinado`) e vínculo ATIVO
 *   da clínica da sessão: registros de todas as clínicas às quais o paciente está
 *   vinculado.
 *
 * Vale apenas para leitura. Edição e exclusão continuam restritas ao `clinicaId` do
 * próprio registro: a clínica de origem segue sendo a proprietária.
 */
export async function escopoLeituraHistorico(
  pacienteId: string,
  clinicaId: string,
): Promise<EscopoHistorico> {
  await garantirPacienteVinculado(pacienteId, clinicaId, { permitirEncerrado: true });

  const vinculosComConsentimento = await prisma.clinicaPaciente.findMany({
    where: { pacienteId, paciente: { termoAssinado: true } },
    select: { clinicaId: true, status: true },
  });

  const vinculoDaSessao = vinculosComConsentimento.find((v) => v.clinicaId === clinicaId);
  if (vinculoDaSessao?.status !== "ATIVO") return { pacienteId, clinicaId };

  return { pacienteId, clinicaId: { in: vinculosComConsentimento.map((v) => v.clinicaId) } };
}

/**
 * Escopo de leitura de UM registro por id. Sem o paciente informado, a leitura fica
 * restrita à própria clínica; com ele, segue o consentimento (`escopoLeituraHistorico`)
 * e o registro precisa pertencer a esse paciente.
 */
export async function escopoLeituraRegistro(
  clinicaId: string,
  pacienteId?: string,
): Promise<{ clinicaId: EscopoHistorico["clinicaId"]; pacienteId?: string }> {
  return pacienteId ? escopoLeituraHistorico(pacienteId, clinicaId) : { clinicaId };
}

/** Nome da clínica de origem do registro, para identificar históricos compartilhados. */
export const incluirClinicaDeOrigem = { clinica: { select: { nome: true } } } as const;
