export const Perfil = {
  ADMIN: 'ADMIN',
  NUTRICIONISTA: 'NUTRICIONISTA',
  SECRETARIA: 'SECRETARIA',
} as const;

export type Perfil = (typeof Perfil)[keyof typeof Perfil];

/** Situação do vínculo entre uma identidade global e uma clínica. */
export const StatusVinculo = {
  ATIVO: 'ATIVO',
  INATIVO: 'INATIVO',
} as const;

export type StatusVinculo = (typeof StatusVinculo)[keyof typeof StatusVinculo];

export const TipoClinica = {
  AUTONOMO: 'AUTONOMO',
  CLINICA: 'CLINICA',
} as const;

export type TipoClinica = (typeof TipoClinica)[keyof typeof TipoClinica];

export const Sexo = {
  MASCULINO: 'MASCULINO',
  FEMININO: 'FEMININO',
} as const;

export type Sexo = (typeof Sexo)[keyof typeof Sexo];

export const TipoAgendamento = {
  CONSULTA: 'CONSULTA',
  RETORNO: 'RETORNO',
} as const;

export type TipoAgendamento = (typeof TipoAgendamento)[keyof typeof TipoAgendamento];

export const StatusAgendamento = {
  AGENDADO: 'AGENDADO',
  CONFIRMOU: 'CONFIRMOU',
  PRESENTE: 'PRESENTE',
  ENCAIXE: 'ENCAIXE',
  CANCELADO: 'CANCELADO',
  NAO_COMPARECEU: 'NAO_COMPARECEU',
  REALIZADO: 'REALIZADO',
  DESISTIU: 'DESISTIU',
  REMARCOU: 'REMARCOU',
} as const;

export type StatusAgendamento = (typeof StatusAgendamento)[keyof typeof StatusAgendamento];

/** Finalidade de um `Termo` global (documento versionado). */
export const TipoTermo = {
  COMPARTILHAMENTO_DE_DADOS_PACIENTE: 'COMPARTILHAMENTO_DE_DADOS_PACIENTE',
} as const;

export type TipoTermo = (typeof TipoTermo)[keyof typeof TipoTermo];

/** Situação de uma `AssinaturaTermo` (solicitação + decisão do signatário). */
export const StatusAssinaturaTermo = {
  PENDENTE: 'PENDENTE',
  ACEITO: 'ACEITO',
  RECUSADO: 'RECUSADO',
  REVOGADO: 'REVOGADO',
  EXPIRADO: 'EXPIRADO',
} as const;

export type StatusAssinaturaTermo = (typeof StatusAssinaturaTermo)[keyof typeof StatusAssinaturaTermo];
