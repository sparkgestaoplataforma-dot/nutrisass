import { isAxiosError } from 'axios';
import type { QueryClient } from '@tanstack/react-query';
import { CODIGOS_ERRO, type ApiResponse, type AuthTokens, type AuthUser } from '@nutricao/shared';

function codigoDo403(error: unknown): string | undefined {
  if (!isAxiosError<ApiResponse>(error) || error.response?.status !== 403) return undefined;
  return error.response.data?.codigo;
}

/** A API recusou a requisição porque a sessão ainda não tem clínica selecionada. */
export function ehClinicaNaoSelecionada(error: unknown): boolean {
  return codigoDo403(error) === CODIGOS_ERRO.CLINICA_NAO_SELECIONADA;
}

/**
 * A sessão continua autenticada, mas a clínica do contexto atual deixou de estar
 * disponível: nenhuma clínica selecionada, ou o vínculo com ela foi inativado (ou a
 * clínica desativada). Em ambos os casos o cliente volta para a seleção de clínica —
 * sem logout, preservando o acesso às demais clínicas autorizadas.
 */
export function ehContextoDeClinicaIndisponivel(error: unknown): boolean {
  const codigo = codigoDo403(error);
  return codigo === CODIGOS_ERRO.CLINICA_NAO_SELECIONADA || codigo === CODIGOS_ERRO.VINCULO_INATIVO;
}

/**
 * Descarta TODO o estado do TanStack Query ao trocar de contexto de clínica:
 * cancela requisições em andamento e remove consultas e mutações em cache, para
 * que nenhum dado da clínica anterior seja exibido ou reaproveitado.
 */
export function descartarDadosDaClinica(queryClient: QueryClient): void {
  void queryClient.cancelQueries();
  queryClient.clear();
}

export type ResultadoSelecaoClinica =
  | { ok: true; tokens: AuthTokens; contexto: AuthUser }
  /**
   * `tokens` preenchido: a API JÁ trocou o contexto da sessão (os tokens anteriores
   * deixaram de valer), mas o contexto da nova clínica não pôde ser carregado — o
   * cliente deve manter a sessão autenticada SEM clínica com esses tokens.
   * `tokens` nulo: a seleção foi recusada e a sessão anterior continua válida.
   */
  | { ok: false; tokens: AuthTokens | null; erro: unknown };

interface DependenciasSelecao {
  selecionarClinica: (clinicaId: string) => Promise<AuthTokens>;
  /** Contexto (`GET /auth/me`) consultado COM o token informado, sem tocar no estado salvo. */
  buscarContexto: (accessToken: string) => Promise<AuthUser>;
}

/**
 * Seleção de clínica sem estado intermediário inconsistente:
 * 1. pede a troca à API (os tokens recebidos NÃO são gravados);
 * 2. carrega o contexto COM os novos tokens;
 * 3. confere se o contexto é da clínica escolhida;
 * só então entrega tokens + contexto para serem gravados juntos. Nunca resulta em
 * tokens de uma clínica combinados com o usuário de outra.
 */
export async function selecionarClinicaComContexto(
  clinicaId: string,
  deps: DependenciasSelecao,
): Promise<ResultadoSelecaoClinica> {
  let tokens: AuthTokens;
  try {
    tokens = await deps.selecionarClinica(clinicaId);
  } catch (erro) {
    return { ok: false, tokens: null, erro };
  }

  try {
    const contexto = await deps.buscarContexto(tokens.accessToken);
    if (contexto.clinicaId !== clinicaId) {
      return { ok: false, tokens, erro: new Error('O contexto recebido não corresponde à clínica selecionada') };
    }
    return { ok: true, tokens, contexto };
  } catch (erro) {
    return { ok: false, tokens, erro };
  }
}
