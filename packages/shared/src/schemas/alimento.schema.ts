import { z } from "zod";

export const medidaCaseiraSchema = z.object({
  id: z.string().uuid().optional(),
  nome: z.string().min(1, "O nome da medida é obrigatório"),
  quantidadeEmGramas: z.number().min(0, "A quantidade deve ser maior ou igual a 0"),
});

export const alimentoSchema = z.object({
  nome: z.string().min(1, "O nome do alimento é obrigatório"),
  codigo: z.string().optional().nullable(),
  grupo: z.string().optional().nullable(),
  calorias: z.number().optional().nullable(),
  proteinas: z.number().optional().nullable(),
  carboidratos: z.number().optional().nullable(),
  gorduras: z.number().optional().nullable(),
  fibra: z.number().optional().nullable(),
  medidasCaseiras: z.array(medidaCaseiraSchema).optional(),
});

export type AlimentoInput = z.infer<typeof alimentoSchema>;

// ---------------------------------------------------------------------------
// Vagas presas da cota de alimentos próprios (SAASN-241)
// ---------------------------------------------------------------------------

/**
 * Dias que o paciente precisa estar inativo para a vaga do alimento poder ser liberada. Sem a
 * carência, bastaria inativar o paciente, liberar a vaga e vinculá-lo de novo para contornar a cota.
 */
export const CARENCIA_LIBERAR_VAGA_DIAS = 30;

/** Alimento excluído que ainda ocupa vaga só por causa de planos de pacientes inativos. */
export interface VagaPresaAlimento {
  alimentoId: string;
  nome: string;
  /** Nomes na ficha da clínica da sessão, um por paciente. */
  pacientes: string[];
  podeLiberar: boolean;
  /** Data (ISO) em que a carência termina; `null` quando já pode liberar. */
  liberavelEm: string | null;
}
