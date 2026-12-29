/** Ações gravadas em `BackofficeAuditLog.acao`. Cada tela nova do painel acrescenta as suas. */
export const ACOES_BACKOFFICE = {
  LOGIN: "LOGIN",
  TROCAR_ASSINATURA: "TROCAR_ASSINATURA",
} as const;

export type AcaoBackoffice = (typeof ACOES_BACKOFFICE)[keyof typeof ACOES_BACKOFFICE];
