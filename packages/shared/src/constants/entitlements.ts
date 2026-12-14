import { z } from 'zod';
import type { StatusAssinatura } from './enums.js';

/**
 * Entitlements da clínica (SAASN-205): o que o plano, os add-ons e as cortesias
 * liberam. Plano mestre, seções 1.2 e 1.3.
 *
 * Cotas são números inteiros >= 0; `null` significa ilimitado. Features são booleanas.
 * O banco guarda esses valores em JSON (`Plano.quotasJson`, `Plano.featuresJson`,
 * `Addon.efeitoJson` e `ClinicaEntitlementOverride`), sempre validados pelos schemas
 * abaixo antes do uso.
 */
export const CHAVES_COTA = {
  /** Vínculos ATIVOS de PROPRIETARIO + ADMIN + NUTRICIONISTA. */
  MAX_PROFISSIONAIS_CLINICOS: 'max_profissionais_clinicos',
  /** Vínculos ATIVOS de SECRETARIA. */
  MAX_SECRETARIAS: 'max_secretarias',
  /** Planos alimentares marcados como template. */
  MAX_TEMPLATES_PLANO: 'max_templates_plano',
  /** Questionários personalizados. */
  MAX_QUESTIONARIOS: 'max_questionarios',
  /** Alimentos próprios da clínica (a TACO é sempre livre). */
  MAX_ALIMENTOS_CUSTOM: 'max_alimentos_custom',
} as const;

export type ChaveCota = (typeof CHAVES_COTA)[keyof typeof CHAVES_COTA];

/** Recursos liberados por plano. Módulos futuros entram com o próprio épico. */
export const CHAVES_FEATURE = {
  /** Relatórios gerenciais completos e impressão (o Gratuito vê só os últimos 30 dias). */
  RELATORIOS_COMPLETOS: 'relatorios_completos',
} as const;

export type ChaveFeature = (typeof CHAVES_FEATURE)[keyof typeof CHAVES_FEATURE];

export type CotasClinica = Record<ChaveCota, number | null>;
export type FeaturesClinica = Record<ChaveFeature, boolean>;

/** Cotas do plano Gratuito, também usadas quando a clínica não tem assinatura válida. */
export const COTAS_GRATUITAS: CotasClinica = {
  max_profissionais_clinicos: 1,
  max_secretarias: 1,
  max_templates_plano: 2,
  max_questionarios: 1,
  max_alimentos_custom: 10,
};

/** Entitlements efetivos de uma clínica: plano + add-ons + cortesias vigentes. */
export interface ClinicaEntitlements {
  status: StatusAssinatura;
  planoCodigo: string;
  quotas: CotasClinica;
  features: FeaturesClinica;
  /** ISO 8601; preenchido apenas quando a assinatura está `EM_TOLERANCIA`. */
  toleranciaAte: string | null;
}

const VALORES_COTA = Object.values(CHAVES_COTA) as [ChaveCota, ...ChaveCota[]];
const VALORES_FEATURE = Object.values(CHAVES_FEATURE) as [ChaveFeature, ...ChaveFeature[]];

const valorCotaSchema = z.number().int().nonnegative().nullable();

/** `Plano.quotasJson`: todas as cotas, sem chave desconhecida. */
export const quotasJsonSchema = z
  .object(Object.fromEntries(VALORES_COTA.map((c) => [c, valorCotaSchema])) as Record<ChaveCota, typeof valorCotaSchema>)
  .strict();

/** `Plano.featuresJson`: todas as features, sem chave desconhecida. */
export const featuresJsonSchema = z
  .object(Object.fromEntries(VALORES_FEATURE.map((f) => [f, z.boolean()])) as Record<ChaveFeature, z.ZodBoolean>)
  .strict();

/** Cortesia: só as cotas e features que mudam em relação ao plano. */
export const quotasOverrideJsonSchema = quotasJsonSchema.partial();
export const featuresOverrideJsonSchema = featuresJsonSchema.partial();

/** Tipos de efeito de um add-on (plano mestre, seção 1.3). */
export const TipoEfeitoAddon = {
  /** Soma `incremento` à cota (pacotes de assentos, multiplicáveis). */
  QUOTA_PACK: 'QUOTA_PACK',
  /** Torna a cota ilimitada. */
  QUOTA_UNLIMITED: 'QUOTA_UNLIMITED',
  /** Libera uma feature. */
  FEATURE_FLAG: 'FEATURE_FLAG',
} as const;

export type TipoEfeitoAddon = (typeof TipoEfeitoAddon)[keyof typeof TipoEfeitoAddon];

/** `Addon.efeitoJson`. */
export const efeitoAddonSchema = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal(TipoEfeitoAddon.QUOTA_PACK),
      cota: z.enum(VALORES_COTA),
      incremento: z.number().int().positive(),
    })
    .strict(),
  z.object({ tipo: z.literal(TipoEfeitoAddon.QUOTA_UNLIMITED), cota: z.enum(VALORES_COTA) }).strict(),
  z.object({ tipo: z.literal(TipoEfeitoAddon.FEATURE_FLAG), feature: z.enum(VALORES_FEATURE) }).strict(),
]);

export type EfeitoAddon = z.infer<typeof efeitoAddonSchema>;
