/** Ações gravadas em `BackofficeAuditLog.acao`. Cada tela nova do painel acrescenta as suas. */
export const ACOES_BACKOFFICE = {
  LOGIN: "LOGIN",
  SUSPENDER_CLINICA: "SUSPENDER_CLINICA",
  REATIVAR_CLINICA: "REATIVAR_CLINICA",
  INATIVAR_VINCULO: "INATIVAR_VINCULO",
  REATIVAR_VINCULO: "REATIVAR_VINCULO",
  TRANSFERIR_PROPRIEDADE: "TRANSFERIR_PROPRIEDADE",
} as const;

export type AcaoBackoffice = (typeof ACOES_BACKOFFICE)[keyof typeof ACOES_BACKOFFICE];
