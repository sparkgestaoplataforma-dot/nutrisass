import { Request, Response } from "express";
import { ehPerfilAdministrador } from "@nutricao/shared";
import { getIO } from "@/shared/providers/socket";
import { getClinicaId, getUsuarioId } from "@/shared/middlewares/auth";
import { AppError } from "@/shared/middlewares/errorHandler";
import * as service from "./agenda.service";
import { enviarNotificacaoIndividual } from "@/modules/notificacoes/infra/notificacoes.controller";

function getMensagemIntuitiva(status: string, nomePaciente: string, dataFormatada: string): string {
  switch (status?.toUpperCase()) {
    case "PRESENTE":
      return `O cliente ${nomePaciente} se encontra presente e pronto para ser atendido.`;
    case "CANCELADO":
      return `O agendamento do dia ${dataFormatada} foi cancelado. Paciente: ${nomePaciente}.`;
    case "CONFIRMOU":
      return `O paciente ${nomePaciente} confirmou presença para o dia ${dataFormatada}.`;
    case "REALIZADO":
      return `O atendimento do paciente ${nomePaciente} foi finalizado com sucesso.`;
    case "NAO_COMPARECEU":
      return `O paciente ${nomePaciente} não compareceu ao agendamento do dia ${dataFormatada}.`;
    case "DESISTIU":
      return `O paciente ${nomePaciente} desistiu do agendamento do dia ${dataFormatada}.`;
    case "REMARCOU":
      return `O paciente ${nomePaciente} remarcou o agendamento do dia ${dataFormatada}.`;
    case "ENCAIXE":
      return `O paciente ${nomePaciente} foi encaixado na agenda do dia ${dataFormatada}.`;
    case "AGENDADO":
    default:
      return `O status do agendamento do paciente ${nomePaciente} (${dataFormatada}) foi alterado para ${status}.`;
  }
}

export async function listar(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const { data, nutricionistaId } = req.query;
  const usuarioId = getUsuarioId(req);
  const usuarioPerfil = req.user!.perfil;

  const dataStr = (data as string) || new Date().toISOString().split("T")[0];

  const isAutonomo = req.user!.tipoClinica === "AUTONOMO";
  const targetNutricionistaId = isAutonomo
    ? usuarioId
    : usuarioPerfil === "SECRETARIA" || ehPerfilAdministrador(usuarioPerfil)
      ? nutricionistaId
        ? (nutricionistaId as string)
        : undefined
      : usuarioId;

  const agendamentos = await service.pegarAgendamentosDia(
    dataStr,
    clinicaId,
    targetNutricionistaId,
    usuarioPerfil as string,
  );

  return res.json({ success: true, data: agendamentos });
}

export async function criar(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);

  if (req.body.criadoPorUsuarioId !== req.user!.userId) {
    throw new AppError("O emissor do agendamento deve ser o usuário logado", 403);
  }

  if (req.user!.perfil === "NUTRICIONISTA") {
    if (req.body.nutricionistaId !== req.user!.userId) {
      throw new AppError("Nutricionista só pode criar agendamentos para si mesmo", 403);
    }
  }

  const agendamento = await service.criarAgendamento(
    req.body,
    req.user!.userId,
    clinicaId,
  );
  const dataFormatada = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(agendamento.dataHora));

  const notificacaoId = crypto.randomUUID();
  const notificacaoData = {
    id: notificacaoId,
    tipo: "AGENDAMENTO" as const,
    titulo: "Novo agendamento",
    mensagem: `Novo agendamento marcado para o dia ${dataFormatada} com o paciente ${agendamento.paciente.nome}.`,
    agendamentoId: agendamento.id,
    pacienteId: agendamento.pacienteId,
    createdAt: new Date().toISOString(),
  };

  await enviarNotificacaoIndividual(
    notificacaoId,
    clinicaId,
    req.user!.userId,
    agendamento.nutricionistaId,
    notificacaoData,
  );
  return res.status(201).json({ success: true, data: agendamento });
}

