import { z, type output, type ZodTypeAny } from "zod";
import {
  CHAVES_RECURSO,
  StatusAssinatura,
  cotasCortesiaJsonSchema,
  cotasJsonSchema,
  efeitoAdicionalSchema,
  recursosCortesiaJsonSchema,
  recursosJsonSchema,
  type LimitesClinica,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { garantirClinicaTravada, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import { redisDel, redisGet, redisSetComValidade } from "@/shared/providers/redis";
import {
  CODIGO_PLANO_GRATUITO,
  calcularEntitlements,
  segundosDeValidadeDoCache,
  type CortesiaParaLimites,
  type PlanoParaLimites,
} from "@/modules/assinaturas/domain/calcular-entitlements";

/**
 * Limites efetivos da clínica (SAASN-207, regra 05 §1), com cache no Redis.
 *
 * - `clinicaId` vem sempre da sessão de quem chama (nunca do payload): é a chave do
 *   cache e o filtro de todas as leituras.
 * - Sem Redis (testes/dev) ou com o Redis fora, calcula a cada chamada.
 * - O cache serve só para leitura (`featureGuard`, tela de limites). A trava de cota
 *   (`assertQuota`, SAASN-208) lê pela transação, depois de travar a clínica, com
 *   `lerEntitlementsNaTransacao`: um cálculo feito antes de um downgrade e gravado no
 *   cache depois da invalidação deixaria a cota antiga valendo por até 300s.
 * - Toda escrita em assinatura, adicional ou cortesia chama `invalidarEntitlements`
 *   depois de gravar. A clínica recém-criada (`criarAssinaturaPadrao`) dispensa: ainda
 *   não existe cache para ela.
 */

const chaveCache = (clinicaId: string) => `entitlements:${clinicaId}`;

/**
 * Formato exato do `LimitesClinica` em cache. Um valor fora dele (gravado por uma versão
 * anterior, sem uma chave de cota ou recurso nova, ou adulterado) vale como *miss*: a
 * leitura nunca devolve cota `undefined`, que deixaria a trava aberta.
 */
const limitesEmCacheSchema = z
  .object({
    status: z.enum(Object.values(StatusAssinatura) as [StatusAssinatura, ...StatusAssinatura[]]),
    planoCodigo: z.string(),
    cotas: cotasJsonSchema,
    recursos: z
      .object(Object.fromEntries(Object.values(CHAVES_RECURSO).map((r) => [r, z.boolean()])))
      .strict(),
    toleranciaAte: z.string().datetime().nullable(),
  })
  .strict();

/** Valida o efeito de um adicional; inválido vira `null` (ignorado) e é logado, sem derrubar a requisição. */
function validarJson<S extends ZodTypeAny>(
  schema: S,
  valor: unknown,
  origem: string,
  clinicaId: string,
): output<S> | null {
  const resultado = schema.safeParse(valor);
  if (resultado.success) return resultado.data;
  console.error(`[Limites] JSON inválido em ${origem} (clínica ${clinicaId}); a chave cai no Gratuito.`);
  return null;
}

/**
 * Valida um JSON chave por chave com o `shape` do schema da F1.1: as chaves válidas são
 * mantidas e só a inválida (ou ausente, quando o schema não tem padrão) fica de fora e
 * cai no Gratuito no motor. Assim, uma chave nova gravada por uma migration que este
 * código ainda não conhece não derruba o plano inteiro. Chave desconhecida é ignorada.
 */
function validarPorChave<S extends Record<string, ZodTypeAny>>(
  shape: S,
  json: unknown,
  origem: string,
  clinicaId: string,
): Partial<{ [K in keyof S]: output<S[K]> }> {
  const objeto = json !== null && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : {};
  const validos: Partial<{ [K in keyof S]: output<S[K]> }> = {};
  const problemas = Object.keys(objeto).filter((chave) => !(chave in shape));
  for (const [chave, schema] of Object.entries(shape) as [keyof S & string, ZodTypeAny][]) {
    const resultado = schema.safeParse(objeto[chave]);
    if (!resultado.success) problemas.push(chave);
    else if (resultado.data !== undefined) validos[chave] = resultado.data;
  }
  if (problemas.length > 0 || objeto !== json) {
    console.error(
      `[Limites] JSON inválido em ${origem} (clínica ${clinicaId}), chaves: ${problemas.join(", ") || "(não é objeto)"}; elas caem no Gratuito.`,
    );
  }
  return validos;
}

/** Plano com os JSONs validados chave por chave; a inválida fica de fora (falha fechada). */
export function paraPlano(
  plano: { codigo: string; cotasJson: unknown; recursosJson: unknown },
  clinicaId: string,
): PlanoParaLimites {
  return {
    codigo: plano.codigo,
    cotas: validarPorChave(cotasJsonSchema.shape, plano.cotasJson, `Plano ${plano.codigo}.cotasJson`, clinicaId),
    recursos: validarPorChave(recursosJsonSchema.shape, plano.recursosJson, `Plano ${plano.codigo}.recursosJson`, clinicaId),
  };
}

const selectPlano = { codigo: true, cotasJson: true, recursosJson: true } as const;

/** `PrismaClient` ou o `tx` de uma transação: o cálculo é o mesmo nos dois caminhos. */
type ClienteBanco = Prisma.TransactionClient;

/** Plano como está no banco: código e os dois JSONs ainda não validados. */
type PlanoDoBanco = Parameters<typeof paraPlano>[0];

async function calcularDoBanco(db: ClienteBanco, clinicaId: string, agora: Date, planoAnterior?: PlanoDoBanco) {
  const planoValido = (plano: PlanoDoBanco) =>
    paraPlano(plano.codigo === planoAnterior?.codigo ? planoAnterior : plano, clinicaId);

  // Uma query por vez: dentro da trava da clínica `db` é o `tx`, uma única conexão, e o pg
  // recusa query concorrente no mesmo client a partir da 9.0 (SAASN-231). Nada de Promise.all
  // e nada de duas relações no mesmo nível de um select: sem o preview `relationJoins`, o
  // Prisma busca relações irmãs em paralelo. Por isso os adicionais têm leitura própria.
  const assinatura = await db.assinaturaClinica.findUnique({
    where: { clinicaId },
    select: { id: true, status: true, toleranciaAte: true, plano: { select: selectPlano } },
  });
  // Todos os adicionais contratados valem, inclusive os que saem no fim do ciclo.
  const adicionais = assinatura
    ? await db.assinaturaAdicional.findMany({
        where: { assinaturaId: assinatura.id },
        select: { quantidade: true, adicional: { select: { multiplicavel: true, efeitoJson: true } } },
      })
    : [];
  const planoGratuito = await db.plano.findUnique({ where: { codigo: CODIGO_PLANO_GRATUITO }, select: selectPlano });
  const cortesias = await db.cortesiaClinica.findMany({
    where: { clinicaId, OR: [{ validoAte: null }, { validoAte: { gt: agora } }] },
    select: { id: true, cotasJson: true, recursosJson: true, validoAte: true, criadoEm: true },
    orderBy: [{ criadoEm: "asc" }, { id: "asc" }],
  });

  if (!assinatura) {
    console.warn(`[Limites] Clínica ${clinicaId} sem assinatura; respondendo como Gratuito.`);
  }

  const cortesiasValidadas: CortesiaParaLimites[] = cortesias.map((c) => ({
    id: c.id,
    cotas:
      c.cotasJson === null
        ? null
        : validarPorChave(cotasCortesiaJsonSchema.shape, c.cotasJson, "CortesiaClinica.cotasJson", clinicaId),
    recursos:
      c.recursosJson === null
        ? null
        : validarPorChave(recursosCortesiaJsonSchema.shape, c.recursosJson, "CortesiaClinica.recursosJson", clinicaId),
    validoAte: c.validoAte,
    criadoEm: c.criadoEm,
  }));

  const limites = calcularEntitlements({
    plano: assinatura ? planoValido(assinatura.plano) : null,
    planoGratuito: planoGratuito ? planoValido(planoGratuito) : null,
    status: assinatura?.status ?? "GRATUITO",
    toleranciaAte: assinatura?.toleranciaAte ?? null,
    adicionais: adicionais.map((a) => ({
      efeito: validarJson(efeitoAdicionalSchema, a.adicional.efeitoJson, "Adicional.efeitoJson", clinicaId),
      quantidade: a.quantidade,
      multiplicavel: a.adicional.multiplicavel,
    })),
    cortesias: cortesiasValidadas,
    agora,
  });

  return { limites, validadeSegundos: segundosDeValidadeDoCache(cortesiasValidadas, agora) };
}

async function lerCache(clinicaId: string): Promise<LimitesClinica | null> {
  const bruto = await redisGet(chaveCache(clinicaId));
  if (!bruto) return null;
  let valor: unknown;
  try {
    valor = JSON.parse(bruto);
  } catch {
    valor = undefined;
  }
  const resultado = limitesEmCacheSchema.safeParse(valor);
  if (resultado.success) return resultado.data as LimitesClinica;
  console.error(`[Limites] Cache inválido para a clínica ${clinicaId}; recalculando.`);
  return null;
}

/** Limites efetivos da clínica da sessão: cache quando houver, banco no *miss*. */
export async function obterEntitlements(clinicaId: string): Promise<LimitesClinica> {
  const emCache = await lerCache(clinicaId);
  if (emCache) return emCache;

  const { limites, validadeSegundos } = await calcularDoBanco(prisma, clinicaId, new Date());
  await redisSetComValidade(chaveCache(clinicaId), JSON.stringify(limites), validadeSegundos);
  return limites;
}

/**
 * Limites efetivos lidos pela transação `tx`, sem ler nem gravar o cache. Exclusivo da
 * trava de cota (`assertQuota`), que chama depois de `comTravaDaClinica`: o valor reflete o
 * banco no momento da trava, nunca um cálculo antigo guardado no Redis. Recusa a leitura de
 * outra clínica que não a travada pelo `tx` (SAASN-225).
 *
 * Com `planoAnterior`, calcula como se o plano de mesmo código ainda fosse aquele: é o limite de
 * antes de uma edição do catálogo já gravada (SAASN-256).
 */
export async function lerEntitlementsNaTransacao(
  tx: TransacaoTravada,
  clinicaId: string,
  planoAnterior?: PlanoDoBanco,
): Promise<LimitesClinica> {
  garantirClinicaTravada(tx, clinicaId);
  const { limites } = await calcularDoBanco(tx, clinicaId, new Date(), planoAnterior);
  return limites;
}

/** Descarta o cache da clínica. Obrigatório depois de toda escrita em assinatura, adicional ou cortesia. */
export async function invalidarEntitlements(clinicaId: string): Promise<void> {
  await redisDel(chaveCache(clinicaId));
}

/** Clínicas invalidadas ao mesmo tempo: não enfileira milhares de comandos de uma vez no Redis. */
const LOTE_DE_INVALIDACAO = 200;

/** `invalidarEntitlements` de várias clínicas, em lotes. Para mudança no catálogo, que vale para todas de um plano. */
export async function invalidarEntitlementsDeVarias(clinicaIds: string[]): Promise<void> {
  for (let i = 0; i < clinicaIds.length; i += LOTE_DE_INVALIDACAO) {
    await Promise.all(clinicaIds.slice(i, i + LOTE_DE_INVALIDACAO).map(invalidarEntitlements));
  }
}
