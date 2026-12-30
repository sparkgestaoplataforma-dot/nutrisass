import { z } from "zod";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import {
  fichaDoPaciente,
  garantirPacienteVinculado,
  garantirProfissionalVinculado,
  pacienteNaClinica,
} from "@/modules/vinculos/infra/vinculos.service";
import {
  PERFIS_CLINICOS,
  type CreateAgendamentoInput,
  type UpdateAgendamentoInput,
  type UpdateStatusInput,
} from "@nutricao/shared";

function parseLocalDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Nome e contatos do paciente vêm da ficha DESTA clínica (`ClinicaPaciente`). */
const FICHA_AGENDA = { nome: true, telefone: true, email: true } as const;
const FICHA_RESUMO = { nome: true, telefone: true } as const;

/** Substitui a relação `paciente` pelo formato achatado `{ id, ...ficha }`. */
function comFichaDoPaciente<A extends { paciente: { id: string; vinculos: object[] } }>(
  agendamento: A,
): Omit<A, "paciente"> & {
  paciente: Omit<A["paciente"], "vinculos"> & A["paciente"]["vinculos"][number];
} {
  return { ...agendamento, paciente: fichaDoPaciente<A["paciente"]>(agendamento.paciente) };
}

const STATUS_INATIVOS = ["CANCELADO", "NAO_COMPARECEU", "DESISTIU", "REMARCOU"] as const;

/** Perfis que podem ser o profissional responsável por um agendamento. */
const PERFIS_ATENDIMENTO = PERFIS_CLINICOS;

/**
 * Conflito de horário do profissional:
 * - na própria clínica: bloqueia, exceto quando o agendamento é um encaixe;
 * - em outra clínica em que o profissional atende: sempre bloqueia (ele não pode
 *   estar em dois lugares), com mensagem genérica que não revela dados da outra clínica.
 */
async function verificarConflitoHorario(
  db: Prisma.TransactionClient,
  nutricionistaId: string,
  clinicaId: string,
  dataHora: Date,
  encaixe: boolean,
  excluirAgendamentoId?: string,
) {
  // Outra clínica: qualquer agendamento ativo conflita (inclusive encaixes de lá).
  // Mesma clínica: só agendamentos normais conflitam, e nunca quando o novo é encaixe.
  const escopos: Prisma.AgendamentoWhereInput[] = [{ clinicaId: { not: clinicaId } }];
  if (!encaixe) escopos.push({ clinicaId, encaixe: false });

  const conflito = await db.agendamento.findFirst({
    where: {
      nutricionistaId,
      dataHora,
      status: { notIn: [...STATUS_INATIVOS] },
      ...(excluirAgendamentoId && { id: { not: excluirAgendamentoId } }),
      OR: escopos,
    },
    select: { clinicaId: true },
  });

  if (!conflito) return;

  if (conflito.clinicaId !== clinicaId) {
    throw new AppError("O profissional não está disponível neste horário.", 400);
  }

  throw new AppError(
    "Já existe um agendamento ativo para este nutricionista neste horário. Caso deseje marcar no mesmo horário, utilize a opção de Encaixe.",
    400,
  );
}

/**
 * Executa checagem de conflito + gravação numa transação com os profissionais
 * bloqueados (`SELECT ... FOR UPDATE` na linha do usuário). Requisições simultâneas
 * para o mesmo profissional são serializadas, então duas não passam juntas pela
 * checagem. IDs ordenados evitam deadlock quando dois profissionais são bloqueados.
 */
async function comProfissionaisBloqueados<T>(
  ids: string[],
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    for (const id of [...new Set(ids)].sort()) {
      await tx.$queryRaw`SELECT "id" FROM "usuarios" WHERE "id" = ${id} FOR UPDATE`;
    }
    return fn(tx);
  });
}

async function garantirConvenioDaClinica(convenioId: string | null | undefined, clinicaId: string) {
  if (!convenioId) return;
  const convenio = await prisma.convenio.findFirst({
    where: { id: convenioId, clinicaId },
    select: { id: true },
  });
  if (!convenio) throw new AppError("Convênio não encontrado", 404);
}

