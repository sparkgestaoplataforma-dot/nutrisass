import { z } from "zod";
import { cpfSchema } from "./cpf.schema.js";

const emptyToUndefined = (schema: z.ZodTypeAny) =>
  z.preprocess((val) => (val === "" || val === null ? undefined : val), schema);

export const createPacienteSchema = z.object({
  nome: z.string({ required_error: "Nome é obrigatório" }).min(2, "Nome deve ter no mínimo 2 caracteres"),
  cpf: cpfSchema,
  whatsapp: z
    .string({ required_error: "WhatsApp é obrigatório" })
    .min(1, "WhatsApp é obrigatório")
    .refine((val) => {
      const clean = (val || "").replace(/\D/g, "");
      return clean.length >= 10 && clean.length <= 11;
    }, "WhatsApp inválido (informe DDD + número)"),
  email: emptyToUndefined(z.string().email("E-mail inválido").optional().nullable()),
  telefone: emptyToUndefined(z.string().optional().nullable()),
  sexo: emptyToUndefined(z.enum(["MASCULINO", "FEMININO"]).optional().nullable()),
  dataNascimento: emptyToUndefined(z.string().optional().nullable()),
  identidade: emptyToUndefined(z.string().optional().nullable()),
  ufIdentidade: emptyToUndefined(z.string().max(2).optional().nullable()),
  orgaoExpedidor: emptyToUndefined(z.string().optional().nullable()),
  endereco: emptyToUndefined(z.string().optional().nullable()),
  bairro: emptyToUndefined(z.string().optional().nullable()),
  municipio: emptyToUndefined(z.string().optional().nullable()),
  uf: emptyToUndefined(z.string().max(2).optional().nullable()),
  cep: emptyToUndefined(z.string().optional().nullable()),
  profissao: emptyToUndefined(z.string().optional().nullable()),
  escolaridade: emptyToUndefined(z.string().optional().nullable()),
  nomeMae: emptyToUndefined(z.string().optional().nullable()),
  convenioId: emptyToUndefined(z.string().uuid("Convênio inválido").optional().nullable()),
  numeroCarteira: emptyToUndefined(z.string().optional().nullable()),
  validadeCarteira: emptyToUndefined(z.string().optional().nullable()),
});

export type CreatePacienteInput = z.infer<typeof createPacienteSchema>;

export const updatePacienteSchema = createPacienteSchema.partial();

export type UpdatePacienteInput = z.infer<typeof updatePacienteSchema>;

export const createPacienteQuestionarioAvaliacaoSchema = z.object({
  // id: z.string().uuid(),
  // questionarioId: z.string().uuid(),
  respostas: z.array(
    z.object({
      perguntaId: z.string().uuid(),
      nota: z
        .number()
        .min(0, "A nota deve ser entre 0 e 4")
        .max(4, "A nota deve ser entre 0 e 4"),
    }),
  ),
  /**
   * Resposta ao termo de compartilhamento do histórico clínico entre clínicas.
   * Obrigatória enquanto o paciente não tiver aceitado (`Paciente.termoAssinado`);
   * `true` registra o aceite e `false` (recusa) não altera o consentimento.
   */
  consentimentoCompartilhamento: z.boolean().optional(),
});

export const UpdatePacienteQuestionarioAvaliacaoSchema =
  createPacienteQuestionarioAvaliacaoSchema.partial();

export type CreatePacienteQuestionarioAvaliacaoInput = z.infer<
  typeof createPacienteQuestionarioAvaliacaoSchema
>;
