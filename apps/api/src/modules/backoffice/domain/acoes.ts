/** Ações gravadas em `BackofficeAuditLog.acao`. Cada tela nova do painel acrescenta as suas. */
export const ACOES_BACKOFFICE = {
  LOGIN: "LOGIN",
  CONCEDER_CORTESIA: "CONCEDER_CORTESIA",
  ALTERAR_CORTESIA: "ALTERAR_CORTESIA",
  ENCERRAR_CORTESIA: "ENCERRAR_CORTESIA",
  TROCAR_ASSINATURA: "TROCAR_ASSINATURA",
} as const;

export type AcaoBackoffice = (typeof ACOES_BACKOFFICE)[keyof typeof ACOES_BACKOFFICE];
