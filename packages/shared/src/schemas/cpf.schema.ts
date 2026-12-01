import { z } from "zod";

/** Remove a máscara do CPF. CPFs são armazenados somente com dígitos (unicidade global). */
export function normalizarCpf(cpf: string): string {
  return cpf.replace(/\D/g, "");
}

/** CPF obrigatório com 11 dígitos (aceita valor com ou sem máscara). */
export const cpfSchema = z
  .string({ required_error: "CPF é obrigatório" })
  .min(1, "CPF é obrigatório")
  .refine((val) => normalizarCpf(val).length === 11, "CPF deve conter 11 dígitos");
