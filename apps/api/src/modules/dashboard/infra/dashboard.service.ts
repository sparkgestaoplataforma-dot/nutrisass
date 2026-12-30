import { z } from "zod";
import { ehPerfilAdministrador } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { fichaDoPaciente, pacienteNaClinica } from "@/modules/vinculos/infra/vinculos.service";

export async function pegarDadosDashboard(
  clinicaId: string,
  usuarioId?: string,
  perfil?: string,
) {
  const isSecretariaOrAdmin = perfil === "SECRETARIA" || ehPerfilAdministrador(perfil);

  const schema = z.object({
    clinicaId: z.string().uuid("ID da clínica inválido"),
    usuarioId: isSecretariaOrAdmin
      ? z.string().uuid().optional()
      : z.string().uuid("O ID do usuário é obrigatório para o dashboard"),
  });

  const { clinicaId: vClinicaId, usuarioId: vUsuarioId } = schema.parse({
    clinicaId,
    usuarioId,
  });

  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const amanha = new Date(hoje);
  amanha.setDate(amanha.getDate() + 1);

  const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  const fimMes = new Date(
    hoje.getFullYear(),
    hoje.getMonth() + 1,
    0,
    23,
    59,
    59,
    999,
  );

  const whereAgenda: any = { clinicaId: vClinicaId };
  if (vUsuarioId) {
    whereAgenda.nutricionistaId = vUsuarioId;
  }

  const [
    totalPacientes,
    pacientesMes,
    agendaHoje,
    agendamentosMes,
    realizadosMes,
    canceladosMes,
    naoCompareceuMes,
    proximosAgendamentos,
  ] = await Promise.all([
    // Pacientes da clínica = vínculos ATIVOS (identidade global não pertence à clínica).
    prisma.clinicaPaciente.count({ where: { clinicaId: vClinicaId, status: "ATIVO" } }),

    // Novos no mês = vinculados à clínica no mês (mesmo que a identidade seja antiga).
    prisma.clinicaPaciente.count({
      where: {
        clinicaId: vClinicaId,
        criadoEm: { gte: inicioMes, lte: fimMes },
      },
    }),

    prisma.agendamento.count({
      where: { ...whereAgenda, dataHora: { gte: hoje, lt: amanha } },
    }),

    prisma.agendamento.count({
      where: { ...whereAgenda, dataHora: { gte: inicioMes, lte: fimMes } },
    }),

    prisma.agendamento.count({
      where: {
        ...whereAgenda,
        dataHora: { gte: inicioMes, lte: fimMes },
        status: "REALIZADO",
      },
    }),

    prisma.agendamento.count({
      where: {
        ...whereAgenda,
        dataHora: { gte: inicioMes, lte: fimMes },
        status: { in: ["CANCELADO", "DESISTIU"] },
      },
    }),

    prisma.agendamento.count({
      where: {
        ...whereAgenda,
        dataHora: { gte: inicioMes, lte: fimMes },
        status: "NAO_COMPARECEU",
      },
    }),

    prisma.agendamento.findMany({
      where: { ...whereAgenda, dataHora: { gte: hoje, lt: amanha } },
      include: {
        paciente: pacienteNaClinica(vClinicaId, { nome: true, telefone: true }),
        nutricionista: { select: { nome: true } },
        convenio: { select: { id: true, nome: true } },
      },
      orderBy: { dataHora: "asc" },
      take: 20,
    }),
  ]);

  return {
    totalPacientes,
    pacientesMes,
    agendaHoje,
    agendamentosMes,
    realizadosMes,
    canceladosMes,
    naoCompareceuMes,
    proximosAgendamentos: proximosAgendamentos.map((a) => ({
      ...a,
      paciente: fichaDoPaciente(a.paciente),
    })),
  };
}
