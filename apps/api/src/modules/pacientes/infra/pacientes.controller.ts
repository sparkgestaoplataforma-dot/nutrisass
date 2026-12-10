import { Request, Response } from "express";
import { getClinicaId, getUsuarioId } from "@/shared/middlewares/auth";
import * as service from "./pacientes.service";
import * as consentimentos from "@/modules/consentimentos/infra/consentimentos.service";
import type {
  CreatePacienteQuestionarioAvaliacaoInput,
  SituacaoCpfPacienteResponse,
  UpdateIdentidadePacienteInput,
  VerificarCpfPacienteInput,
  VincularPacienteInput,
} from "@nutricao/shared";

export async function listar(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const { busca, page = "1", limit = "20" } = req.query;

  const data = await service.listarPacientesClinica(clinicaId, {
    busca: busca as string | undefined,
    page: Number(page),
    limit: Number(limit),
  });

  return res.json({
    success: true,
    data,
  });
}

/** Pacientes "excluídos" (vínculo encerrado) ainda não anonimizados: só ADMIN (rota). */
export async function listarInativos(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const { busca, page = "1", limit = "20" } = req.query;

  const data = await service.listarPacientesClinica(clinicaId, {
    busca: busca as string | undefined,
    page: Number(page),
    limit: Number(limit),
    situacao: "INATIVO",
  });

  return res.json({ success: true, data });
}

export async function buscarPorId(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const { id } = req.params;

  const paciente = await service.buscarPacientePorId(id, clinicaId);
  return res.json({ success: true, data: paciente });
}

export async function criar(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);

  const paciente = await service.criarPacienteClinica(clinicaId, req.body);
  return res.status(201).json({ success: true, data: paciente });
}

/** Situação do CPF no cadastro (somente a situação: nenhum dado da identidade). */
export async function verificarCpf(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const { cpf } = req.body as VerificarCpfPacienteInput;

  const data: SituacaoCpfPacienteResponse = {
    situacao: await service.verificarSituacaoCpf(clinicaId, cpf),
  };
  return res.json({ success: true, data });
}

/** Vincula um paciente existente (pelo CPF) à clínica da sessão, com a ficha desta clínica. */
export async function vincular(req: Request, res: Response) {
  const data = await service.vincularPacienteExistente(
    getClinicaId(req),
    getUsuarioId(req),
    req.body as VincularPacienteInput,
  );
  return res.status(201).json({ success: true, data });
}

/** Correção controlada da identidade global (somente paciente exclusivo da clínica). */
export async function corrigirIdentidade(req: Request<{ id: string }>, res: Response) {
  const paciente = await service.corrigirIdentidadePaciente(
    req.params.id,
    getClinicaId(req),
    req.body as UpdateIdentidadePacienteInput,
  );
  return res.json({ success: true, data: paciente });
}

/** Situação da autorização de compartilhamento do histórico para a clínica da sessão. */
export async function situacaoCompartilhamento(req: Request<{ id: string }>, res: Response) {
  const situacao = await consentimentos.situacaoCompartilhamento(req.params.id, getClinicaId(req));
  return res.json({ success: true, data: { situacao } });
}

/** Solicita ao paciente (por e-mail) a autorização de compartilhamento do histórico. */
export async function solicitarCompartilhamento(req: Request<{ id: string }>, res: Response) {
  const data = await consentimentos.solicitarCompartilhamento(
    req.params.id,
    getClinicaId(req),
    getUsuarioId(req),
  );
  return res.status(201).json({ success: true, data });
}

export async function editar(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const { id } = req.params;

  const paciente = await service.editarPacienteClinica(id, clinicaId, req.body);
  return res.json({ success: true, data: paciente });
}

export async function excluir(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const { id } = req.params;

  await service.encerrarVinculoPaciente(id, clinicaId);
  return res.json({ success: true, message: "Paciente excluído" });
}

export async function previaAnonimizacao(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);

  const data = await service.previaAnonimizacaoPaciente(req.params.id, clinicaId);
  return res.json({ success: true, data });
}

export async function anonimizar(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const usuarioId = getUsuarioId(req);

  const data = await service.anonimizarFichaPaciente(req.params.id, clinicaId, usuarioId);
  return res.json({ success: true, data, message: "Ficha do paciente anonimizada" });
}

export async function criarAvaliacao(req: Request, res: Response) {
  const payload = req.body as CreatePacienteQuestionarioAvaliacaoInput;
  const id = req.params.id as string;
  const questionarioId = req.params.questionarioId as string;

  const avaliacao = await service.criarAvaliacaoPaciente(id, questionarioId, payload);

  return res.status(201).json({
    success: true,
    data: avaliacao,
    message: "Questionário preenchido com sucesso",
  });
}

export async function buscarNomeNoQuestionario(
  req: Request<{ id: string; questionarioId: string }>,
  res: Response,
) {
  const nome = await service.pegarNomePacienteDoQuestionario(req.params.id, req.params.questionarioId);

  return res.json({ success: true, data: { nome } });
}

export async function listarAvaliacoes(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const { id } = req.params;
  const { page = "1", limit = "20" } = req.query;

  const pageNum = Number(page);
  const limitNum = Number(limit);

  const paginatedResult = await service.pegarAvaliacoesPaciente(
    id,
    clinicaId,
    pageNum,
    limitNum,
  );

  return res.json({ success: true, data: paginatedResult });
}
