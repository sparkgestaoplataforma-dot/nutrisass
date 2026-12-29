/** Sem estas, fora de desenvolvimento, o aviso não sai, sai com link errado ou o limite fica em cache. */
const OBRIGATORIAS_NO_AR = ["REDIS_URL", "RESEND_API_KEY", "EMAIL_REMETENTE", "APP_WEB_URL"];

/**
 * Nomes das variáveis que faltam para o job diário rodar (SAASN-256). Lê o ambiente cru, e não o
 * `env`: ali o `NODE_ENV` ausente vira `development`, o e-mail seria gravado em arquivo e contaria
 * como entregue, e alguém perderia o acesso sem aviso.
 */
export function variaveisAusentesDoJob(ambiente: NodeJS.ProcessEnv | Record<string, string | undefined>): string[] {
  const obrigatorias = ["NODE_ENV", "DATABASE_URL", ...(ambiente.NODE_ENV === "development" ? [] : OBRIGATORIAS_NO_AR)];
  return obrigatorias.filter((nome) => !ambiente[nome]?.trim());
}
