import { z } from "zod";
import {
  cotasCortesiaJsonSchema,
  recursosCortesiaJsonSchema,
  type CotasClinica,
  type RecursosClinica,
} from "../constants/limites.js";

/**
 * Cortesias dadas pelo operador a uma clínica (SAASN-248, F3.4c): os corpos e as respostas de
 * `/api/backoffice/clinicas/:clinicaId/cortesias`.
 */

/**
 * O Postgres recusa o byte nulo e o surrogate Unicode solto (metade de um emoji): sem a checagem,
 * a gravação responderia 500. Com a flag `u`, o par completo não casa com `\p{Surrogate}`.
 */
const textoGravavel = (texto: string) => !/\0|\p{Surrogate}/u.test(texto);

const motivoSchema = z
  .string({ required_error: "Informe o motivo" })
  .trim()
  .min(5, "O motivo deve ter no mínimo 5 caracteres")
  .max(500, "O motivo deve ter no máximo 500 caracteres")
  .refine(textoGravavel, "Motivo inválido");

/** Último segundo do dia `AAAA-MM-DD` em Brasília (UTC-3, sem horário de verão). */
export function fimDoDiaEmBrasilia(dia: string): Date {
  return new Date(`${dia}T23:59:59-03:00`);
}

/** Teto do prazo. Sem ele, 9999-12-31 vira o ano 10000 em UTC, que não volta do banco como data. */
const ULTIMO_DIA = "2099-12-31";

/** Último dia da cortesia, `AAAA-MM-DD`. Hoje vale: ainda não terminou. */
const validoAteSchema = z
  .string()
  .date("Data inválida")
  .refine((dia) => fimDoDiaEmBrasilia(dia).getTime() > Date.now(), "A data já passou")
  .refine((dia) => dia <= ULTIMO_DIA, "Use uma data até 31/12/2099, ou deixe sem prazo");

const quantasChaves = (objeto: object | undefined) =>
  Object.values(objeto ?? {}).filter((valor) => valor !== undefined).length;

/** Corpo do `POST`: só as chaves que a cortesia muda. Sem `validoAte`, é indeterminada. */
export const concederCortesiaSchema = z
  .object({
    cotas: cotasCortesiaJsonSchema.optional(),
    recursos: recursosCortesiaJsonSchema.optional(),
    motivo: motivoSchema,
    validoAte: validoAteSchema.optional(),
  })
  .strict()
  .refine(({ cotas, recursos }) => quantasChaves(cotas) + quantasChaves(recursos) > 0, {
    message: "Informe ao menos uma cota ou um recurso",
    path: ["cotas"],
  });

export type ConcederCortesiaInput = z.infer<typeof concederCortesiaSchema>;

/** Corpo do `PATCH`. `validoAte: null` torna a cortesia indeterminada. Mudar valores é criar outra. */
export const alterarCortesiaSchema = z
  .object({ validoAte: validoAteSchema.nullable().optional(), motivo: motivoSchema.optional() })
  .strict()
  .refine((dados) => quantasChaves(dados) > 0, { message: "Informe o que mudar", path: ["validoAte"] });

export type AlterarCortesiaInput = z.infer<typeof alterarCortesiaSchema>;

/** Corpo de `POST .../encerrar`. O motivo vai para a auditoria; o da concessão fica na cortesia. */
export const encerrarCortesiaSchema = z.object({ motivo: motivoSchema }).strict();

export type EncerrarCortesiaInput = z.infer<typeof encerrarCortesiaSchema>;

export const cortesiasBackofficeParamsSchema = z.object({ clinicaId: z.string().uuid("ID da clínica inválido") });
export const cortesiaBackofficeParamsSchema = cortesiasBackofficeParamsSchema.extend({
  cortesiaId: z.string().uuid("ID da cortesia inválido"),
});

export interface CortesiaBackoffice {
  id: string;
  /** Só as chaves que a cortesia muda; `null` = nenhuma. */
  cotas: Partial<CotasClinica> | null;
  recursos: Partial<RecursosClinica> | null;
  motivo: string;
  /** ISO 8601; `null` = indeterminada. */
  validoAte: string | null;
  vigente: boolean;
  criadoEm: string;
  /** Nome de quem concedeu; `null` se não foi pelo painel. */
  criadoPor: string | null;
}
