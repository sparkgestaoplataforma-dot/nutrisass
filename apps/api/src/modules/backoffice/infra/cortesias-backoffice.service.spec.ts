import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { ajustarAoAumentoDeLimite } from "@/modules/assinaturas/infra/adaptacao.service";
import { invalidarEntitlements, lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";
import { alterarCortesia, concederCortesia, encerrarCortesia, listarCortesias } from "./cortesias-backoffice.service";

/** Cortesias dadas pelo operador (SAASN-248, F3.4c). */
vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({
  invalidarEntitlements: vi.fn(),
  lerEntitlementsNaTransacao: vi.fn(),
}));
vi.mock("@/modules/assinaturas/infra/adaptacao.service", () => ({ ajustarAoAumentoDeLimite: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const CORTESIA = "22222222-2222-4222-8222-222222222222";
const AUTOR = { operadorId: "op-1", ip: "10.0.0.1" };
const AGORA = new Date("2026-12-28T15:00:00.000Z");
const AMANHA = new Date("2026-12-30T02:59:59.000Z");
const motivo = "Parceria de lançamento";
const COTAS_ANTES = { max_secretarias: 1 };

const lida = {
  id: CORTESIA,
  cotasJson: { max_secretarias: 4 },
  recursosJson: null,
  motivo,
  validoAte: null as Date | null,
  criadoEm: AGORA,
  criadoPorOperador: { nome: "Ana" },
};

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ["Date"] });
  vi.mocked(invalidarEntitlements).mockReset().mockResolvedValue(undefined);
  vi.mocked(ajustarAoAumentoDeLimite).mockReset().mockResolvedValue([]);
  vi.mocked(lerEntitlementsNaTransacao).mockReset().mockResolvedValue({ cotas: COTAS_ANTES } as never);
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock)) as never);
  prismaMock.$queryRaw.mockResolvedValue([{ id: CLINICA }] as never);
  prismaMock.cortesiaClinica.create.mockImplementation((({ data }: any) => Promise.resolve({ ...lida, ...data })) as never);
  prismaMock.cortesiaClinica.update.mockImplementation((({ data }: any) =>
    Promise.resolve({ ...lida, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) })) as never);
  prismaMock.cortesiaClinica.findFirst.mockResolvedValue(lida as never);
});
afterEach(() => vi.useRealTimers());

const auditoria = () => prismaMock.backofficeAuditLog.create.mock.calls[0]![0].data;

function nadaGravado() {
  expect(prismaMock.cortesiaClinica.create).not.toHaveBeenCalled();
  expect(prismaMock.cortesiaClinica.update).not.toHaveBeenCalled();
  expect(prismaMock.backofficeAuditLog.create).not.toHaveBeenCalled();
  expect(invalidarEntitlements).not.toHaveBeenCalled();
}

