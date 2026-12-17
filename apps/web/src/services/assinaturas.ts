import { api } from "./api";
import type { ApiResponse, MeusLimites } from "@nutricao/shared";

/** Limites e uso atual da clínica da sessão (SAASN-209). A clínica sai do token, nunca daqui. */
export async function buscarMeusLimites(): Promise<MeusLimites> {
  const { data: res } = await api.get<ApiResponse<MeusLimites>>("/assinaturas/meus-limites");

  return res.data!;
}
