import axios from "axios";
import type {
  ApiResponse,
  CreatePacienteQuestionarioAvaliacaoInput,
  PaginatedResponse,
} from "@nutricao/shared";
import { api } from "@/services/api";

const publicApi = axios.create({
  baseURL: "/api",
});

export interface QuestionarioPergunta {
  id: string;
  descricao: string;
  ordem: number;
  moduloId: string;
}

export interface QuestionarioModulo {
  id: string;
  nome: string;
  ordem: number;
  questionarioId: string;
  perguntas: QuestionarioPergunta[];
}

export interface QuestionarioLabelEscolha {
  id: string;
  nota: number;
  label: string;
}

export interface QuestionarioDetalhe {
  id: string;
  clinicaId: string;
  nome: string;
  versao: number;
  ativo: boolean;
  modulos: QuestionarioModulo[];
  labelEscolha?: QuestionarioLabelEscolha[];
}

export interface RespostaPayload {
  perguntaId: string;
  nota: number;
}

export interface QuestionarioListItem {
  id: string;
  nome: string;
  versao: number;
  ativo: boolean;
  totalModulos: number;
}

export async function buscarQuestionario(questionarioId: string) {
  const { data } = await publicApi.get<ApiResponse<QuestionarioDetalhe>>(
    `/questionarios/${questionarioId}`,
  );

  return data.data as QuestionarioDetalhe;
}

/** Respostas + resposta ao termo de compartilhamento (quando ainda não aceito). */
export async function enviarRespostasQuestionario(
  pacienteId: string,
  questionarioId: string,
  payload: CreatePacienteQuestionarioAvaliacaoInput,
) {
  const { data } = await publicApi.post<ApiResponse<unknown>>(
    `/pacientes/${pacienteId}/questionarios/${questionarioId}/avaliacoes`,
    payload,
  );

  return data;
}

/** Situação do termo de compartilhamento do histórico (rota pública do questionário). */
export async function buscarConsentimentoPublico(pacienteId: string, questionarioId: string) {
  const { data } = await publicApi.get<ApiResponse<{ termoAssinado: boolean }>>(
    `/pacientes/${pacienteId}/questionarios/${questionarioId}/consentimento`,
  );

  return data.data!;
}

export async function listarQuestionarios() {
  const { data } =
    await api.get<ApiResponse<PaginatedResponse<QuestionarioListItem>>>(
      "/questionarios",
    );

  return data.data?.data ?? [];
}

export async function criarQuestionarioDefault() {
  const { data } = await api.post<ApiResponse<unknown>>(
    "/questionarios/default",
  );

  return data;
}
