import axios from 'axios';
import type {
  ApiResponse,
  AuthTokens,
  AuthUser,
  ClinicasDisponiveis,
  LoginInput,
} from '@nutricao/shared';
import { api, apiBaseUrl } from './api';

/** Autentica a identidade (e-mail + senha). A sessão começa sem clínica ativa. */
export async function login(input: LoginInput): Promise<AuthTokens> {
  const { data } = await api.post<ApiResponse<AuthTokens>>('/auth/login', input);
  return data.data!;
}

export async function logout(): Promise<void> {
  await api.post('/auth/logout');
}

/** Clínicas em que o usuário possui vínculo válido (opções da tela de seleção). */
export async function listarClinicasDisponiveis(): Promise<ClinicasDisponiveis> {
  const { data } = await api.get<ApiResponse<ClinicasDisponiveis>>('/auth/clinicas');
  return data.data!;
}

/** Define a clínica ativa da sessão; o vínculo é validado pela API. */
export async function selecionarClinica(clinicaId: string): Promise<AuthTokens> {
  const { data } = await api.post<ApiResponse<AuthTokens>>('/auth/selecionar-clinica', { clinicaId });
  return data.data!;
}

/** Encerra o contexto da clínica atual mantendo a autenticação. */
export async function sairDaClinica(): Promise<AuthTokens> {
  const { data } = await api.post<ApiResponse<AuthTokens>>('/auth/sair-clinica');
  return data.data!;
}

/**
 * Contexto da clínica (`GET /auth/me`) para um access token ESPECÍFICO, sem usar o
 * token salvo nem os interceptors (sem refresh automático): usado para validar os
 * tokens de uma nova clínica antes de gravá-los.
 */
export async function buscarContextoComToken(accessToken: string): Promise<AuthUser> {
  const { data } = await axios.get<ApiResponse<AuthUser>>(`${apiBaseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return data.data!;
}