export async function editar(req: Request<{ id: string }>, res: Response) {
  const { id } = req.params;
  const clinicaId = getClinicaId(req);

  const agendamentoOriginal = await service.buscarAgendamentoPorId(id, clinicaId);
  const agendamento = await service.editarAgendamento(id, req.body, clinicaId);

  const dataFormatada = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(agendamento.dataHora));

  let titulo = "Agendamento atualizado";
  let mensagem = `Os detalhes do agendamento do paciente ${agendamento.paciente.nome} para o dia ${dataFormatada} foram atualizados.`;

  const statusMudou = req.body.status && agendamentoOriginal.status !== agendamento.status;
  const dataMudou =
    req.body.dataHora &&
    agendamentoOriginal.dataHora.getTime() !== agendamento.dataHora.getTime();

  if (statusMudou && dataMudou) {
    mensagem = `O agendamento foi reagendado para ${dataFormatada} e o status alterado para ${agendamento.status}. Paciente: ${agendamento.paciente.nome}.`;
  } else if (statusMudou) {
    titulo = "Status do agendamento atualizado";
    mensagem = getMensagemIntuitiva(agendamento.status, agendamento.paciente.nome, dataFormatada);
  } else if (dataMudou) {
    titulo = "Agendamento reagendado";
    mensagem = `O agendamento do paciente ${agendamento.paciente.nome} foi reagendado para o dia ${dataFormatada}.`;
  }

  const notificacaoId = crypto.randomUUID();
  const notificacaoData = {
    id: notificacaoId,
    tipo: "AGENDAMENTO" as const,
    titulo,
    mensagem,
    agendamentoId: agendamento.id,
    pacienteId: agendamento.pacienteId,
    createdAt: new Date().toISOString(),
  };

  await enviarNotificacaoIndividual(
    notificacaoId,
    clinicaId,
    req.user!.userId,
    agendamento.nutricionistaId,
    notificacaoData,
  );

  getIO().to(`clinica:${clinicaId}`).emit("agenda:atualizado", agendamento);

  return res.json({ success: true, data: agendamento });
}

export async function alterarStatus(req: Request<{ id: string }>, res: Response) {
  const { id } = req.params;
  const clinicaId = getClinicaId(req);
  const agendamento = await service.alterarStatusAgendamento(id, req.body, clinicaId);

  const dataFormatada = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(agendamento.dataHora));
  const notificacaoId = crypto.randomUUID();
  const notificacaoData = {
    id: notificacaoId,
    tipo: "AGENDAMENTO" as const,
    titulo: "Status do agendamento atualizado",
    mensagem: getMensagemIntuitiva(agendamento.status, agendamento.paciente.nome, dataFormatada),
    agendamentoId: agendamento.id,
    pacienteId: agendamento.pacienteId,
    createdAt: new Date().toISOString(),
  };

  await enviarNotificacaoIndividual(
    notificacaoId,
    clinicaId,
    req.user!.userId,
    agendamento.nutricionistaId,
    notificacaoData,
  );

  getIO().to(`clinica:${clinicaId}`).emit("agenda:status", agendamento);

  return res.json({ success: true, data: agendamento });
}

export async function excluir(req: Request<{ id: string }>, res: Response) {
  const { id } = req.params;
  const clinicaId = getClinicaId(req);
  const agendamento = await service.excluirAgendamento(id, clinicaId);

  const dataFormatada = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(agendamento.dataHora));
  const notificacaoId = crypto.randomUUID();
  const notificacaoData = {
    id: notificacaoId,
    tipo: "AGENDAMENTO" as const,
    titulo: "Agendamento excluído",
    mensagem: `O agendamento do dia ${dataFormatada} foi cancelado/excluído. Paciente: ${agendamento.paciente.nome}.`,
    agendamentoId: agendamento.id,
    pacienteId: agendamento.pacienteId,
    createdAt: new Date().toISOString(),
  };

  await enviarNotificacaoIndividual(
    notificacaoId,
    clinicaId,
    req.user!.userId,
    agendamento.nutricionistaId,
    notificacaoData,
  );

  getIO().to(`clinica:${clinicaId}`).emit("agenda:excluido", { id });

  return res.json({ success: true, message: "Agendamento excluído" });
}

// Dados consolidados para preenchimento da Guia de Consulta TISS (padrão ANS)
export async function guiaTiss(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const { id } = req.params;

  const data = await service.obterDadosGuiaTiss(id, clinicaId);

  return res.json({
    success: true,
    data,
  });
}
