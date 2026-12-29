import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { COTAS_GRATUITAS, type CriarAdicionalInput, type CriarPlanoInput } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { obterEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import {
  criarAdicional,
  criarPlano,
  editarAdicional,
  editarPlano,
  obterCatalogoBackoffice,
} from "@/modules/backoffice/infra/catalogo-backoffice.service";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { criarClinicaGratuita, emailUnico, sinal, terminaEm } from "./fixtures";

/**
 * SAASN-246: catálogo editado pelo operador contra o banco real, com o cache em memória. Prova o
 * grandfathering do preço, o limite novo valendo na hora e as corridas.
 */
const redis = vi.hoisted(() => new Map<string, string>());
vi.mock("@/shared/providers/redis", async (original) => ({
  ...(await original<typeof import("@/shared/providers/redis")>()),
  redisGet: async (chave: string) => redis.get(chave) ?? null,
  redisSetComValidade: async (chave: string, valor: string) => Boolean(redis.set(chave, valor)),
  redisDel: async (chave: string) => void redis.delete(chave),
}));

let autor: { operadorId: string };

/** Código único por teste: o catálogo é compartilhado pela suíte. */
const codigo = () => `T_${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
const planoNovo = (): CriarPlanoInput => ({
  codigo: codigo(),
  nome: "Plano de teste",
  descricao: "",
  precoCentavos: 5000,
  ordemExibicao: 99,
  destaqueAncora: false,
  cotas: { ...COTAS_GRATUITAS, max_secretarias: 3 },
  recursos: { relatorios_completos: true },
  ativo: true,
});
const adicionalNovo = (): CriarAdicionalInput => ({
  codigo: codigo(),
  nome: "Pacote de teste",
  descricao: "",
  precoCentavos: 1000,
  multiplicavel: true,
  efeito: { tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 },
  ativo: true,
});
/** O corpo do `PUT` a partir do que foi criado. */
function paraEdicao<T extends { codigo: string }>({ codigo: _codigo, ...dados }: T, atualizadoEm: string) {
  return { ...dados, atualizadoEm };
}

async function clinicaNoPlano(planoId: string) {
  const { clinicaId } = await criarClinicaGratuita();
  const { id: assinaturaId } = await prisma.assinaturaClinica.update({
    where: { clinicaId },
    data: { planoId, status: "ATIVA", precoContratadoCentavos: 5000 },
    select: { id: true },
  });
  return { clinicaId, assinaturaId };
}

beforeAll(async () => {
  const { id } = await criarOperador({ nome: "Operador", email: emailUnico("catalogo"), senha: "senha-de-integracao" });
  autor = { operadorId: id };
});
beforeEach(() => redis.clear());
afterAll(() => prisma.$disconnect());

describe("edição de plano", () => {
  it("deve preservar o preço contratado e aplicar o limite novo a quem já está no plano", async () => {
    const dados = planoNovo();
    const plano = await criarPlano(dados, autor);
    const { clinicaId } = await clinicaNoPlano(plano.id);
    const outra = await criarClinicaGratuita();
    expect((await obterEntitlements(clinicaId)).cotas.max_secretarias).toBe(3);
    await obterEntitlements(outra.clinicaId);

    const editado = await editarPlano(
      plano.id,
      { ...paraEdicao(dados, plano.atualizadoEm), precoCentavos: 9900, cotas: { ...dados.cotas, max_secretarias: 8 } },
      autor,
    );

    expect(editado).toMatchObject({ precoCentavos: 9900, contratacoes: 1 });
    expect((await obterEntitlements(clinicaId)).cotas.max_secretarias).toBe(8);
    expect(redis.has(`entitlements:${outra.clinicaId}`)).toBe(true);
    expect(
      await prisma.assinaturaClinica.findUniqueOrThrow({ where: { clinicaId }, select: { precoContratadoCentavos: true } }),
    ).toEqual({ precoContratadoCentavos: 5000 });
    expect(await prisma.backofficeAuditLog.count({ where: { ...autor, alvoId: plano.id } })).toBe(2);
  });

  it("deve invalidar todas as clínicas ao editar o GRATUITO", async () => {
    const plano = await criarPlano(planoNovo(), autor);
    const { clinicaId } = await clinicaNoPlano(plano.id);
    await obterEntitlements(clinicaId);
    const gratuito = (await obterCatalogoBackoffice()).planos.find((p) => p.codigo === "GRATUITO")!;

    // Regrava os mesmos valores: as cotas do Gratuito são usadas pelas outras suítes.
    const { nome, descricao, precoCentavos, ordemExibicao, destaqueAncora, ativo, atualizadoEm } = gratuito;
    await editarPlano(
      gratuito.id,
      {
        nome, descricao, precoCentavos, ordemExibicao, destaqueAncora, ativo, atualizadoEm,
        cotas: gratuito.cotas!, recursos: { relatorios_completos: gratuito.recursos!.relatorios_completos },
      },
      autor,
    );

    expect(redis.has(`entitlements:${clinicaId}`)).toBe(false);
  });

  it("deve aceitar só uma de duas edições simultâneas feitas sobre a mesma versão", async () => {
    const dados = planoNovo();
    const plano = await criarPlano(dados, autor);
    const editar = (precoCentavos: number) =>
      editarPlano(plano.id, { ...paraEdicao(dados, plano.atualizadoEm), precoCentavos }, autor);

    const resultados = await Promise.allSettled([editar(6000), editar(7000)]);

    expect(resultados.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
  });

  it("deve responder 409 para código repetido, sem auditar", async () => {
    const dados = planoNovo();
    await criarPlano(dados, autor);
    const antes = await prisma.backofficeAuditLog.count({ where: autor });

    await expect(criarPlano(dados, autor)).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.backofficeAuditLog.count({ where: autor })).toBe(antes);
  });
});

describe("edição de adicional", () => {
  it("deve preservar o preço unitário contratado e recusar a mudança de efeito (409)", async () => {
    const plano = await criarPlano(planoNovo(), autor);
    const { assinaturaId } = await clinicaNoPlano(plano.id);
    const dados = adicionalNovo();
    const adicional = await criarAdicional(dados, autor);
    const contratacao = await prisma.assinaturaAdicional.create({
      data: { assinaturaId, adicionalId: adicional.id, precoUnitarioContratadoCentavos: 1000 },
    });

    // O JSONB devolve as chaves em outra ordem: mesmo efeito não é mudança.
    const editado = await editarAdicional(adicional.id, { ...paraEdicao(dados, adicional.atualizadoEm), precoCentavos: 2000 }, autor);
    expect(editado).toMatchObject({ precoCentavos: 2000, contratacoes: 1 });
    expect(await prisma.assinaturaAdicional.findUniqueOrThrow({ where: { id: contratacao.id } })).toMatchObject({
      precoUnitarioContratadoCentavos: 1000,
    });

    await expect(
      editarAdicional(adicional.id, { ...paraEdicao(dados, editado.atualizadoEm), multiplicavel: false }, autor),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("deve esperar a contratação em andamento antes de decidir se o efeito pode mudar", async () => {
    const plano = await criarPlano(planoNovo(), autor);
    const { assinaturaId } = await clinicaNoPlano(plano.id);
    const dados = adicionalNovo();
    const adicional = await criarAdicional(dados, autor);
    const contratou = sinal();
    const confirmar = sinal();
    const contratacao = prisma.$transaction(async (tx) => {
      await tx.assinaturaAdicional.create({
        data: { assinaturaId, adicionalId: adicional.id, precoUnitarioContratadoCentavos: 1000 },
      });
      contratou.liberar();
      await confirmar.promessa;
    });
    await contratou.promessa;

    const edicao = editarAdicional(adicional.id, { ...paraEdicao(dados, adicional.atualizadoEm), multiplicavel: false }, autor);
    const desfecho = edicao.then(() => null, (erro) => erro);
    expect(await terminaEm(desfecho, 300)).toBe(false);
    confirmar.liberar();
    await contratacao;

    expect(await desfecho).toMatchObject({ statusCode: 409 });
  });
});
