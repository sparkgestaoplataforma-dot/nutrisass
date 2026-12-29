import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/shared/providers/prisma";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { obterEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import {
  alterarCortesia,
  concederCortesia,
  encerrarCortesia,
  listarCortesias,
} from "@/modules/backoffice/infra/cortesias-backoffice.service";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { criarClinicaGratuita, emailUnico } from "./fixtures";

/**
 * SAASN-248: cortesias contra o banco real, com o cache dos limites em memória. Prova que a cota
 * muda na leitura seguinte (cache e trava) e que encerrar mantém o histórico.
 */
const redis = vi.hoisted(() => new Map<string, string>());
vi.mock("@/shared/providers/redis", async (original) => ({
  ...(await original<typeof import("@/shared/providers/redis")>()),
  redisGet: async (chave: string) => redis.get(chave) ?? null,
  redisSetComValidade: async (chave: string, valor: string) => Boolean(redis.set(chave, valor)),
  redisDel: async (chave: string) => void redis.delete(chave),
}));

const motivo = "Parceria de lançamento";
let autor: { operadorId: string };
let clinicaId: string;

beforeAll(async () => {
  const { id } = await criarOperador({ nome: "Ana Operadora", email: emailUnico("cortesias"), senha: "senha-de-integracao" });
  autor = { operadorId: id };
});
beforeEach(async () => {
  ({ clinicaId } = await criarClinicaGratuita());
});
afterAll(() => prisma.$disconnect());

const cotaDeSecretarias = async () => (await obterEntitlements(clinicaId)).cotas.max_secretarias;
/** Tenta ocupar `n` assentos de secretária, como as rotas da clínica fazem. */
const ocupar = (n: number) => comTravaDaClinica(clinicaId, (tx) => assertQuota(tx, clinicaId, "max_secretarias", n));

describe("cortesias do operador", () => {
  it("deve liberar a cota ao conceder e devolvê-la ao encerrar, sem apagar a linha", async () => {
    expect(await cotaDeSecretarias()).toBe(1);

    const cortesia = await concederCortesia(clinicaId, { cotas: { max_secretarias: 4 }, motivo }, autor);
    expect(cortesia).toMatchObject({ vigente: true, validoAte: null, criadoPor: "Ana Operadora" });
    expect(await cotaDeSecretarias()).toBe(4);
    await expect(ocupar(4)).resolves.not.toThrow();

    await encerrarCortesia(clinicaId, cortesia.id, { motivo: "Fim da parceria" }, autor);
    expect(await cotaDeSecretarias()).toBe(1);
    await expect(ocupar(4)).rejects.toMatchObject({ statusCode: 402 });

    expect(await listarCortesias(clinicaId)).toEqual([expect.objectContaining({ id: cortesia.id, vigente: false, motivo })]);
    const acoes = await prisma.backofficeAuditLog.findMany({
      where: { ...autor, alvoId: cortesia.id },
      orderBy: { criadoEm: "asc" },
      select: { acao: true },
    });
    expect(acoes.map((a) => a.acao)).toEqual(["CONCEDER_CORTESIA", "ENCERRAR_CORTESIA"]);
  });

  it("deve manter o limite do plano maior quando a clínica já tinha cortesia menor", async () => {
    await concederCortesia(clinicaId, { cotas: { max_profissionais_clinicos: 4 }, motivo }, autor);
    const pro = await prisma.plano.findUniqueOrThrow({ where: { codigo: "PRO" }, select: { id: true, cotasJson: true } });
    await prisma.assinaturaClinica.update({ where: { clinicaId }, data: { planoId: pro.id, status: "ATIVA" } });
    redis.clear();

    const doPro = (pro.cotasJson as { max_profissionais_clinicos: number }).max_profissionais_clinicos;
    expect(doPro).toBeGreaterThan(4);
    expect((await obterEntitlements(clinicaId)).cotas.max_profissionais_clinicos).toBe(doPro);
  });

  it("deve listar da mais nova para a mais antiga, e a mais nova vale", async () => {
    await concederCortesia(clinicaId, { cotas: { max_secretarias: 9 }, motivo }, autor);
    const nova = await concederCortesia(clinicaId, { cotas: { max_secretarias: 3 }, motivo }, autor);

    expect((await listarCortesias(clinicaId))[0]!.id).toBe(nova.id);
    expect(await cotaDeSecretarias()).toBe(3);
  });

  it("deve gravar o prazo até 23:59:59 de Brasília e recusar outra clínica (404) e a encerrada (409)", async () => {
    const { id } = await concederCortesia(clinicaId, { recursos: { relatorios_completos: true }, motivo }, autor);
    expect((await alterarCortesia(clinicaId, id, { validoAte: "2099-01-31" }, autor)).validoAte).toBe("2099-02-01T02:59:59.000Z");

    const outra = await criarClinicaGratuita();
    await expect(encerrarCortesia(outra.clinicaId, id, { motivo }, autor)).rejects.toMatchObject({ statusCode: 404 });
    expect((await listarCortesias(clinicaId))[0]).toMatchObject({ vigente: true });

    await encerrarCortesia(clinicaId, id, { motivo }, autor);
    await expect(alterarCortesia(clinicaId, id, { validoAte: null }, autor)).rejects.toMatchObject({ statusCode: 409 });
  });
});
