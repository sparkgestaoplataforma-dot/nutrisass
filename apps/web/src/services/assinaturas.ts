import { api } from "./api";
import type { ApiResponse, CatalogoAssinaturas, MeusLimites, MinhaAssinatura } from "@nutricao/shared";

/** Limites e uso atual da clínica da sessão (SAASN-209). A clínica sai do token, nunca daqui. */
export async function buscarMeusLimites(): Promise<MeusLimites> {
  const { data: res } = await api.get<ApiResponse<MeusLimites>>("/assinaturas/meus-limites");

  return res.data!;
}

/** Vitrine de planos e adicionais, com o preço de tabela (SAASN-236). */
export async function buscarCatalogo(): Promise<CatalogoAssinaturas> {
  const { data: res } = await api.get<ApiResponse<CatalogoAssinaturas>>("/assinaturas/catalogo");

  return res.data!;
}

/** Assinatura da clínica da sessão, com os preços contratados. Só o PROPRIETARIO (os demais recebem 403). */
export async function buscarMinhaAssinatura(): Promise<MinhaAssinatura> {
  const { data: res } = await api.get<ApiResponse<MinhaAssinatura>>("/assinaturas/minha-assinatura");

  return res.data!;
}
