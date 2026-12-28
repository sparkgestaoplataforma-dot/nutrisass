/** Só para desenvolvimento e testes: é público, está no repositório. */
export const SEGREDO_BACKOFFICE_PADRAO = "dev-backoffice-secret";

interface EnvBackoffice {
  NODE_ENV: string;
  JWT_SECRET: string;
  JWT_BACKOFFICE_SECRET: string | undefined;
}

/**
 * Impede a API de subir em produção sem um segredo próprio para o painel do operador
 * (SAASN-238). Com o segredo padrão, qualquer um assinaria um token de operador; com o mesmo
 * segredo das clínicas, a separação entre os dois tipos de token ficaria só nas claims.
 */
export function validarSegredosBackoffice(env: EnvBackoffice): void {
  if (env.NODE_ENV !== "production") return;

  const segredo = env.JWT_BACKOFFICE_SECRET?.trim() ?? "";
  if (segredo === "" || segredo === SEGREDO_BACKOFFICE_PADRAO) {
    throw new Error("JWT_BACKOFFICE_SECRET não definido: em produção, use um segredo próprio para o painel do operador.");
  }
  if (segredo === env.JWT_SECRET.trim()) {
    throw new Error("JWT_BACKOFFICE_SECRET não pode ser igual ao JWT_SECRET das clínicas.");
  }
}
