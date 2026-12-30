import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockDeep, mockReset, type DeepMockProxy } from "vitest-mock-extended";
import { CHAVES_COTA, CODIGOS_ERRO } from "@nutricao/shared";

vi.mock("@/shared/providers/prisma", async () => {
  const { mockDeep } = await import("vitest-mock-extended");
  return { prisma: mockDeep() };
});

// A cota em si é testada em assert-quota.spec.ts; aqui importa onde e com o que o padrão a
// chama (SAASN-222).
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { criarQuestionarioPadraoParaClinica, getQuestionarioPadraoNome } from "./default-questionario";

const prismaMock = prisma as unknown as DeepMockProxy<PrismaClient>;
// Transação separada do prisma global: prova que nada do padrão é lido ou gravado fora do
// `tx` do comTravaDaClinica.
const txMock = mockDeep<PrismaClient>();

const CLINICA = "clinica-1";

type ComOrdem = { mock: { invocationCallOrder: number[] } };

/** Cada função foi chamada, e a primeira chamada de cada uma veio depois da anterior. */
function esperarOrdem(...fns: ComOrdem[]) {
  const ordens = fns.map((fn) => fn.mock.invocationCallOrder[0]);
  ordens.forEach((ordem) => expect(ordem).toBeDefined());
  for (let i = 1; i < ordens.length; i++) {
    expect(ordens[i - 1]).toBeLessThan(ordens[i]);
  }
}

function semEscritaNoPrismaGlobal() {
  expect(prismaMock.questionario.findFirst).not.toHaveBeenCalled();
  expect(prismaMock.questionario.create).not.toHaveBeenCalled();
  expect(prismaMock.questionario.delete).not.toHaveBeenCalled();
  expect(prismaMock.modulo.count).not.toHaveBeenCalled();
  expect(prismaMock.labelEscolha.upsert).not.toHaveBeenCalled();
}

describe("criarQuestionarioPadraoParaClinica", () => {
  beforeEach(() => {
    mockReset(prismaMock);
    mockReset(txMock);
    txMock.$queryRaw.mockResolvedValue([{ id: "clinica-travada" }] as never); // a trava acha a clínica (SAASN-225)
    vi.mocked(assertQuota).mockReset();
    prismaMock.$transaction.mockImplementation(async (cb: any) => cb(txMock));
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("deve criar o padrão pelo tx depois de assertQuota quando a clínica não tem padrão", async () => {
    txMock.questionario.findFirst.mockResolvedValueOnce(null);
    txMock.questionario.create.mockResolvedValueOnce({ id: "padrao-1" } as any);

    const resultado = await criarQuestionarioPadraoParaClinica(CLINICA);

    expect(resultado).toEqual({ id: "padrao-1" });
    expect(prismaMock.$transaction).toHaveBeenCalledOnce();
    expect(assertQuota).toHaveBeenCalledExactlyOnceWith(txMock, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS);
    esperarOrdem(
      txMock.$queryRaw,
      txMock.questionario.findFirst,
      vi.mocked(assertQuota),
      txMock.questionario.create,
    );
    expect(txMock.questionario.findFirst).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, nome: getQuestionarioPadraoNome(), versao: 1 },
    });
    expect(txMock.questionario.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        clinicaId: CLINICA,
        nome: getQuestionarioPadraoNome(),
        versao: 1,
        ativo: true,
      }),
    });
    semEscritaNoPrismaGlobal();
  });

  it("deve retornar 402 ao criar o padrão no limite", async () => {
    txMock.questionario.findFirst.mockResolvedValueOnce(null);
    vi.mocked(assertQuota).mockRejectedValueOnce(
      new AppError("O plano da clínica permite até 2 questionário(s) ativo(s).", 402, CODIGOS_ERRO.QUOTA_EXCEEDED),
    );

    await expect(criarQuestionarioPadraoParaClinica(CLINICA)).rejects.toMatchObject({
      statusCode: 402,
      codigo: CODIGOS_ERRO.QUOTA_EXCEEDED,
    });
    expect(txMock.questionario.create).not.toHaveBeenCalled();
    semEscritaNoPrismaGlobal();
  });

  it("deve devolver o padrão existente com módulos sem chamar assertQuota", async () => {
    const existente = { id: "padrao-existente", clinicaId: CLINICA, ativo: true };
    txMock.questionario.findFirst.mockResolvedValueOnce(existente as any);
    txMock.modulo.count.mockResolvedValueOnce(14);

    const resultado = await criarQuestionarioPadraoParaClinica(CLINICA);

    expect(resultado).toBe(existente);
    expect(assertQuota).not.toHaveBeenCalled();
    expect(txMock.questionario.create).not.toHaveBeenCalled();
    expect(txMock.questionario.delete).not.toHaveBeenCalled();
    expect(txMock.modulo.count).toHaveBeenCalledWith({ where: { questionarioId: existente.id } });
    expect(txMock.labelEscolha.upsert).toHaveBeenCalledTimes(5);
    expect(txMock.labelEscolha.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { questionarioId_nota: { questionarioId: existente.id, nota: 0 } },
      }),
    );
    semEscritaNoPrismaGlobal();
  });

  it("deve apagar o padrão fantasma antes de chamar assertQuota", async () => {
    txMock.questionario.findFirst.mockResolvedValueOnce({ id: "fantasma", clinicaId: CLINICA } as any);
    txMock.modulo.count.mockResolvedValueOnce(0);
    txMock.questionario.create.mockResolvedValueOnce({ id: "padrao-novo" } as any);

    const resultado = await criarQuestionarioPadraoParaClinica(CLINICA);

    expect(resultado).toEqual({ id: "padrao-novo" });
    expect(txMock.questionario.delete).toHaveBeenCalledWith({ where: { id: "fantasma" } });
    expect(assertQuota).toHaveBeenCalledExactlyOnceWith(txMock, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS);
    esperarOrdem(txMock.questionario.delete, vi.mocked(assertQuota), txMock.questionario.create);
    expect(txMock.labelEscolha.upsert).not.toHaveBeenCalled();
    semEscritaNoPrismaGlobal();
  });
});
