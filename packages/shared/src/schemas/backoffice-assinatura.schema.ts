import { z } from "zod";
import { CHAVES_COTA } from "../constants/limites.js";
import type { MinhaAssinatura } from "../types/index.js";

/**
 * Troca de plano e adicionais de uma clínica pelo operador (SAASN-247, F3.4b): o corpo e as
 * respostas de `/api/backoffice/clinicas/:clinicaId/assinatura`.
 */

/**
 * Por que a assinatura mudou. A F3.8 decide por ele se o excedente tem prazo: pedido da clínica
 * ou falta de pagamento, sai na hora; decisão da plataforma, 60 dias.
 */
export const MotivoTrocaAssinatura = {
  CONTRATACAO: "CONTRATACAO",
  PEDIDO_DA_CLINICA: "PEDIDO_DA_CLINICA",
  FALTA_DE_PAGAMENTO: "FALTA_DE_PAGAMENTO",
  DECISAO_DA_PLATAFORMA: "DECISAO_DA_PLATAFORMA",
} as const;

export type MotivoTrocaAssinatura = (typeof MotivoTrocaAssinatura)[keyof typeof MotivoTrocaAssinatura];

/**
 * O Postgres recusa o byte nulo e o surrogate Unicode solto (metade de um emoji): sem a checagem,
 * a gravação responderia 500. Com a flag `u`, o par completo não casa com `\p{Surrogate}`.
 */
const textoGravavel = (texto: string) => !/\0|\p{Surrogate}/u.test(texto);

const codigoSchema = z
  .string()
  .trim()
  .min(1, "Informe o código")
  .max(50, "Código inválido")
  .refine(textoGravavel, "Código inválido");

/** R$ 100.000,00: barra erro de digitação e cabe com folga na coluna inteira do banco. */
const PRECO_MAXIMO_CENTAVOS = 10_000_000;
const precoSchema = z.number().int("Preço em centavos inteiros").max(PRECO_MAXIMO_CENTAVOS, "Preço muito alto");

const adicionalPedidoSchema = z
  .object({
    codigo: codigoSchema,
    quantidade: z.number().int().min(1, "Quantidade mínima: 1").max(100, "Quantidade máxima: 100"),
    /** Sem ele, vale o já contratado ou, no item novo, o do catálogo. De graça é cortesia. */
    precoUnitarioContratadoCentavos: precoSchema.positive("O preço deve ser maior que zero").optional(),
  })
  .strict();

/** Corpo do `PUT`: o estado final desejado. O adicional que ficar fora da lista é retirado. */
export const trocarAssinaturaSchema = z
  .object({
    /** O valor lido no `GET`, para recusar a troca feita sobre dados velhos; `null` = sem assinatura. */
    atualizadoEm: z.string().datetime().nullable(),
    planoCodigo: codigoSchema,
    precoContratadoCentavos: precoSchema.nonnegative("Preço inválido").optional(),
    /** Obrigatório quando o resultado é uma assinatura paga (conferido na API). */
    diaVencimento: z.number().int().min(1, "Use um dia de 1 a 28").max(28, "Use um dia de 1 a 28").optional(),
    adicionais: z
      .array(adicionalPedidoSchema)
      .max(50, "Adicionais demais")
      .refine((lista) => new Set(lista.map((a) => a.codigo)).size === lista.length, "Há adicional repetido na lista"),
    motivo: z.nativeEnum(MotivoTrocaAssinatura),
    observacao: z.string().trim().max(500, "Observação muito longa").refine(textoGravavel, "Observação inválida").optional(),
  })
  .strict();

export type TrocarAssinaturaInput = z.infer<typeof trocarAssinaturaSchema>;

/** `:clinicaId` da rota: o operador não tem clínica na sessão. */
export const assinaturaBackofficeParamsSchema = z.object({
  clinicaId: z.string().uuid("ID da clínica inválido"),
});

/** Resposta do `GET`: a assinatura como o proprietário a vê, mais a versão exigida pelo `PUT`. */
export interface AssinaturaBackoffice extends MinhaAssinatura {
  /** ISO 8601; `null` quando a clínica não tem assinatura. */
  atualizadoEm: string | null;
}

/** Assentos que continuam acima do limite depois da troca, por categoria; 0 = dentro do limite. */
export type AssentosExcedentes = Record<
  typeof CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS | typeof CHAVES_COTA.MAX_SECRETARIAS,
  number
>;

/** Resposta do `PUT`. */
export interface TrocaDeAssinatura {
  assinatura: AssinaturaBackoffice;
  /** Pedidos que o plano já inclui: não foram gravados nem serão cobrados. */
  adicionaisRemovidos: { codigo: string; nome: string }[];
  assentosExcedentes: AssentosExcedentes;
}
