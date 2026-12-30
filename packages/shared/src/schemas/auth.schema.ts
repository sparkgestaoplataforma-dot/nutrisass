import { z } from "zod";
import { PERFIS_ATRIBUIVEIS } from "../constants/enums.js";
import { cpfSchema } from "./cpf.schema.js";

export const loginSchema = z.object({
  email: z.string().email("E-mail inválido"),
  senha: z.string().min(6, "Senha deve ter no mínimo 6 caracteres"),
});

export type LoginInput = z.infer<typeof loginSchema>;

/** Seleção da clínica ativa da sessão (o vínculo é validado no servidor). */
export const selecionarClinicaSchema = z.object({
  clinicaId: z.string().uuid("Clínica inválida"),
});

export type SelecionarClinicaInput = z.infer<typeof selecionarClinicaSchema>;

export const createUsuarioSchema = z.object({
  nome: z.string().min(2, "Nome deve ter no mínimo 2 caracteres"),
  email: z.string().email("E-mail inválido"),
  /** Obrigatório e único entre usuários (independente do CPF de pacientes). */
  cpf: cpfSchema,
  senha: z.string().min(6, "Senha deve ter no mínimo 6 caracteres"),
  /** Nunca PROPRIETARIO (ver `PERFIS_ATRIBUIVEIS`). */
  perfil: z.enum(PERFIS_ATRIBUIVEIS),
  crn: z.string().trim().max(30, "CRN deve ter no máximo 30 caracteres").nullable().optional(),
});

export type CreateUsuarioInput = z.infer<typeof createUsuarioSchema>;

export const updateUsuarioSchema = z.object({
  nome: z.string().min(2, "Nome deve ter no mínimo 2 caracteres").optional(),
  email: z.string().email("E-mail inválido").optional(),
  senha: z.string().min(6, "Senha deve ter no mínimo 6 caracteres").optional().or(z.literal("")),
  /** Nunca PROPRIETARIO (ver `PERFIS_ATRIBUIVEIS`). Opcional: a edição do proprietário não o envia. */
  perfil: z.enum(PERFIS_ATRIBUIVEIS).optional(),
  crn: z.string().trim().max(30, "CRN deve ter no máximo 30 caracteres").nullable().optional(),
});

export type UpdateUsuarioInput = z.infer<typeof updateUsuarioSchema>;

export const updateMeuPerfilSchema = z.object({
  nome: z.string().min(2, "Nome deve ter no mínimo 2 caracteres").optional(),
  crn: z.string().trim().max(30, "CRN deve ter no máximo 30 caracteres").nullable().optional(),
});

export type UpdateMeuPerfilInput = z.infer<typeof updateMeuPerfilSchema>;

export const verifyEmailSchema = z.object({
  email: z.string().email("E-mail inválido"),
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

export const changePasswordSchema = z.object({
  novaSenha: z.string().min(6, "Nova senha deve ter no mínimo 6 caracteres"),
});

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

/**
 * Token de link enviado por e-mail (base64url, 256 bits): redefinição de senha e termo
 * de consentimento. Trafega sempre no corpo da requisição, nunca na URL da API.
 */
export const tokenDeLinkSchema = z
  .string({ required_error: "Link inválido" })
  .min(32, "Link inválido")
  .max(128, "Link inválido")
  .regex(/^[A-Za-z0-9_-]+$/, "Link inválido");

/** Redefinição de senha pelo link recebido por e-mail (token de uso único com validade). */
export const redefinirSenhaSchema = changePasswordSchema.extend({ token: tokenDeLinkSchema });

export type RedefinirSenhaInput = z.infer<typeof redefinirSenhaSchema>;
