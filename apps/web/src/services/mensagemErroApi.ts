import { isAxiosError } from 'axios';
import type { ApiResponse } from '@nutricao/shared';

/** Mensagem de erro devolvida pela API (`{ success: false, message }`), ou o texto padrão. */
export function mensagemErroApi(error: unknown, padrao: string): string {
  if (isAxiosError<ApiResponse>(error)) return error.response?.data?.message ?? padrao;
  return padrao;
}
