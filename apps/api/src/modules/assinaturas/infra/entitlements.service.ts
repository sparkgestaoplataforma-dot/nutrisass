import type { output, ZodTypeAny } from "zod";
import {
  cotasCortesiaJsonSchema,
  cotasJsonSchema,
  efeitoAdicionalSchema,
  recursosCortesiaJsonSchema,
  recursosJsonSchema,
  type LimitesClinica,
} from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { redisDel, redisGet, redisSetComValidade } from "@/shared/providers/redis";
import {
  calcularEntitlements,
  segundosDeValidadeDoCache,
  type CortesiaParaLimites,
  type PlanoParaLimites,
} from "@/modules/assinaturas/domain/calcular-entitlements";
import { CODIGO_PLANO_PADRAO } from "@/modules/assinaturas/infra/assinaturas.service";

/**
 * Limites efetivos da clínica (SAASN-207, regra 05 §1), com cache no Redis.
 *
 * - `clinicaId` vem sempre da sessão de quem chama (nunca do payload): é a chave do
 *   cache e o filtro de todas as leituras.
 * - Sem Redis (testes/dev) ou com o Redis fora, calcula a cada chamada.
 * - Toda escrita em assinatura, adicional ou cortesia chama `invalidarEntitlements`
 *   depois de gravar. A clínica recém-criada (`criarAssinaturaPadrao`) dispensa: ainda
 *   não existe cache para ela.
 */

const chaveCache = (clinicaId: string) => `entitlements:${clinicaId}`;

/** Valida um JSON do banco; inválido vira `null` e é logado, sem derrubar a requisição. */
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

function paraPlano(
  plano: { codigo: string; cotasJson: unknown; recursosJson: unknown },
  clinicaId: string,
): PlanoParaLimites {
  return {
    codigo: plano.codigo,
    cotas: validarJson(cotasJsonSchema, plano.cotasJson, `Plano ${plano.codigo}.cotasJson`, clinicaId),
    recursos: validarJson(recursosJsonSchema, plano.recursosJson, `Plano ${plano.codigo}.recursosJson`, clinicaId),
  };
}

const selectPlano = { codigo: true, cotasJson: true, recursosJson: true } as const;

async function calcularDoBanco(clinicaId: string, agora: Date) {
  const [assinatura, planoGratuito, cortesias] = await Promise.all([
    prisma.assinaturaClinica.findUnique({
      where: { clinicaId },
      select: {
        status: true,
        toleranciaAte: true,
        plano: { select: selectPlano },
        // Todos os adicionais contratados valem, inclusive os que saem no fim do ciclo.
        adicionais: { select: { quantidade: true, adicional: { select: { multiplicavel: true, efeitoJson: true } } } },
      },
    }),
    prisma.plano.findUnique({ where: { codigo: CODIGO_PLANO_PADRAO }, select: selectPlano }),
    prisma.cortesiaClinica.findMany({
      where: { clinicaId, OR: [{ validoAte: null }, { validoAte: { gt: agora } }] },
      select: { cotasJson: true, recursosJson: true, validoAte: true, criadoEm: true },
      orderBy: { criadoEm: "asc" },
    }),
  ]);

  if (!assinatura) {
    console.warn(`[Limites] Clínica ${clinicaId} sem assinatura; respondendo como Gratuito.`);
  }

  const cortesiasValidadas: CortesiaParaLimites[] = cortesias.map((c) => ({
    cotas: c.cotasJson === null ? null : validarJson(cotasCortesiaJsonSchema, c.cotasJson, "CortesiaClinica.cotasJson", clinicaId),
    recursos:
      c.recursosJson === null
        ? null
        : validarJson(recursosCortesiaJsonSchema, c.recursosJson, "CortesiaClinica.recursosJson", clinicaId),
    validoAte: c.validoAte,
    criadoEm: c.criadoEm,
  }));

  const limites = calcularEntitlements({
    plano: assinatura ? paraPlano(assinatura.plano, clinicaId) : null,
    planoGratuito: planoGratuito ? paraPlano(planoGratuito, clinicaId) : null,
    status: assinatura?.status ?? "GRATUITO",
    toleranciaAte: assinatura?.toleranciaAte ?? null,
    adicionais: (assinatura?.adicionais ?? []).map((a) => ({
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
  try {
    return JSON.parse(bruto) as LimitesClinica;
  } catch {
    console.error(`[Limites] Cache corrompido para a clínica ${clinicaId}; recalculando.`);
    return null;
  }
}

/** Limites efetivos da clínica da sessão: cache quando houver, banco no *miss*. */
export async function obterEntitlements(clinicaId: string): Promise<LimitesClinica> {
  const emCache = await lerCache(clinicaId);
  if (emCache) return emCache;

  const { limites, validadeSegundos } = await calcularDoBanco(clinicaId, new Date());
  await redisSetComValidade(chaveCache(clinicaId), JSON.stringify(limites), validadeSegundos);
  return limites;
}

/** Descarta o cache da clínica. Obrigatório depois de toda escrita em assinatura, adicional ou cortesia. */
export async function invalidarEntitlements(clinicaId: string): Promise<void> {
  await redisDel(chaveCache(clinicaId));
}
