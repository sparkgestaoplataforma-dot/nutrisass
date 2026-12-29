import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  COTAS_GRATUITAS,
  type CotasClinica,
  type EfeitoAdicional,
  type LimitesClinica,
  type RecursosClinica,
  type StatusAssinatura,
} from "@nutricao/shared";

/**
 * Motor de limites da clínica (SAASN-207, regra 05 §1): resolve o `LimitesClinica`
 * efetivo a partir do plano, dos adicionais contratados e das cortesias vigentes.
 *
 * Função pura, sem Prisma nem Redis: quem chama (`entitlements.service.ts`) lê o banco
 * e valida os JSONs chave por chave com os schemas da F1.1. Chave inválida ou ausente
 * chega aqui ausente e cai no Gratuito só naquela chave.
 * É o único lugar que decide qual plano vale; o resto do código consulta só as chaves.
 */

/** Plano com as chaves válidas dos JSONs; chave ausente = inválida ou faltando no banco. */
export interface PlanoParaLimites {
  codigo: string;
  cotas: Partial<CotasClinica>;
  recursos: Partial<RecursosClinica>;
}

/** Adicional contratado; `efeito` `null` = `efeitoJson` inválido no banco (ignorado). */
export interface AdicionalContratado {
  efeito: EfeitoAdicional | null;
  quantidade: number;
  multiplicavel: boolean;
}

/** Cortesia do operador: só as chaves que mudam; `null` = sem JSON. */
export interface CortesiaParaLimites {
  /** Desempate determinístico entre cortesias criadas no mesmo instante. */
  id: string;
  cotas: Partial<CotasClinica> | null;
  recursos: Partial<RecursosClinica> | null;
  /** `null` = indeterminada (vale até o operador remover). */
  validoAte: Date | null;
  criadoEm: Date;
}

export interface EntradaCalculoLimites {
  /** Plano da assinatura; `null` quando a clínica não tem assinatura. */
  plano: PlanoParaLimites | null;
  /** Plano GRATUITO do catálogo; `null` se não puder ser lido. */
  planoGratuito: PlanoParaLimites | null;
  status: StatusAssinatura;
  toleranciaAte: Date | null;
  adicionais: AdicionalContratado[];
  cortesias: CortesiaParaLimites[];
  agora: Date;
}

/** Validade máxima do cache dos limites no Redis. */
export const VALIDADE_MAXIMA_CACHE_SEGUNDOS = 300;

/** Código do plano Gratuito no catálogo: base de toda clínica e piso dos limites. */
export const CODIGO_PLANO_GRATUITO = "GRATUITO";

/** Primeiro valor presente (inclusive `null`, que é ilimitado), na ordem das fontes. */
function valorPorChave<K extends string, V>(chave: K, fontes: (Partial<Record<K, V>> | undefined)[], padrao: V): V {
  for (const fonte of fontes) {
    if (fonte && Object.prototype.hasOwnProperty.call(fonte, chave)) return fonte[chave] as V;
  }
  return padrao;
}

/** `null` = ilimitado, o maior de todos. */
function maiorCota(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.max(a, b);
}

function cortesiaVigente(cortesia: CortesiaParaLimites, agora: Date): boolean {
  return cortesia.validoAte === null || cortesia.validoAte.getTime() > agora.getTime();
}

/**
 * 1. Base: `GRATUITO` → plano GRATUITO do catálogo, mesmo que o `planoId` aponte para
 *    outro plano (o status manda; a coerência entre os dois é do service que troca de
 *    plano, F3.4). `ATIVA`, `EM_TOLERANCIA` e `CANCELAMENTO_AGENDADO` → plano contratado.
 *    Falha fechada por chave: chave inválida ou ausente no plano → valor do plano GRATUITO
 *    do catálogo → `COTAS_GRATUITAS` / `false`.
 * 2. Cortesia: em cada chave, vale o maior entre o PLANO e a cortesia vigente mais recente
 *    (`criadoEm`, desempate pelo `id`). `null` é o maior e recurso ligado vence: a cortesia
 *    nunca reduz o plano, nem depois de a clínica contratar um maior (SAASN-248).
 * 3. Adicionais somam por cima, em qualquer plano e mesmo com cortesia na mesma chave: o
 *    que a clínica paga nunca é tirado por uma cortesia. Pacote soma
 *    `incremento × quantidade`; ilimitado (`null`) vence qualquer soma; recurso liberado liga.
 */
