import { z } from "zod";
import { cpfSchema } from "./cpf.schema.js";

/** Cadastro: "" e null viram "não informado". */
const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((val) => (val === "" || val === null ? undefined : val), schema);

/**
 * Edição parcial: "" e null limpam o campo (null); campo ausente (undefined) não é
 * alterado. Assim a tela consegue apagar um valor sem que um PATCH parcial zere
 * campos que não enviou.
 */
const emptyToNull = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((val) => (val === "" ? null : val), schema);

/** Data pura no formato ISO `YYYY-MM-DD` (sem horário nem fuso). */
export const dataIsoSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida (use AAAA-MM-DD)")
  .refine((val) => !Number.isNaN(Date.parse(`${val}T00:00:00Z`)), "Data inválida");

const nomeSchema = z
  .string({ required_error: "Nome é obrigatório" })
  .trim()
  .min(2, "Nome deve ter no mínimo 2 caracteres");

const whatsappSchema = z
  .string({ required_error: "WhatsApp é obrigatório" })
  .min(1, "WhatsApp é obrigatório")
  .refine((val) => {
    const clean = (val || "").replace(/\D/g, "");
    return clean.length >= 10 && clean.length <= 11;
  }, "WhatsApp inválido (informe DDD + número)");

const textoOpcional = () => z.string().optional().nullable();
const sexoSchema = z.enum(["MASCULINO", "FEMININO"]);

/**
 * Dados cadastrais que cada clínica mantém no PRÓPRIO vínculo (`ClinicaPaciente`).
 * Nunca são globais: alterar estes campos em uma clínica não afeta as outras.
 */
export const CAMPOS_TEXTO_CADASTRO_PACIENTE = [
  "nome",
  "email",
  "telefone",
  "whatsapp",
  "identidade",
  "ufIdentidade",
  "orgaoExpedidor",
  "endereco",
  "bairro",
  "municipio",
  "uf",
  "cep",
  "profissao",
  "escolaridade",
  "nomeMae",
  "numeroCarteira",
] as const;

export const CAMPOS_DATA_CADASTRO_PACIENTE = ["validadeCarteira"] as const;

/**
 * Dados GLOBAIS da identidade (`Paciente`): identificam a pessoa em todas as
 * clínicas. Não são alterados pelas operações cadastrais comuns de uma clínica.
 */
export const CAMPOS_IDENTIDADE_GLOBAL_PACIENTE = ["cpf", "sexo", "dataNascimento"] as const;

const camposCadastraisCriacao = {
  nome: nomeSchema,
  whatsapp: whatsappSchema,
  email: emptyToUndefined(z.string().email("E-mail inválido").optional().nullable()),
  telefone: emptyToUndefined(textoOpcional()),
  identidade: emptyToUndefined(textoOpcional()),
  ufIdentidade: emptyToUndefined(z.string().max(2).optional().nullable()),
  orgaoExpedidor: emptyToUndefined(textoOpcional()),
  endereco: emptyToUndefined(textoOpcional()),
  bairro: emptyToUndefined(textoOpcional()),
  municipio: emptyToUndefined(textoOpcional()),
  uf: emptyToUndefined(z.string().max(2).optional().nullable()),
  cep: emptyToUndefined(textoOpcional()),
  profissao: emptyToUndefined(textoOpcional()),
  escolaridade: emptyToUndefined(textoOpcional()),
  nomeMae: emptyToUndefined(textoOpcional()),
  convenioId: emptyToUndefined(z.string().uuid("Convênio inválido").optional().nullable()),
  numeroCarteira: emptyToUndefined(textoOpcional()),
  validadeCarteira: emptyToUndefined(dataIsoSchema.optional().nullable()),
};

/** Cadastro de paciente NOVO: identidade global (CPF, sexo, nascimento) + ficha da clínica. */
export const createPacienteSchema = z.object({
  ...camposCadastraisCriacao,
  cpf: cpfSchema,
  sexo: emptyToUndefined(sexoSchema.optional().nullable()),
  dataNascimento: emptyToUndefined(dataIsoSchema.optional().nullable()),
});

export type CreatePacienteInput = z.infer<typeof createPacienteSchema>;

/**
 * Vinculação de uma identidade JÁ EXISTENTE à clínica da sessão: o CPF localiza a
 * identidade e os demais campos formam a ficha desta clínica. Sexo e data de
 * nascimento não fazem parte do contrato (o Zod os descarta): pertencem à identidade
 * global e não podem ser alterados por esta operação.
 */
export const vincularPacienteSchema = z.object({
  ...camposCadastraisCriacao,
  cpf: cpfSchema,
});

