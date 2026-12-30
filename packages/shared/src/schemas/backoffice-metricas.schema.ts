import type { StatusAssinatura } from "../constants/enums.js";

/** Métricas da plataforma para o operador (SAASN-249, F3.5): resposta de `GET /api/backoffice/metricas`. */

/** Tipo de cada e-mail que a plataforma envia; é a chave do contador mensal. */
export const TipoEmail = {
  REDEFINICAO_SENHA: "REDEFINICAO_SENHA",
  CONSENTIMENTO: "CONSENTIMENTO",
  REVOGACAO_CONSENTIMENTO: "REVOGACAO_CONSENTIMENTO",
  PERIODO_ADAPTACAO: "PERIODO_ADAPTACAO",
} as const;

export type TipoEmail = (typeof TipoEmail)[keyof typeof TipoEmail];

/** Só números agregados: nenhum nome de clínica, usuário ou paciente (regra 05 §5). */
export interface MetricasBackoffice {
  /** Receita mensal contratada: plano + adicionais das clínicas não suspensas e pagantes. */
  mrrCentavos: number;
  /** A parte do MRR em tolerância ou com cancelamento agendado. */
  mrrEmRiscoCentavos: number;
  clinicas: { total: number; ativas: number; suspensas: number };
  /** Todos os planos do catálogo, inclusive com 0. Conta também as suspensas: a soma é o total. */
  porPlano: { codigo: string; nome: string; clinicas: number }[];
  /** Os quatro status, inclusive com 0. Conta também as suspensas: a soma é o total. */
  porStatus: { status: StatusAssinatura; clinicas: number }[];
  cortesiasVigentes: number;
  /** Os últimos 12 meses (`AAAA-MM`, em Brasília), do mais antigo ao atual; sem cadastro = 0. */
  novasClinicasPorMes: { mes: string; clinicas: number }[];
  /** Últimos 12 meses. Só há linha onde houve envio: antes do deploy do contador, nada foi contado. */
  emails: { mes: string; tipo: string; enviados: number; falhas: number }[];
}
