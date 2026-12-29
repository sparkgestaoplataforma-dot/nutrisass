import { z } from "zod";
import { StatusVinculo } from "../constants/enums.js";
import { clinicaBackofficeParamsSchema } from "./backoffice-clinicas.schema.js";
import type { MembroEquipeBackoffice } from "../types/index.js";

/**
 * Ações do operador sobre uma clínica (SAASN-251, F3.3b): suspender, gerir vínculos e
 * transferir a propriedade. Toda ação exige o motivo, que vai para a auditoria.
 */

/**
 * O Postgres recusa o byte nulo e o surrogate Unicode solto (metade de um emoji): sem a checagem,
 * gravar a auditoria responderia 500. Com a flag `u`, o par completo não casa com `\p{Surrogate}`.
 */
const textoGravavel = (texto: string) => !/\0|\p{Surrogate}/u.test(texto);

const motivoSchema = z
  .string({ required_error: "Informe o motivo" })
  .trim()
  .min(5, "O motivo deve ter no mínimo 5 caracteres")
  .max(500, "O motivo deve ter no máximo 500 caracteres")
  .refine(textoGravavel, "Motivo inválido");

/** Corpo de `PATCH /clinicas/:clinicaId/situacao`: `ativa: false` suspende. */
export const alterarSituacaoClinicaSchema = z.object({ ativa: z.boolean(), motivo: motivoSchema }).strict();

export type AlterarSituacaoClinicaInput = z.infer<typeof alterarSituacaoClinicaSchema>;

/** Corpo de `PATCH /clinicas/:clinicaId/usuarios/:usuarioId/situacao`. */
export const alterarSituacaoVinculoSchema = z
  .object({ status: z.nativeEnum(StatusVinculo), motivo: motivoSchema })
  .strict();

export type AlterarSituacaoVinculoInput = z.infer<typeof alterarSituacaoVinculoSchema>;

/** Corpo de `POST /clinicas/:clinicaId/transferir-propriedade`. */
export const transferirPropriedadeBackofficeSchema = z
  .object({ destinoUsuarioId: z.string().uuid("Usuário inválido"), motivo: motivoSchema })
  .strict();

export type TransferirPropriedadeBackofficeInput = z.infer<typeof transferirPropriedadeBackofficeSchema>;

export const vinculoBackofficeParamsSchema = clinicaBackofficeParamsSchema.extend({
  usuarioId: z.string().uuid("ID do usuário inválido"),
});

export interface SituacaoClinicaBackoffice {
  clinicaId: string;
  ativa: boolean;
}

export type SituacaoVinculoBackoffice = Pick<
  MembroEquipeBackoffice,
  "usuarioId" | "perfil" | "status" | "motivoInativacao" | "inativadoEm"
>;

export interface TransferenciaPropriedadeBackoffice {
  proprietarioId: string;
  /** O antigo dono, que passou a ADMIN. */
  proprietarioAnteriorId: string;
}