describe("listarCortesias", () => {
  it("deve devolver todas da clínica, com vigente e o nome de quem concedeu", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ id: CLINICA } as never);
    prismaMock.cortesiaClinica.findMany.mockResolvedValue([
      lida,
      { ...lida, validoAte: AMANHA },
      { ...lida, validoAte: AGORA, criadoPorOperador: null },
    ] as never);

    const cortesias = await listarCortesias(CLINICA);

    expect(cortesias.map((c) => [c.vigente, c.criadoPor])).toEqual([[true, "Ana"], [true, "Ana"], [false, null]]);
    expect(prismaMock.cortesiaClinica.findMany.mock.calls[0]![0]!.where).toEqual({ clinicaId: CLINICA });
  });

  it("deve responder 404 para clínica inexistente", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue(null);

    await expect(listarCortesias(CLINICA)).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("concederCortesia", () => {
  it.each([
    ["com prazo, até 23:59:59 de Brasília", "2026-12-29", AMANHA],
    ["sem prazo", undefined, null],
  ])("deve conceder %s, gravando o operador, a auditoria e invalidando o cache", async (_caso, validoAte, gravado) => {
    const cortesia = await concederCortesia(CLINICA, { cotas: { max_secretarias: 4 }, motivo, validoAte }, AUTOR);

    expect(cortesia).toMatchObject({ vigente: true, validoAte: gravado?.toISOString() ?? null });
    expect(prismaMock.cortesiaClinica.create.mock.calls[0]![0].data).toMatchObject({
      clinicaId: CLINICA,
      criadoPorOperadorId: "op-1",
      validoAte: gravado,
    });
    expect(auditoria()).toEqual({
      ...AUTOR,
      acao: "CONCEDER_CORTESIA",
      alvoTipo: "CortesiaClinica",
      alvoId: CORTESIA,
      detalhesJson: {
        clinicaId: CLINICA,
        motivo,
        antes: null,
        depois: { cotas: { max_secretarias: 4 }, recursos: null, validoAte: gravado?.toISOString() ?? null },
        vinculosReativados: [],
      },
    });
    expect(invalidarEntitlements).toHaveBeenCalledWith(CLINICA);
  });

  it("deve responder 404 para clínica inexistente e não invalidar o cache", async () => {
    prismaMock.$queryRaw.mockResolvedValue([] as never);

    await expect(concederCortesia(CLINICA, { cotas: { max_secretarias: 4 }, motivo }, AUTOR)).rejects.toMatchObject({
      statusCode: 404,
    });
    nadaGravado();
  });
});

describe("alterarCortesia", () => {
  it("deve mudar só o prazo, mantendo o motivo, e auditar antes e depois", async () => {
    await alterarCortesia(CLINICA, CORTESIA, { validoAte: "2026-12-29" }, AUTOR);

    expect(prismaMock.cortesiaClinica.update.mock.calls[0]![0].data).toEqual({ motivo: undefined, validoAte: AMANHA });
    expect(auditoria()).toMatchObject({
      acao: "ALTERAR_CORTESIA",
      detalhesJson: {
        clinicaId: CLINICA,
        antes: { motivo, validoAte: null },
        depois: { motivo, validoAte: AMANHA.toISOString() },
      },
    });
    expect(invalidarEntitlements).toHaveBeenCalledWith(CLINICA);
  });

  it("deve tirar o prazo com null e mantê-lo quando ausente", async () => {
    await alterarCortesia(CLINICA, CORTESIA, { validoAte: null }, AUTOR);
    await alterarCortesia(CLINICA, CORTESIA, { motivo: "Outro motivo" }, AUTOR);

    const dados = prismaMock.cortesiaClinica.update.mock.calls.map(([arg]) => arg.data);
    expect(dados).toEqual([{ motivo: undefined, validoAte: null }, { motivo: "Outro motivo", validoAte: undefined }]);
  });
});

describe("encerrarCortesia", () => {
  it("deve gravar validoAte = agora sem apagar a linha nem trocar o motivo da concessão", async () => {
    const cortesia = await encerrarCortesia(CLINICA, CORTESIA, { motivo: "Fim da parceria" }, AUTOR);

    expect(cortesia).toMatchObject({ vigente: false, motivo, validoAte: AGORA.toISOString() });
    expect(prismaMock.cortesiaClinica.update.mock.calls[0]![0].data).toEqual({ validoAte: AGORA });
    expect(prismaMock.cortesiaClinica.delete).not.toHaveBeenCalled();
    expect(auditoria()).toMatchObject({
      acao: "ENCERRAR_CORTESIA",
      detalhesJson: { motivo: "Fim da parceria", antes: { validoAte: null }, depois: { validoAte: AGORA.toISOString() } },
    });
    expect(invalidarEntitlements).toHaveBeenCalledWith(CLINICA);
  });
});

describe("aumento de limite de assentos (SAASN-256)", () => {
  // Encerrar também aumenta: a cortesia anterior, se for maior e estiver vigente, volta a valer.
  it.each([
    ["conceder", "create", () => concederCortesia(CLINICA, { cotas: { max_secretarias: 4 }, motivo }, AUTOR)],
    ["encerrar", "update", () => encerrarCortesia(CLINICA, CORTESIA, { motivo }, AUTOR)],
  ] as const)("%s deve comparar com o limite de antes da escrita e auditar os ids de quem voltou", async (_nome, escrita, acao) => {
    vi.mocked(ajustarAoAumentoDeLimite).mockResolvedValue([{ id: "v1", usuarioId: "u1" }]);

    await acao();

    expect(ajustarAoAumentoDeLimite).toHaveBeenCalledExactlyOnceWith(prismaMock, CLINICA, COTAS_ANTES, AGORA);
    const ordem = (mock: { mock: { invocationCallOrder: number[] } }) => mock.mock.invocationCallOrder[0]!;
    expect(ordem(vi.mocked(lerEntitlementsNaTransacao))).toBeLessThan(ordem(prismaMock.cortesiaClinica[escrita]));
    expect(ordem(prismaMock.cortesiaClinica[escrita])).toBeLessThan(ordem(vi.mocked(ajustarAoAumentoDeLimite)));
    expect(auditoria()).toMatchObject({ detalhesJson: { vinculosReativados: ["v1"] } });
  });
});

describe("alterar e encerrar", () => {
  const acoes = [
    ["alterar", () => alterarCortesia(CLINICA, CORTESIA, { motivo: "Outro motivo" }, AUTOR)],
    ["encerrar", () => encerrarCortesia(CLINICA, CORTESIA, { motivo }, AUTOR)],
  ] as const;

  it.each(acoes)("%s deve responder 404 para cortesia de outra clínica", async (_nome, acao) => {
    prismaMock.cortesiaClinica.findFirst.mockResolvedValue(null);

    await expect(acao()).rejects.toMatchObject({ statusCode: 404 });
    expect(prismaMock.cortesiaClinica.findFirst.mock.calls[0]![0]!.where).toEqual({ id: CORTESIA, clinicaId: CLINICA });
    nadaGravado();
  });

  it.each(acoes)("%s deve responder 409 para cortesia já terminada", async (_nome, acao) => {
    prismaMock.cortesiaClinica.findFirst.mockResolvedValue({ ...lida, validoAte: AGORA } as never);

    await expect(acao()).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });
});