export function calcularEntitlements(entrada: EntradaCalculoLimites): LimitesClinica {
  const { status, planoGratuito, agora } = entrada;
  const base = status === "GRATUITO" ? planoGratuito : entrada.plano;

  const cotas = Object.fromEntries(
    Object.values(CHAVES_COTA).map((c) => [c, valorPorChave(c, [base?.cotas, planoGratuito?.cotas], COTAS_GRATUITAS[c])]),
  ) as CotasClinica;
  const recursos = Object.fromEntries(
    Object.values(CHAVES_RECURSO).map((r) => [r, valorPorChave(r, [base?.recursos, planoGratuito?.recursos], false)]),
  ) as RecursosClinica;

  const vigentes = entrada.cortesias
    .filter((c) => cortesiaVigente(c, agora))
    .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime() || a.id.localeCompare(b.id));
  const cotasCortesia: Partial<CotasClinica> = {};
  const recursosCortesia: Partial<RecursosClinica> = {};
  for (const cortesia of vigentes) {
    Object.assign(cotasCortesia, semIndefinidos(cortesia.cotas));
    Object.assign(recursosCortesia, semIndefinidos(cortesia.recursos));
  }
  for (const chave of Object.values(CHAVES_COTA)) {
    const daCortesia = cotasCortesia[chave];
    if (daCortesia !== undefined) cotas[chave] = maiorCota(cotas[chave], daCortesia);
  }
  for (const chave of Object.values(CHAVES_RECURSO)) {
    recursos[chave] = recursos[chave] || recursosCortesia[chave] === true;
  }

  for (const { efeito, quantidade, multiplicavel } of entrada.adicionais) {
    if (!efeito || quantidade < 1) continue;
    if (efeito.tipo === "LIBERA_RECURSO") {
      recursos[efeito.recurso] = true;
    } else if (efeito.tipo === "COTA_ILIMITADA") {
      cotas[efeito.cota] = null;
    } else {
      const atual = cotas[efeito.cota];
      // Adicional não multiplicável conta uma vez, mesmo gravado com quantidade maior.
      if (atual !== null) cotas[efeito.cota] = atual + efeito.incremento * (multiplicavel ? quantidade : 1);
    }
  }

  return {
    status,
    planoCodigo: base?.codigo ?? planoGratuito?.codigo ?? CODIGO_PLANO_GRATUITO,
    cotas,
    recursos,
    toleranciaAte: status === "EM_TOLERANCIA" ? (entrada.toleranciaAte?.toISOString() ?? null) : null,
  };
}

/** Só as chaves presentes: `undefined` não apaga o valor do plano. */
function semIndefinidos<T extends object>(parcial: T | null): Partial<T> {
  if (!parcial) return {};
  return Object.fromEntries(Object.entries(parcial).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/**
 * Validade do cache: `VALIDADE_MAXIMA_CACHE_SEGUNDOS`, encurtada até o vencimento da
 * cortesia vigente mais próxima (para ela não continuar valendo depois de vencer).
 * Nunca menos de 1 segundo.
 */
export function segundosDeValidadeDoCache(cortesias: CortesiaParaLimites[], agora: Date): number {
  const restantes = cortesias
    .filter((c) => c.validoAte !== null && cortesiaVigente(c, agora))
    .map((c) => Math.floor(((c.validoAte as Date).getTime() - agora.getTime()) / 1000));
  return Math.max(1, Math.min(VALIDADE_MAXIMA_CACHE_SEGUNDOS, ...restantes));
}
