import type {
  AlterarCortesiaInput,
  AlterarSituacaoClinicaInput,
  AlterarSituacaoVinculoInput,
  ApiResponse,
  AssinaturaBackoffice,
  CatalogoBackoffice,
  ClinicaBackoffice,
  ClinicaDetalheBackoffice,
  ConcederCortesiaInput,
  CortesiaBackoffice,
  EncerrarCortesiaInput,
  ListarClinicasBackofficeQuery,
  LoginInput,
  OperadorAutenticado,
  PaginatedResponse,
  SessaoOperador,
  SituacaoClinicaBackoffice,
  SituacaoVinculoBackoffice,
  TransferenciaPropriedadeBackoffice,
  TransferirPropriedadeBackofficeInput,
  TrocaDeAssinatura,
  TrocarAssinaturaInput,
} from '@nutricao/shared';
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

export async function listarClinicas(
  filtros: Partial<ListarClinicasBackofficeQuery>,
): Promise<PaginatedResponse<ClinicaBackoffice>> {
  const { data } = await backofficeApi.get<ApiResponse<PaginatedResponse<ClinicaBackoffice>>>('/clinicas', {
    params: filtros,
  });
  return data.data!;
}

export async function detalharClinica(clinicaId: string): Promise<ClinicaDetalheBackoffice> {
  const { data } = await backofficeApi.get<ApiResponse<ClinicaDetalheBackoffice>>(`/clinicas/${clinicaId}`);
  return data.data!;
}

/** `ativa: false` suspende a clínica inteira; `true` reativa. */
export async function alterarSituacaoClinica(
  clinicaId: string,
  input: AlterarSituacaoClinicaInput,
): Promise<SituacaoClinicaBackoffice> {
  const { data } = await backofficeApi.patch<ApiResponse<SituacaoClinicaBackoffice>>(
    `/clinicas/${clinicaId}/situacao`,
    input,
  );
  return data.data!;
}

/** Inativa ou reativa a pessoa só nesta clínica. Reativar sem vaga no plano responde 402. */
export async function alterarSituacaoVinculo(
  clinicaId: string,
  usuarioId: string,
  input: AlterarSituacaoVinculoInput,
): Promise<SituacaoVinculoBackoffice> {
  const { data } = await backofficeApi.patch<ApiResponse<SituacaoVinculoBackoffice>>(
    `/clinicas/${clinicaId}/usuarios/${usuarioId}/situacao`,
    input,
  );
  return data.data!;
}

export async function transferirPropriedade(
  clinicaId: string,
  input: TransferirPropriedadeBackofficeInput,
): Promise<TransferenciaPropriedadeBackoffice> {
  const { data } = await backofficeApi.post<ApiResponse<TransferenciaPropriedadeBackoffice>>(
    `/clinicas/${clinicaId}/transferir-propriedade`,
    input,
  );
  return data.data!;
}

/** Planos e adicionais, inclusive os fora de venda. */
export async function buscarCatalogo(): Promise<CatalogoBackoffice> {
  const { data } = await backofficeApi.get<ApiResponse<CatalogoBackoffice>>('/catalogo');
  return data.data!;
}

export async function buscarAssinatura(clinicaId: string): Promise<AssinaturaBackoffice> {
  const { data } = await backofficeApi.get<ApiResponse<AssinaturaBackoffice>>(`/clinicas/${clinicaId}/assinatura`);
  return data.data!;
}

/** Leva a assinatura ao estado pedido. Responde 409 se ela mudou desde a leitura. */
export async function trocarAssinatura(clinicaId: string, input: TrocarAssinaturaInput): Promise<TrocaDeAssinatura> {
  const { data } = await backofficeApi.put<ApiResponse<TrocaDeAssinatura>>(`/clinicas/${clinicaId}/assinatura`, input);
  return data.data!;
}

/** Vigentes e encerradas, da mais nova para a mais antiga. */
export async function listarCortesias(clinicaId: string): Promise<CortesiaBackoffice[]> {
  const { data } = await backofficeApi.get<ApiResponse<CortesiaBackoffice[]>>(`/clinicas/${clinicaId}/cortesias`);
  return data.data!;
}

export async function concederCortesia(clinicaId: string, input: ConcederCortesiaInput): Promise<CortesiaBackoffice> {
  const { data } = await backofficeApi.post<ApiResponse<CortesiaBackoffice>>(`/clinicas/${clinicaId}/cortesias`, input);
  return data.data!;
}

/** Muda o prazo de uma cortesia vigente; `validoAte: null` tira o prazo. */
export async function alterarCortesia(
  clinicaId: string,
  cortesiaId: string,
  input: AlterarCortesiaInput,
): Promise<CortesiaBackoffice> {
  const { data } = await backofficeApi.patch<ApiResponse<CortesiaBackoffice>>(
    `/clinicas/${clinicaId}/cortesias/${cortesiaId}`,
    input,
  );
  return data.data!;
}

export async function encerrarCortesia(
  clinicaId: string,
  cortesiaId: string,
  input: EncerrarCortesiaInput,
): Promise<CortesiaBackoffice> {
  const { data } = await backofficeApi.post<ApiResponse<CortesiaBackoffice>>(
    `/clinicas/${clinicaId}/cortesias/${cortesiaId}/encerrar`,
    input,
  );
  return data.data!;
}
