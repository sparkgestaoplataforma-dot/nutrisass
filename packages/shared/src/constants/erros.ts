/**
 * Códigos de erro estáveis devolvidos pela API em `ApiResponse.codigo`, para que o
 * cliente reaja a situações específicas sem depender do texto da mensagem.
 */
export const CODIGOS_ERRO = {
  /** A sessão está autenticada, mas nenhuma clínica foi selecionada (403). */
  CLINICA_NAO_SELECIONADA: "CLINICA_NAO_SELECIONADA",
} as const;

export type CodigoErro = (typeof CODIGOS_ERRO)[keyof typeof CODIGOS_ERRO];
