/**
 * Perfil do vínculo do usuário com a clínica (`ClinicaUsuario.perfil`).
 * - `PROPRIETARIO`: dono da clínica, exatamente um por clínica; pode tudo nela e é
 *   profissional clínico. Só nasce no onboarding, na criação de clínica e na
 *   transferência de propriedade, nunca pelas rotas de gestão de usuários.
 * - `ADMIN`: gestor operacional delegado pelo proprietário, com acesso clínico.
 * - `NUTRICIONISTA`: profissional clínico.
 * - `SECRETARIA`: recepção, sem acesso clínico.
 */
export const Perfil = {
  PROPRIETARIO: 'PROPRIETARIO',
  ADMIN: 'ADMIN',
  NUTRICIONISTA: 'NUTRICIONISTA',
  SECRETARIA: 'SECRETARIA',
} as const;

export type Perfil = (typeof Perfil)[keyof typeof Perfil];

/** Perfis com acesso clínico (prontuário) e que atendem pacientes na agenda. */
export const PERFIS_CLINICOS = [Perfil.PROPRIETARIO, Perfil.ADMIN, Perfil.NUTRICIONISTA] as const;

/**
 * Perfis que a gestão de usuários pode atribuir (criar/editar usuário). O PROPRIETARIO
 * fica de fora: só nasce no onboarding, na criação de clínica e na transferência.
 */
export const PERFIS_ATRIBUIVEIS = [Perfil.ADMIN, Perfil.NUTRICIONISTA, Perfil.SECRETARIA] as const;

/**
 * Perfis que podem receber a propriedade da clínica: profissionais de saúde da equipe.
 * A SECRETARIA fica de fora porque o proprietário tem acesso a prontuário.
 */
export const PERFIS_RECEBEM_PROPRIEDADE = [Perfil.ADMIN, Perfil.NUTRICIONISTA] as const;

/** Perfis que administram a clínica: o proprietário e o ADMIN. */
export const PERFIS_ADMINISTRADORES = [Perfil.PROPRIETARIO, Perfil.ADMIN] as const;

/**
 * Matriz da gestão de usuários (SAASN-201): perfis que cada ator concede, edita e exclui.
 * A API (`usuarios.service.ts`) e a tela de usuários leem esta mesma tabela.
 * - PROPRIETARIO gerencia ADMIN, NUTRICIONISTA e SECRETARIA.
 * - ADMIN, gestor operacional, gerencia NUTRICIONISTA e SECRETARIA: nunca concede ADMIN
 *   nem mexe em outro ADMIN.
 * - SECRETARIA gerencia só SECRETARIA (SAASN-175); excluir é só do PROPRIETARIO e do ADMIN.
 * - Ninguém gerencia o PROPRIETARIO: ele só muda pela transferência de propriedade.
 */
const PERFIS_GERIDOS: Record<Perfil, readonly Perfil[]> = {
  PROPRIETARIO: [Perfil.ADMIN, Perfil.NUTRICIONISTA, Perfil.SECRETARIA],
  ADMIN: [Perfil.NUTRICIONISTA, Perfil.SECRETARIA],
  NUTRICIONISTA: [],
  SECRETARIA: [Perfil.SECRETARIA],
};

export function perfisGeridosPor(perfil: string | null | undefined): readonly Perfil[] {
  return PERFIS_GERIDOS[perfil as Perfil] ?? [];
}

export function ehPerfilClinico(perfil: string | null | undefined): boolean {
  return (PERFIS_CLINICOS as readonly string[]).includes(perfil ?? '');
}

export function ehPerfilAdministrador(perfil: string | null | undefined): boolean {
  return (PERFIS_ADMINISTRADORES as readonly string[]).includes(perfil ?? '');
}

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

/**
 * Situação comercial da assinatura da clínica (`AssinaturaClinica.status`, SAASN-205).
 * Não confundir com `StatusAssinaturaTermo`, que é o aceite de um termo de consentimento.
 * - `GRATUITO`: plano Gratuito, sem cobrança.
 * - `ATIVA`: plano pago em dia.
 * - `EM_TOLERANCIA`: pagamento em atraso, dentro do prazo de tolerância (`toleranciaAte`).
 * - `CANCELAMENTO_AGENDADO`: segue ativa até o fim do ciclo e depois volta ao Gratuito.
 */
export const StatusAssinatura = {
  GRATUITO: 'GRATUITO',
  ATIVA: 'ATIVA',
  EM_TOLERANCIA: 'EM_TOLERANCIA',
  CANCELAMENTO_AGENDADO: 'CANCELAMENTO_AGENDADO',
} as const;

export type StatusAssinatura = (typeof StatusAssinatura)[keyof typeof StatusAssinatura];

/**
 * Por que um vínculo `ClinicaUsuario` foi inativado (`motivoInativacao`, SAASN-205).
 * `DOWNGRADE_PLANO` marca os vínculos que o sistema inativou ao reduzir as cotas, para
 * que possam ser reativados quando o plano voltar a comportá-los.
 */
export const MotivoInativacao = {
  MANUAL: 'MANUAL',
  DOWNGRADE_PLANO: 'DOWNGRADE_PLANO',
} as const;

export type MotivoInativacao = (typeof MotivoInativacao)[keyof typeof MotivoInativacao];

/** Situação de uma `Fatura` da assinatura (SAASN-205). */
export const StatusFatura = {
  ABERTA: 'ABERTA',
  PAGA: 'PAGA',
  VENCIDA: 'VENCIDA',
  CANCELADA: 'CANCELADA',
} as const;

export type StatusFatura = (typeof StatusFatura)[keyof typeof StatusFatura];
