import { z } from 'zod';
import type { StatusAssinatura } from './enums.js';

/**
 * Limites da clínica (SAASN-205): o que o plano, os adicionais e as cortesias
 * liberam. Plano mestre, seções 1.2 e 1.3.
 *
 * Cotas são números inteiros >= 0; `null` significa ilimitado. Recursos são booleanos.
 * O banco guarda esses valores em JSON (`Plano.cotasJson`, `Plano.recursosJson`,
 * `Adicional.efeitoJson` e `CortesiaClinica`), sempre validados pelos schemas
 * abaixo antes do uso.
 */
export const CHAVES_COTA = {
  /** Vínculos ATIVOS de PROPRIETARIO + ADMIN + NUTRICIONISTA. */
  MAX_PROFISSIONAIS_CLINICOS: 'max_profissionais_clinicos',
  /** Vínculos ATIVOS de SECRETARIA. */
  MAX_SECRETARIAS: 'max_secretarias',
  /** Planos alimentares marcados como template. */
  MAX_TEMPLATES_PLANO: 'max_templates_plano',
  /** Questionários ativos da clínica, inclusive o padrão criado no onboarding (SAASN-208). */
  MAX_QUESTIONARIOS: 'max_questionarios',
  /** Alimentos próprios da clínica (a TACO é sempre livre). */
  MAX_ALIMENTOS_CUSTOM: 'max_alimentos_custom',
} as const;

export type ChaveCota = (typeof CHAVES_COTA)[keyof typeof CHAVES_COTA];

/** Recursos liberados por plano. Módulos futuros entram com o próprio épico. */
export const CHAVES_RECURSO = {
  /** Relatórios gerenciais completos e impressão (o Gratuito vê só os últimos 30 dias). */
  RELATORIOS_COMPLETOS: 'relatorios_completos',
} as const;

export type ChaveRecurso = (typeof CHAVES_RECURSO)[keyof typeof CHAVES_RECURSO];

/** Nome de cada cota na interface (aba "Meu Plano", modal de upgrade e backoffice). */
export const ROTULOS_COTA: Readonly<Record<ChaveCota, string>> = Object.freeze({
  max_profissionais_clinicos: 'Profissionais clínicos',
  max_secretarias: 'Secretárias',
  max_templates_plano: 'Modelos de plano alimentar',
  max_questionarios: 'Questionários',
  max_alimentos_custom: 'Alimentos próprios',
});

/** Nome de cada recurso na interface. */
export const ROTULOS_RECURSO: Readonly<Record<ChaveRecurso, string>> = Object.freeze({
  relatorios_completos: 'Relatórios completos',
});

export type CotasClinica = Record<ChaveCota, number | null>;
export type RecursosClinica = Record<ChaveRecurso, boolean>;

/**
 * Cotas do Gratuito no catálogo, depois de todas as migrations. Servem de piso de
 * segurança quando o plano Gratuito não pode ser lido do banco; a fonte da verdade
 * continua sendo `Plano.cotasJson` do GRATUITO (que o operador pode editar depois). O
 * teste do catálogo garante que as migrations chegam a estes mesmos valores.
 * `max_questionarios` = 2: o padrão do onboarding + 1 próprio (SAASN-208).
 */
export const COTAS_GRATUITAS: Readonly<CotasClinica> = Object.freeze({
  max_profissionais_clinicos: 1,
  max_secretarias: 1,
  max_templates_plano: 2,
  max_questionarios: 2,
  max_alimentos_custom: 10,
});

/** Limites efetivos de uma clínica: plano + adicionais + cortesias vigentes. */
export interface LimitesClinica {
  status: StatusAssinatura;
  planoCodigo: string;
  cotas: CotasClinica;
  recursos: RecursosClinica;
  /** ISO 8601; preenchido apenas quando a assinatura está `EM_TOLERANCIA`. */
  toleranciaAte: string | null;
}

const VALORES_COTA = Object.values(CHAVES_COTA) as [ChaveCota, ...ChaveCota[]];
const VALORES_RECURSO = Object.values(CHAVES_RECURSO) as [ChaveRecurso, ...ChaveRecurso[]];

const valorCotaSchema = z.number().int().nonnegative().nullable();

/** `Plano.cotasJson`: todas as cotas, sem chave desconhecida. */
export const cotasJsonSchema = z
  .object(Object.fromEntries(VALORES_COTA.map((c) => [c, valorCotaSchema])) as Record<ChaveCota, typeof valorCotaSchema>)
  .strict();

/**
 * `Plano.recursosJson`: sem chave desconhecida; recurso ausente vale `false` (desligado).
 * Assim, registrar uma chave nova em `CHAVES_RECURSO` não invalida os planos já gravados:
 * eles continuam sem o recurso até uma migration ligá-lo onde for incluído.
 * As cotas não têm esse padrão (não existe valor seguro): toda chave é obrigatória.
 */
export const recursosJsonSchema = z
  .object(
    Object.fromEntries(VALORES_RECURSO.map((r) => [r, z.boolean().default(false)])) as Record<
      ChaveRecurso,
      z.ZodDefault<z.ZodBoolean>
    >,
  )
  .strict();

/** `CortesiaClinica`: só as cotas e os recursos que mudam em relação ao plano. */
export const cotasCortesiaJsonSchema = cotasJsonSchema.partial();
export const recursosCortesiaJsonSchema = z
  .object(Object.fromEntries(VALORES_RECURSO.map((r) => [r, z.boolean().optional()])) as Record<
    ChaveRecurso,
    z.ZodOptional<z.ZodBoolean>
  >)
  .strict();

/** Tipos de efeito de um adicional (plano mestre, seção 1.3). */
export const TipoEfeitoAdicional = {
  /** Soma `incremento` à cota (pacotes de assentos, multiplicáveis). */
  PACOTE_COTA: 'PACOTE_COTA',
  /** Torna a cota ilimitada. */
  COTA_ILIMITADA: 'COTA_ILIMITADA',
  /** Libera um recurso. */
  LIBERA_RECURSO: 'LIBERA_RECURSO',
} as const;

export type TipoEfeitoAdicional = (typeof TipoEfeitoAdicional)[keyof typeof TipoEfeitoAdicional];

/** `Adicional.efeitoJson`. */
export const efeitoAdicionalSchema = z.discriminatedUnion('tipo', [
  z
    .object({
      tipo: z.literal(TipoEfeitoAdicional.PACOTE_COTA),
      cota: z.enum(VALORES_COTA),
      incremento: z.number().int().positive(),
    })
    .strict(),
  z.object({ tipo: z.literal(TipoEfeitoAdicional.COTA_ILIMITADA), cota: z.enum(VALORES_COTA) }).strict(),
  z.object({ tipo: z.literal(TipoEfeitoAdicional.LIBERA_RECURSO), recurso: z.enum(VALORES_RECURSO) }).strict(),
]);

export type EfeitoAdicional = z.infer<typeof efeitoAdicionalSchema>;
