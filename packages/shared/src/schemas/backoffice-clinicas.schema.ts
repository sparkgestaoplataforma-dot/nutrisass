import { z } from "zod";
import { StatusAssinatura } from "../constants/enums.js";

/** O Postgres recusa o byte nulo em texto: sem esta checagem, a consulta responderia 500. */
const semByteNulo = (texto: string) => !texto.includes("\0");

/** Query de `GET /api/backoffice/clinicas` (SAASN-245). Parâmetro desconhecido é recusado. */
export const listarClinicasBackofficeQuerySchema = z
  .object({
    /** Nome da clínica, CNPJ (inteiro ou o começo, com ou sem máscara) ou e-mail do proprietário. */
    busca: z
      .string()
      .trim()
      .max(100, "Busca muito longa")
      .refine(semByteNulo, "Busca inválida")
      .optional()
      .transform((busca) => busca || undefined),
    planoCodigo: z
      .string()
      .trim()
      .min(1, "Informe o código do plano")
      .max(50, "Código de plano inválido")
      .refine(semByteNulo, "Código de plano inválido")
      .optional(),
    status: z.nativeEnum(StatusAssinatura).optional(),
    /** `false` = clínica suspensa. */
    ativa: z
      .enum(["true", "false"], { errorMap: () => ({ message: "ativa deve ser 'true' ou 'false'" }) })
      .optional()
      .transform((ativa) => (ativa === undefined ? undefined : ativa === "true")),
    // O teto evita um `skip` que não cabe no banco (erro 500 em vez de 422).
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .strict();

export type ListarClinicasBackofficeQuery = z.infer<typeof listarClinicasBackofficeQuerySchema>;

/** `:clinicaId` das rotas do backoffice: o operador não tem clínica na sessão. */
export const clinicaBackofficeParamsSchema = z.object({
  clinicaId: z.string().uuid("ID da clínica inválido"),
});

export type ClinicaBackofficeParams = z.infer<typeof clinicaBackofficeParamsSchema>;
