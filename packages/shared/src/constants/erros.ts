/**
 * Códigos de erro estáveis devolvidos pela API em `ApiResponse.codigo`, para que o
 * cliente reaja a situações específicas sem depender do texto da mensagem.
 */
export const CODIGOS_ERRO = {
  /** A sessão está autenticada, mas nenhuma clínica foi selecionada (403). */
  CLINICA_NAO_SELECIONADA: "CLINICA_NAO_SELECIONADA",
  /**
   * A sessão continua válida, mas o vínculo com a clínica ativa foi inativado (ou a
   * clínica desativada) (403). O cliente volta para a seleção de clínica sem logout.
   */
  VINCULO_INATIVO: "VINCULO_INATIVO",
  /** Cadastro de paciente novo com CPF de uma identidade já existente (409): use a vinculação. */
  PACIENTE_CPF_CADASTRADO: "PACIENTE_CPF_CADASTRADO",
  /** Correção de dado global de um paciente vinculado a outras clínicas (409). */
  IDENTIDADE_COMPARTILHADA: "IDENTIDADE_COMPARTILHADA",
  /** Recurso fora do plano da clínica (402, `featureGuard`): o cliente abre o modal de upgrade. */
  FEATURE_LOCKED: "FEATURE_LOCKED",
  /** Criação acima da cota do plano da clínica (402, `assertQuota`): o cliente abre o modal de upgrade. */
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
} as const;

export type CodigoErro = (typeof CODIGOS_ERRO)[keyof typeof CODIGOS_ERRO];
