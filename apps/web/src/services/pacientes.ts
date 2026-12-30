import axios from "axios";
import { api } from "./api";
import type {
  AnonimizacaoPacienteResponse,
  ApiResponse,
  CreatePacienteInput,
  PaginatedResponse,
  PreviaAnonimizacaoPacienteResponse,
  SituacaoCompartilhamentoHistorico,
  SituacaoCpfPaciente,
  SituacaoCpfPacienteResponse,
  SolicitacaoConsentimentoResponse,
  UpdateIdentidadePacienteInput,
  UpdatePacienteInput,
  VincularPacienteInput,
} from "@nutricao/shared";
import { formatarDataBrasilia } from "@/utils/date";

const publicApi = axios.create({
  baseURL: "/api",
});

export interface PacienteListItem {
  id: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  convenio: { id: string; nome: string } | null;
}

export type Convenio = {
  id: string;
  nome: string;
};

export type AgendamentoPaciente = {
  id: string;
  dataHora: string;
  tipo: "CONSULTA" | "RETORNO" | string;
  status: string;
  encaixe?: boolean;
  observacao?: string | null;
  convenio?: { nome: string } | null;
};

export type Agendamento = AgendamentoPaciente;

/** Paciente no contexto da clínica: ficha desta clínica + CPF, sexo e nascimento globais. */
export type Paciente = {
  id: string;
  nome: string;
  email: string | null;
  telefone: string | null;
  whatsapp: string | null;
  sexo: "MASCULINO" | "FEMININO" | null;
  dataNascimento: string | null;
  identidade: string | null;
  ufIdentidade: string | null;
  orgaoExpedidor: string | null;
  cpf: string | null;
  endereco: string | null;
  bairro: string | null;
  municipio: string | null;
  uf: string | null;
  cep: string | null;
  profissao: string | null;
  escolaridade: string | null;
  nomeMae: string | null;
  convenioId: string | null;
  numeroCarteira: string | null;
  validadeCarteira: string | null;
  criadoEm: string;
  atualizadoEm: string;
  dataNascimentoFormatada?: string;
  criadoEmFormatada?: string;
  atualizadoEmFormatada?: string;
  convenio: Convenio | null;
  agendamentos: AgendamentoPaciente[];
};

export async function listarPacientes(busca?: string) {
  const { data: res } = await api.get<
    ApiResponse<PaginatedResponse<PacienteListItem>>
  >("/pacientes", { params: { busca, limit: 100 } });
  return res.data!;
}

/** Pacientes "excluídos" (vínculo encerrado) ainda não anonimizados — só ADMIN (SAASN-195). */
export async function listarPacientesInativos(busca?: string) {
  const { data: res } = await api.get<
    ApiResponse<PaginatedResponse<PacienteListItem>>
  >("/pacientes/inativos", { params: { busca, limit: 100 } });
  return res.data!;
}

export async function getPacientePorId(id: string) {
  const { data } = await api.get<ApiResponse<Paciente & { 
    dataNascimentoFormatada?: string;
    criadoEmFormatada?: string;
    atualizadoEmFormatada?: string;
  }>>(`/pacientes/${id}`);
  
  if (data.data) {
    data.data.dataNascimentoFormatada = formatarDataBrasilia(data.data.dataNascimento);
    data.data.criadoEmFormatada = formatarDataBrasilia(data.data.criadoEm);
    data.data.atualizadoEmFormatada = formatarDataBrasilia(data.data.atualizadoEm);
  }
  
  return data.data;
}

/**
 * Nome do paciente na tela PÚBLICA do questionário: vem da ficha da clínica dona do
 * questionário (só vínculo ativo). Telas autenticadas usam `getPacientePorId`.
 */
export async function buscarNomePacientePublico(pacienteId: string, questionarioId: string) {
  const { data } = await publicApi.get<ApiResponse<{ nome: string }>>(
    `/pacientes/${pacienteId}/questionarios/${questionarioId}/nome`,
  );

  return data.data?.nome ?? "";
}

/** Cadastro de paciente NOVO. CPF já existente → 409 `PACIENTE_CPF_CADASTRADO`. */
export async function criarPaciente(payload: CreatePacienteInput) {
  const { data } = await api.post<ApiResponse<Paciente>>("/pacientes", payload);
  return data.data!;
}

/** Edição da ficha do paciente NESTA clínica (CPF, sexo e nascimento não são enviados). */
export async function editarPaciente(id: string, payload: UpdatePacienteInput) {
  const { data } = await api.put<ApiResponse<Paciente>>(`/pacientes/${id}`, payload);
  return data.data!;
}

/** Situação do CPF no cadastro: nenhum dado da identidade é devolvido. */
export async function verificarCpfPaciente(cpf: string): Promise<SituacaoCpfPaciente> {
  const { data } = await api.post<ApiResponse<SituacaoCpfPacienteResponse>>("/pacientes/verificar-cpf", { cpf });
  return data.data!.situacao;
}

export interface VinculacaoPaciente {
  paciente: Paciente;
  consentimento: SolicitacaoConsentimentoResponse;
}

/** Vincula um paciente existente (pelo CPF) à clínica, com a ficha desta clínica. */
export async function vincularPacienteExistente(payload: VincularPacienteInput) {
  const { data } = await api.post<ApiResponse<VinculacaoPaciente>>("/pacientes/vincular", payload);
  return data.data!;
}

/** Correção dos dados globais (somente paciente atendido exclusivamente nesta clínica). */
export async function corrigirIdentidadePaciente(id: string, payload: UpdateIdentidadePacienteInput) {
  const { data } = await api.patch<ApiResponse<Paciente>>(`/pacientes/${id}/identidade`, payload);
  return data.data!;
}

/** Situação da autorização de compartilhamento do histórico para esta clínica. */
export async function buscarSituacaoCompartilhamento(id: string): Promise<SituacaoCompartilhamentoHistorico> {
  const { data } = await api.get<ApiResponse<{ situacao: SituacaoCompartilhamentoHistorico }>>(
    `/pacientes/${id}/compartilhamento`,
  );
  return data.data!.situacao;
}

/** Envia ao paciente (e-mail de identidade) a solicitação de autorização. */
export async function solicitarCompartilhamento(id: string) {
  const { data } = await api.post<ApiResponse<SolicitacaoConsentimentoResponse>>(
    `/pacientes/${id}/compartilhamento/solicitar`,
  );
  return data.data!;
}

export async function excluirPaciente(id: string) {
  const { data } = await api.delete(`/pacientes/${id}`);
  return data;
}

/** Quantos agendamentos futuros a anonimização apagará (diálogo de confirmação). */
export async function obterPreviaAnonimizacao(id: string): Promise<PreviaAnonimizacaoPacienteResponse> {
  const { data } = await api.get<ApiResponse<PreviaAnonimizacaoPacienteResponse>>(
    `/pacientes/${id}/anonimizacao/previa`,
  );
  return data.data!;
}

/** Pedido de eliminação do titular (LGPD — SAASN-195): irreversível. */
export async function anonimizarPaciente(id: string): Promise<AnonimizacaoPacienteResponse> {
  const { data } = await api.post<ApiResponse<AnonimizacaoPacienteResponse>>(`/pacientes/${id}/anonimizar`);
  return data.data!;
}

