import {
  CHAVES_COTA,
  type ChaveCota,
  type CotasClinica,
  type EfeitoAdicional,
  type RecursosClinica,
  type StatusAssinatura,
} from "@nutricao/shared";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";

/**
 * Regras puras de composição da assinatura (SAASN-247, F3.4b): usadas pelo operador hoje e pela
 * contratação com gateway na Fase 4.
 */

/** Gratuito sem adicional não tem cobrança; qualquer outra combinação é uma assinatura paga. */
export function derivarStatus(planoCodigo: string, adicionais: readonly unknown[]): StatusAssinatura {
  return planoCodigo === CODIGO_PLANO_GRATUITO && adicionais.length === 0 ? "GRATUITO" : "ATIVA";
}

/** Brasília é UTC-3, sem horário de verão. */
const HORAS_ATRAS_DE_UTC = 3;

/** Meia-noite de Brasília; `mes` fora de 0–11 vira o ano, como no `Date.UTC`. */
function meiaNoiteEmBrasilia(ano: number, mes: number, dia: number): Date {
  return new Date(Date.UTC(ano, mes, dia, HORAS_ATRAS_DE_UTC));
}

/**
 * Ciclo mensal que contém `agora`: do último dia de vencimento (inclusive) até o próximo
 * (exclusive), sempre à meia-noite de Brasília. No próprio dia do vencimento, o ciclo começa
 * hoje. Com o dia entre 1 e 28, todo mês tem a data.
 */
export function calcularCiclo(agora: Date, diaVencimento: number): { inicio: Date; fim: Date } {
  if (!Number.isInteger(diaVencimento) || diaVencimento < 1 || diaVencimento > 28) {
    throw new Error(`calcularCiclo: dia de vencimento inválido (${diaVencimento}); use de 1 a 28.`);
  }
  // Deslocado, os campos UTC da data são os do relógio de Brasília.
  const brasilia = new Date(agora.getTime() - HORAS_ATRAS_DE_UTC * 60 * 60 * 1000);
  const ano = brasilia.getUTCFullYear();
  const mesDoInicio = brasilia.getUTCMonth() - (brasilia.getUTCDate() < diaVencimento ? 1 : 0);
  return {
    inicio: meiaNoiteEmBrasilia(ano, mesDoInicio, diaVencimento),
    fim: meiaNoiteEmBrasilia(ano, mesDoInicio + 1, diaVencimento),
  };
}

const COTAS_DE_ASSENTO: readonly ChaveCota[] = [CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS, CHAVES_COTA.MAX_SECRETARIAS];

function ehRedundante(
  plano: { cotas: Partial<CotasClinica>; recursos: Partial<RecursosClinica> },
  efeito: EfeitoAdicional | null,
): boolean {
  if (!efeito) return false;
  if (efeito.tipo === "LIBERA_RECURSO") return plano.recursos[efeito.recurso] === true;
  if (efeito.tipo === "PACOTE_COTA" && COTAS_DE_ASSENTO.includes(efeito.cota)) return false;
  return plano.cotas[efeito.cota] === null;
}

/**
 * Adicionais que o plano já inclui: a cota já é ilimitada ou o recurso já está ligado. Pacote de
 * assento nunca é redundante. Só o plano conta, não as cortesias: elas vencem, o plano não.
 */
export function adicionaisRedundantes<A extends { efeito: EfeitoAdicional | null }>(
  plano: { cotas: Partial<CotasClinica>; recursos: Partial<RecursosClinica> },
  adicionais: readonly A[],
): A[] {
  return adicionais.filter((adicional) => ehRedundante(plano, adicional.efeito));
}
