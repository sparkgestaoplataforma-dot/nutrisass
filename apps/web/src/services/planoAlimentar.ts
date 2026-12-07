import { api } from "./api";
import type { ApiResponse } from "@nutricao/shared";
import type { CreatePlanoAlimentarInput, UpdatePlanoAlimentarInput } from "@nutricao/shared";

export const OBJETIVO_LABELS: Record<string, string> = {
  EMAGRECIMENTO: "Emagrecimento",
  HIPERTROFIA: "Hipertrofia",
  MANUTENCAO: "Manutenção",
  REEDUCACAO_ALIMENTAR: "Reeducação Alimentar",
  OUTRO: "Outro",
};

// ==========================================
// Types
// ==========================================

export interface MedidaCaseira {
  id: string;
  nome: string;
  quantidadeEmGramas: number;
}

export interface AlimentoAPI {
  id: string;
  clinicaId: string | null;
  codigo: string | null;
  nome: string;
  grupo: string | null;
  calorias: number | null;
  proteinas: number | null;
  carboidratos: number | null;
  gorduras: number | null;
  fibra: number | null;
  medidasCaseiras: MedidaCaseira[];
}

export interface PlanoAlimentoAPI {
  id: string;
  alimentoId: string | null;
  medidaCaseiraId: string | null;
  alimento: string;
  quantidade: number;
  unidade: string;
  calorias: number | null;
  proteinas: number | null;
  carboidratos: number | null;
  gorduras: number | null;
  fibra?: number | null;
  observacao: string | null;
  alimentoRel?: {
    calorias?: number | null;
    proteinas?: number | null;
    carboidratos?: number | null;
    gorduras?: number | null;
    fibra?: number | null;
    medidasCaseiras: MedidaCaseira[];
  } | null;
}

export interface PlanoOpcaoRefeicaoAPI {
  id: string;
  nome: string | null;
  ordem: number;
  alimentos: PlanoAlimentoAPI[];
}

export interface PlanoRefeicaoAPI {
  id: string;
  nome: string;
  horario: string;
  ordem: number;
  opcoes: PlanoOpcaoRefeicaoAPI[];
}

export interface PlanoAlimentarAPI {
  id: string;
  clinicaId: string;
  pacienteId: string | null;
  isTemplate?: boolean;
  usuarioId: string;
  titulo: string;
  objetivo: string | null;
  metaCalorias: number | null;
  metaProteinas: number | null;
  metaCarboidratos: number | null;
  metaGorduras: number | null;
  recomendacaoAguaMl: number | null;
  observacoes: string | null;
  criadoEm: string;
  atualizadoEm: string;
  /** Clínica de origem (a listagem traz só o nome; a leitura por id traz também a logomarca). */
  clinica?: { nome: string; logomarca?: string | null };
  usuario?: { nome: string; email: string; crn?: string | null };
  paciente?: { id: string; nome: string; dataNascimento?: string | Date | null };
  refeicoes: PlanoRefeicaoAPI[];
}

export interface AlimentosListResponse {
  data: AlimentoAPI[];
  total: number;
  page: number;
  totalPages: number;
}

// ==========================================
// Planos Alimentares
// ==========================================

export async function listarPlanos(pacienteId: string) {
  const response = await api.get<ApiResponse<PlanoAlimentarAPI[]>>("/planos-alimentares", {
    params: { pacienteId, isTemplate: "false" },
  });
  return response.data;
}

export async function listarModelosPlano() {
  const response = await api.get<ApiResponse<PlanoAlimentarAPI[]>>("/planos-alimentares", {
    params: { isTemplate: "true" },
  });
  return response.data;
}

/**
 * Plano por id. Informar o paciente permite visualizar planos dele criados em outras
 * clínicas (somente leitura, se o paciente consentiu o compartilhamento).
 */
export async function buscarPlano(id: string, pacienteId?: string) {
  const response = await api.get<ApiResponse<PlanoAlimentarAPI>>(`/planos-alimentares/${id}`, {
    params: pacienteId ? { pacienteId } : undefined,
  });
  return response.data;
}

export async function criarPlano(data: CreatePlanoAlimentarInput) {
  const response = await api.post<ApiResponse<PlanoAlimentarAPI>>("/planos-alimentares", data);
  return response.data;
}

export async function atualizarPlano(id: string, data: UpdatePlanoAlimentarInput) {
  const response = await api.put<ApiResponse<PlanoAlimentarAPI>>(`/planos-alimentares/${id}`, data);
  return response.data;
}

export async function deletarPlano(id: string) {
  const response = await api.delete<ApiResponse<void>>(`/planos-alimentares/${id}`);
  return response.data;
}

// ==========================================
// Alimentos
// ==========================================

export async function buscarAlimentos(q?: string, page = 1, limit = 20) {
  const response = await api.get<ApiResponse<AlimentosListResponse>>("/alimentos", {
    params: { q, page, limit },
  });
  // A API retorna { success, data: [...], total, page, totalPages } em nível plano
  // Vamos normalizar
  const raw = response.data as any;
  return {
    data: raw.data as AlimentoAPI[],
    total: raw.total as number,
    page: raw.page as number,
    totalPages: raw.totalPages as number,
  };
}

export async function buscarAlimentoPorId(id: string) {
  const response = await api.get<ApiResponse<AlimentoAPI>>(`/alimentos/${id}`);
  return response.data;
}