export async function pegarAgendamentosDia(
  data: string,
  clinicaId: string,
  usuarioId?: string,
  _usuarioPerfil?: string,
) {
  const schema = z.object({
    clinicaId: z.string().uuid("ID da clínica inválido"),
    usuarioId: z.string().uuid("ID do usuário inválido").optional(),
  });

  const { clinicaId: vClinicaId, usuarioId: vUsuarioId } = schema.parse({
    clinicaId,
    usuarioId,
  });

  const inicio = parseLocalDate(data);
  inicio.setHours(0, 0, 0, 0);

  const fim = parseLocalDate(data);
  fim.setHours(23, 59, 59, 999);

  const where: Prisma.AgendamentoWhereInput = {
    clinicaId: vClinicaId,
    dataHora: { gte: inicio, lte: fim },
  };

  if (vUsuarioId) {
    where.nutricionistaId = vUsuarioId;
  }

  const agendamentos = await prisma.agendamento.findMany({
    where,
    include: {
      paciente: pacienteNaClinica(vClinicaId, FICHA_AGENDA),
      nutricionista: { select: { nome: true } },
      convenio: { select: { id: true, nome: true } },
    },
    orderBy: { dataHora: "asc" },
  });

  return agendamentos.map(comFichaDoPaciente);
}

export async function buscarAgendamentoPorId(id: string, clinicaId: string) {
  const agendamento = await prisma.agendamento.findFirst({
    where: { id, clinicaId },
  });
  if (!agendamento) {
    throw new AppError("Agendamento não encontrado", 404);
  }
  return agendamento;
}

export async function criarAgendamento(
  input: CreateAgendamentoInput,
  usuarioId: string,
  clinicaId: string,
) {
  // Paciente e profissional precisam de vínculo ATIVO com a clínica da sessão;
  // convênio precisa ser da clínica. Nenhum ID do cliente substitui esse contexto.
  await garantirPacienteVinculado(input.pacienteId, clinicaId);
  await garantirProfissionalVinculado(input.nutricionistaId, clinicaId, PERFIS_ATENDIMENTO);
  await garantirConvenioDaClinica(input.convenioId, clinicaId);

  const dataHora = new Date(input.dataHora);
  const encaixe = input.encaixe || false;

  const criado = await comProfissionaisBloqueados([input.nutricionistaId], async (tx) => {
    await verificarConflitoHorario(tx, input.nutricionistaId, clinicaId, dataHora, encaixe);

    return tx.agendamento.create({
      data: {
        clinicaId,
        pacienteId: input.pacienteId,
        criadoPorUsuarioId: usuarioId,
        nutricionistaId: input.nutricionistaId,
        convenioId: input.convenioId || null,
        dataHora,
        tipo: input.tipo,
        status: input.status || "AGENDADO",
        encaixe,
        observacao: input.observacao || null,
      },
      include: {
        paciente: pacienteNaClinica(clinicaId, FICHA_RESUMO),
        convenio: { select: { id: true, nome: true } },
      },
    });
  });

  return comFichaDoPaciente(criado);
}

export async function editarAgendamento(
  id: string,
  input: UpdateAgendamentoInput,
  clinicaId: string,
) {
  const existente = await prisma.agendamento.findFirst({
    where: { id, clinicaId },
  });

  if (!existente) {
    throw new AppError("Agendamento não encontrado", 404);
  }

  if (input.pacienteId && input.pacienteId !== existente.pacienteId) {
    await garantirPacienteVinculado(input.pacienteId, clinicaId);
  }
  if (input.nutricionistaId && input.nutricionistaId !== existente.nutricionistaId) {
    await garantirProfissionalVinculado(input.nutricionistaId, clinicaId, PERFIS_ATENDIMENTO);
  }
  if (input.convenioId) await garantirConvenioDaClinica(input.convenioId, clinicaId);

  const dataHora = input.dataHora ? new Date(input.dataHora) : existente.dataHora;
  const nutricionistaId = input.nutricionistaId || existente.nutricionistaId;
  const encaixe = input.encaixe !== undefined ? input.encaixe : existente.encaixe;

  const agendamento = await comProfissionaisBloqueados(
    [nutricionistaId, existente.nutricionistaId],
    async (tx) => {
      await verificarConflitoHorario(tx, nutricionistaId, clinicaId, dataHora, encaixe, id);

      return tx.agendamento.update({
        where: { id },
        data: {
          ...(input.pacienteId && { pacienteId: input.pacienteId }),
          ...(input.nutricionistaId && {
            nutricionistaId: input.nutricionistaId,
          }),
          ...(input.convenioId !== undefined && {
            convenioId: input.convenioId || null,
          }),
          ...(input.dataHora && { dataHora: new Date(input.dataHora) }),
          ...(input.tipo && { tipo: input.tipo }),
          ...(input.status && { status: input.status }),
          ...(input.encaixe !== undefined && { encaixe: input.encaixe }),
          ...(input.observacao !== undefined && {
            observacao: input.observacao || null,
          }),
        },
        include: {
          paciente: pacienteNaClinica(clinicaId, FICHA_AGENDA),
          convenio: { select: { id: true, nome: true } },
        },
      });
    },
  );

  return comFichaDoPaciente(agendamento);
}

