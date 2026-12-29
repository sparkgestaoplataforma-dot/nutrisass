import type { ApiResponse, LoginInput, OperadorAutenticado, SessaoOperador } from '@nutricao/shared';
import { backofficeApi, ROTA_LOGIN_API } from './backofficeApi';

export async function loginOperador(input: LoginInput): Promise<SessaoOperador> {
  const { data } = await backofficeApi.post<ApiResponse<SessaoOperador>>(ROTA_LOGIN_API, input);
  return data.data!;
}

/** Operador do token atual, relido do banco pela API. */
export async function buscarOperador(): Promise<OperadorAutenticado> {
  const { data } = await backofficeApi.get<ApiResponse<OperadorAutenticado>>('/auth/me');
  return data.data!;
}
