/** Ações gravadas em `BackofficeAuditLog.acao`. Cada tela nova do painel acrescenta as suas. */
export const ACOES_BACKOFFICE = {
  LOGIN: "LOGIN",
} as const;

export type AcaoBackoffice = (typeof ACOES_BACKOFFICE)[keyof typeof ACOES_BACKOFFICE];