export type VincularPacienteInput = z.infer<typeof vincularPacienteSchema>;

/**
 * Edição da ficha do paciente NA CLÍNICA da sessão (atualização parcial). CPF, sexo e
 * nascimento não fazem parte do contrato e são descartados — por isso um CPF legado
 * inválido não impede a edição dos demais campos. Correções da identidade global usam
 * `updateIdentidadePacienteSchema`.
 */
export const updatePacienteSchema = z.object({
  nome: nomeSchema.optional(),
  whatsapp: whatsappSchema.optional(),
  email: emptyToNull(z.string().email("E-mail inválido").optional().nullable()),
  telefone: emptyToNull(textoOpcional()),
  identidade: emptyToNull(textoOpcional()),
  ufIdentidade: emptyToNull(z.string().max(2).optional().nullable()),
  orgaoExpedidor: emptyToNull(textoOpcional()),
  endereco: emptyToNull(textoOpcional()),
  bairro: emptyToNull(textoOpcional()),
  municipio: emptyToNull(textoOpcional()),
  uf: emptyToNull(z.string().max(2).optional().nullable()),
  cep: emptyToNull(textoOpcional()),
  profissao: emptyToNull(textoOpcional()),
  escolaridade: emptyToNull(textoOpcional()),
  nomeMae: emptyToNull(textoOpcional()),
  convenioId: emptyToNull(z.string().uuid("Convênio inválido").optional().nullable()),
  numeroCarteira: emptyToNull(textoOpcional()),
  validadeCarteira: emptyToNull(dataIsoSchema.optional().nullable()),
});

export type UpdatePacienteInput = z.infer<typeof updatePacienteSchema>;

/**
 * Correção controlada da identidade global (CPF, sexo, nascimento e o e-mail de
 * identidade, para onde vão as solicitações de consentimento). Só é aceita quando o
 * paciente não possui vínculo com nenhuma outra clínica. O CPF, quando informado, é
 * sempre validado.
 */
export const updateIdentidadePacienteSchema = z
  .object({
    cpf: cpfSchema.optional(),
    sexo: emptyToNull(sexoSchema.optional().nullable()),
    dataNascimento: emptyToNull(dataIsoSchema.optional().nullable()),
    email: emptyToNull(z.string().email("E-mail inválido").optional().nullable()),
  })
  .refine((dados) => Object.values(dados).some((valor) => valor !== undefined), {
    message: "Informe ao menos um dado para corrigir",
  });

export type UpdateIdentidadePacienteInput = z.infer<typeof updateIdentidadePacienteSchema>;

/** Consulta de CPF no cadastro de paciente (responde apenas a situação, nunca dados). */
export const verificarCpfPacienteSchema = z.object({ cpf: cpfSchema });

export type VerificarCpfPacienteInput = z.infer<typeof verificarCpfPacienteSchema>;

/**
 * - `DISPONIVEL`: nenhuma identidade com o CPF — segue o cadastro normal;
 * - `CADASTRADO`: identidade existente sem vínculo ativo com a clínica — oferecer a vinculação;
 * - `JA_VINCULADO`: o paciente já está ativo na clínica da sessão.
 */
export type SituacaoCpfPaciente = "DISPONIVEL" | "CADASTRADO" | "JA_VINCULADO";

export interface SituacaoCpfPacienteResponse {
  situacao: SituacaoCpfPaciente;
}

export const createPacienteQuestionarioAvaliacaoSchema = z.object({
  respostas: z.array(
    z.object({
      perguntaId: z.string().uuid(),
      nota: z
        .number()
        .min(0, "A nota deve ser entre 0 e 4")
        .max(4, "A nota deve ser entre 0 e 4"),
    }),
  ),
});

export const UpdatePacienteQuestionarioAvaliacaoSchema =
  createPacienteQuestionarioAvaliacaoSchema.partial();

export type CreatePacienteQuestionarioAvaliacaoInput = z.infer<
  typeof createPacienteQuestionarioAvaliacaoSchema
>;

// ---------------------------------------------------------------------------
// Anonimização da ficha a pedido do titular (LGPD art. 18, VI — SAASN-195)
// ---------------------------------------------------------------------------

/** Nome exibido no lugar do nome da ficha depois da anonimização. */
export const NOME_PACIENTE_ANONIMIZADO = "Paciente anonimizado";

/** Prévia exibida no diálogo de confirmação antes de anonimizar a ficha. */
export interface PreviaAnonimizacaoPacienteResponse {
  /** Agendamentos desta clínica a partir de agora, que serão apagados junto. */
  agendamentosFuturos: number;
}

export interface AnonimizacaoPacienteResponse {
  agendamentosExcluidos: number;
}
