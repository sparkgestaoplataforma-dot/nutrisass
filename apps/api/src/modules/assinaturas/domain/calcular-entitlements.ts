import {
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
 * e valida os JSONs com os schemas da F1.1. Um JSON inválido chega aqui como `null`.
 * É o único lugar que decide qual plano vale; o resto do código consulta só as chaves.
 */

/** Plano com os JSONs já validados; `null` = JSON inválido no banco. */
export interface PlanoParaLimites {
  codigo: string;
  cotas: CotasClinica | null;
  recursos: RecursosClinica | null;
}

/** Adicional contratado; `efeito` `null` = `efeitoJson` inválido no banco (ignorado). */
export interface AdicionalContratado {
  efeito: EfeitoAdicional | null;
  quantidade: number;
  multiplicavel: boolean;
}

/** Cortesia do operador: só as chaves que mudam; `null` = sem chave ou JSON inválido. */
export interface CortesiaParaLimites {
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

const CODIGO_PLANO_GRATUITO = "GRATUITO";

const RECURSOS_DESLIGADOS = Object.freeze(
  Object.fromEntries(Object.values(CHAVES_RECURSO).map((r) => [r, false])),
) as Readonly<RecursosClinica>;

function cortesiaVigente(cortesia: CortesiaParaLimites, agora: Date): boolean {
  return cortesia.validoAte === null || cortesia.validoAte.getTime() > agora.getTime();
}

/**
 * 1. Base: `GRATUITO` → plano GRATUITO do catálogo, mesmo que o `planoId` aponte para
 *    outro plano (o status manda; a coerência entre os dois é do service que troca de
 *    plano, F3.4). `ATIVA`, `EM_TOLERANCIA` e `CANCELAMENTO_AGENDADO` → plano contratado.
 * 2. Adicionais valem em qualquer plano: pacote soma `incremento × quantidade`; ilimitado
 *    (`null`) vence qualquer soma; recurso liberado liga.
 * 3. Cortesias vigentes substituem por chave; a mais recente vence.
 * 4. Falha fechada: JSON ilegível no plano contratado → plano GRATUITO do catálogo →
 *    `COTAS_GRATUITAS` e recursos desligados.
 */
export function calcularEntitlements(entrada: EntradaCalculoLimites): LimitesClinica {
  const { status, planoGratuito, agora } = entrada;
  const base = status === "GRATUITO" ? planoGratuito : entrada.plano;

  const cotas: CotasClinica = { ...(base?.cotas ?? planoGratuito?.cotas ?? COTAS_GRATUITAS) };
  const recursos: RecursosClinica = { ...(base?.recursos ?? planoGratuito?.recursos ?? RECURSOS_DESLIGADOS) };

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

  const vigentes = entrada.cortesias
    .filter((c) => cortesiaVigente(c, agora))
    .sort((a, b) => a.criadoEm.getTime() - b.criadoEm.getTime());
  for (const cortesia of vigentes) {
    Object.assign(cotas, semIndefinidos(cortesia.cotas));
    Object.assign(recursos, semIndefinidos(cortesia.recursos));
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
