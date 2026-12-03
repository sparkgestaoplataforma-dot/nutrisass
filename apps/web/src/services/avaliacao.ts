import { api } from "./api";
import type { ApiResponse, PaginatedResponse } from "@nutricao/shared";
import { formatarDataBrasilia } from "@/utils/date";

export interface RegraInterpretacao {
  id: string;
  pontuacaoMin: number;
  pontuacaoMax: number;
  classificacao: string;
  questionarioId: string;
}

export interface Avaliacao {
  id: string;
  dataRealizacao: string;
  dataRealizacaoFormatada?: string;
  scoreTotal: number;
  pacienteId: string;
  questionarioId: string;
  /** Clínica de origem (avaliações de outras clínicas chegam com o consentimento do paciente). */
  clinicaId: string;
  clinica?: { nome: string } | null;
  regraInterpretacao?: string | null;
  questionario?: {
    regras: RegraInterpretacao[];
  };
}

export interface PerguntaAvaliacao {
  id: string;
  descricao: string;
  ordem: number;
  respostas: Array<{
    nota: number;
  }>;
}

export interface ModuloAvaliacao {
  id: string;
  nome: string;
  ordem: number;
  perguntas: PerguntaAvaliacao[];
}

export interface LabelEscolhaAvaliacao {
  nota: number;
  label: string;
}

export type AvaliacaoComRespostas = Avaliacao & {
  questionario: {
    regras: RegraInterpretacao[];
    modulos: ModuloAvaliacao[];
    labelEscolha: LabelEscolhaAvaliacao[];
  };
};


export interface Avaliacoes {
  id: string;
  dataRealizacao: string;
  scoreTotal: number;
  pacienteId: string;
  questionarioId: string;
}


/** Informar o paciente permite ler avaliações dele feitas em outras clínicas (com consentimento). */
export async function getAvaliacoesPorId(Id: string, pacienteId?: string) {
  const response = await api.get<ApiResponse<Avaliacao & { dataRealizacaoFormatada?: string }>>(`/avaliacoes/${Id}`, {
    params: pacienteId ? { pacienteId } : undefined,
  });
  
  if (response.data.data) {
    response.data.data.dataRealizacaoFormatada = formatarDataBrasilia(response.data.data.dataRealizacao);
  }
  
  return response.data;
}

/** Informar o paciente permite ler avaliações dele feitas em outras clínicas (com consentimento). */
export async function getAvaliacaoComRespostas(Id: string, pacienteId?: string) {
  const response = await api.get<ApiResponse<AvaliacaoComRespostas & { dataRealizacaoFormatada?: string }>>(
    `/avaliacoes/${Id}/questionario`,
    { params: pacienteId ? { pacienteId } : undefined },
  );

  if (response.data.data) {
    response.data.data.dataRealizacaoFormatada = formatarDataBrasilia(response.data.data.dataRealizacao);
  }

  return response.data;
}

export async function getAvaliacoesPorPacienteId(
  PacienteId: string,
  page: number = 1,
  limit: number = 20
) {
  const response = await api.get<ApiResponse<PaginatedResponse<Avaliacao & { dataRealizacaoFormatada?: string }>>>(
    `/pacientes/${PacienteId}/avaliacoes`,
    { params: { page, limit } }
  );

  if (response.data.data?.data) {
    response.data.data.data = response.data.data.data.map(av => ({
      ...av,
      dataRealizacaoFormatada: formatarDataBrasilia(av.dataRealizacao)
    }));
  }

  return response.data;
}

export async function DeleteAvaliacao(Id: string) {
  const response = await api.delete(`/avaliacoes/${Id}`);
  return response;
}
