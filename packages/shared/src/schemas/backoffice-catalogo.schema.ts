import { z } from "zod";
import {
  CHAVES_RECURSO,
  cotasJsonSchema,
  efeitoAdicionalSchema,
  type ChaveRecurso,
  type CotasClinica,
  type EfeitoAdicional,
  type RecursosClinica,
} from "../constants/limites.js";

/**
 * Catálogo de planos e adicionais editado pelo operador (SAASN-246, F3.4a): os corpos e as
 * respostas de `/api/backoffice/catalogo`.
 */

/**
 * O Postgres recusa o byte nulo e o surrogate Unicode solto (metade de um emoji): sem a checagem,
 * a gravação responderia 500. Com a flag `u`, o par completo não casa com `\p{Surrogate}`.
 */
const textoGravavel = (texto: string) => !/\0|\p{Surrogate}/u.test(texto);

/** R$ 100.000,00: barra erro de digitação e cabe com folga na coluna inteira do banco. */
const PRECO_MAXIMO_CENTAVOS = 10_000_000;

const codigoSchema = z
  .string({ required_error: "Informe o código" })
  .regex(/^[A-Z][A-Z0-9_]{2,39}$/, "Use de 3 a 40 letras maiúsculas, números ou _, começando por letra");

const camposComuns = {
  nome: z
    .string({ required_error: "Informe o nome" })
    .trim()
    .min(1, "Informe o nome")
    .max(80, "O nome deve ter no máximo 80 caracteres")
    .refine(textoGravavel, "Nome inválido"),
  descricao: z
    .string({ required_error: "Informe a descrição" })
    .trim()
    .max(500, "A descrição deve ter no máximo 500 caracteres")
    .refine(textoGravavel, "Descrição inválida"),
  precoCentavos: z
    .number({ required_error: "Informe o preço" })
    .int("Preço em centavos inteiros")
    .nonnegative("O preço não pode ser negativo")
    .max(PRECO_MAXIMO_CENTAVOS, "Preço muito alto"),
  /** Sempre explícito: nada entra na vitrine por omissão. */
  ativo: z.boolean({ required_error: "Informe se está ativo" }),
};

/**
 * Todas as chaves são obrigatórias, como nas cotas. O `recursosJsonSchema` completa a ausente com
 * `false`: numa edição, isso desligaria o recurso em silêncio para todas as clínicas do plano.
 */
const recursosDoPlanoSchema = z
  .object(
    Object.fromEntries(Object.values(CHAVES_RECURSO).map((r) => [r, z.boolean()])) as Record<ChaveRecurso, z.ZodBoolean>,
  )
  .strict();

const camposPlano = {
  ...camposComuns,
  ordemExibicao: z.number().int().min(0).max(1000),
  destaqueAncora: z.boolean(),
  cotas: cotasJsonSchema,
  recursos: recursosDoPlanoSchema,
};

const camposAdicional = {
  ...camposComuns,
  multiplicavel: z.boolean(),
  efeito: efeitoAdicionalSchema,
};

/** O valor lido no `GET`: recusa (409) a edição feita sobre dados velhos. */
const atualizadoEm = z.string({ required_error: "Informe a versão lida" }).datetime();

/** Adicional à venda precisa de preço; de graça é cortesia (SAASN-248). */
const ativoSoComPreco = (adicional: { ativo: boolean; precoCentavos: number }) =>
  !adicional.ativo || adicional.precoCentavos > 0;
const ERRO_ATIVO_SEM_PRECO = { message: "Defina um preço maior que zero para ativar o adicional", path: ["precoCentavos"] };

export const criarPlanoSchema = z.object({ codigo: codigoSchema, ...camposPlano }).strict();
/** O estado final desejado. Sem `codigo`, que é imutável: enviá-lo responde 422. */
export const editarPlanoSchema = z.object({ atualizadoEm, ...camposPlano }).strict();

export const criarAdicionalSchema = z
  .object({ codigo: codigoSchema, ...camposAdicional })
  .strict()
  .refine(ativoSoComPreco, ERRO_ATIVO_SEM_PRECO);
/** O estado final desejado. Sem `codigo`, que é imutável: enviá-lo responde 422. */
export const editarAdicionalSchema = z
  .object({ atualizadoEm, ...camposAdicional })
  .strict()
  .refine(ativoSoComPreco, ERRO_ATIVO_SEM_PRECO);

export type CriarPlanoInput = z.infer<typeof criarPlanoSchema>;
export type EditarPlanoInput = z.infer<typeof editarPlanoSchema>;
export type CriarAdicionalInput = z.infer<typeof criarAdicionalSchema>;
export type EditarAdicionalInput = z.infer<typeof editarAdicionalSchema>;

export const itemCatalogoParamsSchema = z.object({ id: z.string().uuid("ID inválido") });

interface ItemCatalogoBackoffice {
  id: string;
  codigo: string;
  nome: string;
  descricao: string;
  precoCentavos: number;
  ativo: boolean;
  /** ISO 8601; volta no `PUT`. */
  atualizadoEm: string;
  /** Quantas clínicas contrataram, nunca quais (regra 05 §5). */
  contratacoes: number;
}

export interface PlanoBackoffice extends ItemCatalogoBackoffice {
  ordemExibicao: number;
  destaqueAncora: boolean;
  /** `null` = JSON inválido no banco; salvar o plano corrige. */
  cotas: CotasClinica | null;
  recursos: RecursosClinica | null;
}

export interface AdicionalBackoffice extends ItemCatalogoBackoffice {
  multiplicavel: boolean;
  /** `null` = JSON inválido no banco. */
  efeito: EfeitoAdicional | null;
}

/** Resposta de `GET /api/backoffice/catalogo`: tudo, inclusive os inativos. */
export interface CatalogoBackoffice {
  planos: PlanoBackoffice[];
  adicionais: AdicionalBackoffice[];
}
