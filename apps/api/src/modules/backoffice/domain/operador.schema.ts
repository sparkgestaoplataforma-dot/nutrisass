import { z } from "zod";

/** O bcrypt ignora o que passa de 72 bytes: aceitar mais daria uma senha diferente da digitada. */
const MAXIMO_BYTES_BCRYPT = 72;

export const emailOperadorSchema = z.string().trim().toLowerCase().email("E-mail inválido");

export const senhaOperadorSchema = z
  .string()
  .min(12, "A senha deve ter no mínimo 12 caracteres")
  .refine((senha) => Buffer.byteLength(senha) <= MAXIMO_BYTES_BCRYPT, "A senha é longa demais (máximo de 72 bytes)");

/** Dados digitados no CLI de operadores. Fica na API, e não no shared, porque não há tela. */
export const criarOperadorSchema = z.object({
  nome: z.string().trim().min(1, "Informe o nome"),
  email: emailOperadorSchema,
  senha: senhaOperadorSchema,
});

export type CriarOperadorInput = z.infer<typeof criarOperadorSchema>;