export async function alterarStatusAgendamento(
  id: string,
  input: UpdateStatusInput,
  clinicaId: string,
) {
  const existente = await prisma.agendamento.findFirst({
    where: { id, clinicaId },
  });

  if (!existente) {
    throw new AppError("Agendamento não encontrado", 404);
  }

  const statusAnterior = existente.status;
  const novoStatus = input.status;

  const statusInativos: readonly string[] = STATUS_INATIVOS;
  const statusAnteriorInativo = statusInativos.includes(statusAnterior);
  const novoStatusAtivo = !statusInativos.includes(novoStatus);

  const agendamento = await comProfissionaisBloqueados([existente.nutricionistaId], async (tx) => {
    if (statusAnteriorInativo && novoStatusAtivo) {
      await verificarConflitoHorario(
        tx,
        existente.nutricionistaId,
        clinicaId,
        existente.dataHora,
        existente.encaixe,
        id,
      );
    }

    return tx.agendamento.update({
      where: { id },
      data: { status: novoStatus },
      include: {
        paciente: pacienteNaClinica(clinicaId, FICHA_RESUMO),
        convenio: { select: { id: true, nome: true } },
      },
    });
  });

  return comFichaDoPaciente(agendamento);
}

export async function excluirAgendamento(id: string, clinicaId: string) {
  const existente = await prisma.agendamento.findFirst({
    where: { id, clinicaId },
  });

  if (!existente) {
    throw new AppError("Agendamento não encontrado", 404);
  }

  const deleted = await prisma.agendamento.delete({
    where: { id },
    include: { paciente: pacienteNaClinica(clinicaId, { nome: true }) },
  });
  return comFichaDoPaciente(deleted);
}

export async function obterDadosGuiaTiss(id: string, clinicaId: string) {
  const agendamento = await prisma.agendamento.findFirst({
    where: { id, clinicaId },
    include: {
      // Identidade global (CPF, sexo, nascimento); os dados cadastrais vêm da ficha abaixo.
      paciente: {
        select: { id: true, cpf: true, sexo: true, dataNascimento: true },
      },
      convenio: true,
      nutricionista: { select: { id: true, nome: true, crn: true } },
      criadoPor: { select: { id: true, nome: true, crn: true } },
      clinica: {
        select: {
          id: true,
          nome: true,
          cnpj: true,
          telefone: true,
          email: true,
          endereco: true,
          logomarca: true,
        },
      },
    },
  });

  if (!agendamento) throw new AppError("Agendamento não encontrado", 404);

  // Ficha cadastral e convênio do paciente e perfis vêm dos vínculos com ESTA clínica.
  const [vinculoPaciente, vinculosProfissionais] = await Promise.all([
    prisma.clinicaPaciente.findUnique({
      where: {
        clinicaId_pacienteId: { clinicaId, pacienteId: agendamento.pacienteId },
      },
      select: {
        nome: true,
        email: true,
        telefone: true,
        whatsapp: true,
        identidade: true,
        ufIdentidade: true,
        orgaoExpedidor: true,
        endereco: true,
        bairro: true,
        municipio: true,
        uf: true,
        cep: true,
        profissao: true,
        escolaridade: true,
        nomeMae: true,
        numeroCarteira: true,
        validadeCarteira: true,
        convenio: true,
      },
    }),
    prisma.clinicaUsuario.findMany({
      where: {
        clinicaId,
        usuarioId: {
          in: [agendamento.nutricionistaId, agendamento.criadoPorUsuarioId],
        },
      },
      select: { usuarioId: true, perfil: true },
    }),
  ]);

  const perfilNaClinica = (usuarioId: string) =>
    vinculosProfissionais.find((v) => v.usuarioId === usuarioId)?.perfil ?? null;

  const nutricionista = {
    ...agendamento.nutricionista,
    perfil: perfilNaClinica(agendamento.nutricionistaId),
  };
  const criadoPor = {
    ...agendamento.criadoPor,
    perfil: perfilNaClinica(agendamento.criadoPorUsuarioId),
  };

  return {
    ...agendamento,
    paciente: {
      ...vinculoPaciente,
      ...agendamento.paciente,
      convenio: vinculoPaciente?.convenio ?? null,
    },
    nutricionista,
    criadoPor,
    usuario: nutricionista,
  };
}
