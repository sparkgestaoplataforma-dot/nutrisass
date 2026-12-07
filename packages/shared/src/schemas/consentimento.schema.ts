import { z } from "zod";
import { cpfSchema } from "./cpf.schema.js";
import { dataIsoSchema } from "./paciente.schema.js";
import { tokenDeLinkSchema } from "./auth.schema.js";
import type { StatusAssinaturaTermo } from "../constants/enums.js";

/**
 * Fluxo público de consentimento (termo de compartilhamento do histórico clínico).
 * O token do link trafega SEMPRE no corpo (nunca na URL da API), para não ser
 * registrado em logs de acesso.
 */
export const tokenAssinaturaSchema = tokenDeLinkSchema;

export const validarTokenConsentimentoSchema = z.object({ token: tokenAssinaturaSchema });

export type ValidarTokenConsentimentoInput = z.infer<typeof validarTokenConsentimentoSchema>;

/** Camada adicional de verificação: CPF e data de nascimento da identidade global. */
export const verificarIdentidadeConsentimentoSchema = z.object({
  token: tokenAssinaturaSchema,
  cpf: cpfSchema,
  dataNascimento: dataIsoSchema,
});

export type VerificarIdentidadeConsentimentoInput = z.infer<
  typeof verificarIdentidadeConsentimentoSchema
>;

/** Aceite ou recusa: exige o token do link e o comprovante da verificação de identidade. */
export const decidirConsentimentoSchema = z.object({
  token: tokenAssinaturaSchema,
  comprovante: z.string().min(1, "Verifique sua identidade novamente").max(2048),
});

export type DecidirConsentimentoInput = z.infer<typeof decidirConsentimentoSchema>;

/** Revogação pelo paciente: token do link de revogação + CPF e data de nascimento. */
export const revogarConsentimentoSchema = verificarIdentidadeConsentimentoSchema;

export type RevogarConsentimentoInput = VerificarIdentidadeConsentimentoInput;

/** Termo exibido ao paciente depois da verificação de identidade. */
export interface TermoConsentimentoApresentado {
  /** Comprovante de curta duração da verificação de identidade (para aceitar/recusar). */
  comprovante: string;
  clinicaSolicitante: { nome: string };
  termo: { titulo: string; conteudo: string; versao: number };
}

export interface DecisaoConsentimentoResponse {
  status: Extract<StatusAssinaturaTermo, "ACEITO" | "RECUSADO">;
  /** Link de revogação (somente no aceite). Também é enviado por e-mail. */
  linkRevogacao?: string;
}

/** Resultado da solicitação de consentimento feita pela clínica. */
export interface SolicitacaoConsentimentoResponse {
  /**
   * - `SOLICITADO`: solicitação pendente criada (link enviado ao e-mail de identidade);
   * - `JA_AUTORIZADO`: já existe aceite vigente para esta clínica (nada foi criado);
   * - `NAO_NECESSARIO`: o paciente não tem vínculo com nenhuma outra clínica.
   */
  situacao: "SOLICITADO" | "JA_AUTORIZADO" | "NAO_NECESSARIO";
  /** `false` quando o paciente não tem e-mail de identidade ou o envio falhou. */
  emailEnviado: boolean;
}

/** Situação do compartilhamento do histórico do paciente PARA a clínica da sessão. */
export type SituacaoCompartilhamentoHistorico =
  | "NAO_SOLICITADO"
  | "PENDENTE"
  | "AUTORIZADO"
  | "RECUSADO"
  | "REVOGADO"
  | "EXPIRADO";
