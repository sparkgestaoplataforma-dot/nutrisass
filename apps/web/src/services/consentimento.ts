import axios from 'axios';
import type {
  ApiResponse,
  DecisaoConsentimentoResponse,
  TermoConsentimentoApresentado,
  VerificarIdentidadeConsentimentoInput,
} from '@nutricao/shared';
import { apiBaseUrl } from './api';

/**
 * Fluxo PÚBLICO do termo de compartilhamento (paciente sem login). Cliente sem o
 * interceptor de autenticação: nenhum token de sessão de clínica é enviado. O token
 * do link vai sempre no corpo da requisição, nunca na URL da API.
 */
const publicApi = axios.create({ baseURL: apiBaseUrl });

/** Valida o link (a resposta não revela clínica, paciente nem termo). */
export async function validarLinkConsentimento(token: string): Promise<{ valido: true }> {
  const { data } = await publicApi.post<ApiResponse<{ valido: true }>>('/consentimentos/validar', { token });
  return data.data!;
}

/** Confirma CPF + nascimento e, só então, recebe o termo e o comprovante da verificação. */
export async function verificarIdentidadeConsentimento(
  input: VerificarIdentidadeConsentimentoInput,
): Promise<TermoConsentimentoApresentado> {
  const { data } = await publicApi.post<ApiResponse<TermoConsentimentoApresentado>>(
    '/consentimentos/identidade',
    input,
  );
  return data.data!;
}

export async function decidirConsentimento(
  decisao: 'aceitar' | 'recusar',
  token: string,
  comprovante: string,
): Promise<DecisaoConsentimentoResponse> {
  const { data } = await publicApi.post<ApiResponse<DecisaoConsentimentoResponse>>(
    `/consentimentos/${decisao}`,
    { token, comprovante },
  );
  return data.data!;
}

export async function validarLinkRevogacao(token: string): Promise<{ clinicaSolicitante: { nome: string } }> {
  const { data } = await publicApi.post<ApiResponse<{ clinicaSolicitante: { nome: string } }>>(
    '/consentimentos/revogacao/validar',
    { token },
  );
  return data.data!;
}

export async function revogarConsentimento(input: VerificarIdentidadeConsentimentoInput): Promise<void> {
  await publicApi.post('/consentimentos/revogar', input);
}
