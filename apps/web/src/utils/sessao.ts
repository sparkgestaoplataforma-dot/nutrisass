import { isAxiosError } from 'axios';
import type { QueryClient } from '@tanstack/react-query';
import { CODIGOS_ERRO, type ApiResponse } from '@nutricao/shared';

/** A API recusou a requisição porque a sessão ainda não tem clínica selecionada. */
export function ehClinicaNaoSelecionada(error: unknown): boolean {
  return (
    isAxiosError<ApiResponse>(error) &&
    error.response?.status === 403 &&
    error.response.data?.codigo === CODIGOS_ERRO.CLINICA_NAO_SELECIONADA
  );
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
