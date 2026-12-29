import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { obterMetricas } from "./metricas-backoffice.service";

/** Métricas da plataforma (SAASN-249, F3.5). */
beforeEach(() => {
  // 31/12 às 23h30 em Brasília; em UTC já é janeiro.
  vi.useFakeTimers({ now: new Date("2027-01-01T02:30:00.000Z"), toFake: ["Date"] });
  prismaMock.assinaturaClinica.findMany.mockResolvedValue([] as never);
  vi.mocked(prismaMock.assinaturaClinica.groupBy as () => Promise<unknown>).mockResolvedValue([]);
  prismaMock.plano.findMany.mockResolvedValue([] as never);
  prismaMock.clinica.count.mockImplementation((({ where }: any) =>
    Promise.resolve("assinatura" in where ? 2 : where.ativa ? 10 : 3)) as never);
  prismaMock.clinica.findMany.mockResolvedValue([] as never);
  prismaMock.cortesiaClinica.count.mockResolvedValue(4);
  prismaMock.usoEmailMensal.findMany.mockResolvedValue([] as never);
});
afterEach(() => vi.useRealTimers());

describe("obterMetricas", () => {
  it("deve usar o preço contratado, não o do catálogo", async () => {
    prismaMock.assinaturaClinica.findMany.mockResolvedValue([
      {
        status: "ATIVA",
        precoContratadoCentavos: 2990,
        clinica: { ativa: true },
        adicionais: [{ quantidade: 2, precoUnitarioContratadoCentavos: 700 }],
      },
    ] as never);

    expect(await obterMetricas()).toMatchObject({ mrrCentavos: 4390, mrrEmRiscoCentavos: 0 });
    const { select } = prismaMock.assinaturaClinica.findMany.mock.calls[0]![0]!;
    expect(JSON.stringify(select)).not.toContain('"precoCentavos"');
  });

  it("deve contar como Gratuito a clínica sem assinatura e trazer com 0 o que não tem clínica", async () => {
    prismaMock.plano.findMany.mockResolvedValue([
      { codigo: "GRATUITO", nome: "Gratuito", _count: { assinaturas: 6 } },
      { codigo: "PLUS", nome: "Plus", _count: { assinaturas: 5 } },
      { codigo: "PRO", nome: "Pro", _count: { assinaturas: 0 } },
    ] as never);
    vi.mocked(prismaMock.assinaturaClinica.groupBy as () => Promise<unknown>).mockResolvedValue([
      { status: "GRATUITO", _count: { _all: 6 } },
      { status: "ATIVA", _count: { _all: 5 } },
    ] as never);

    const { clinicas, porPlano, porStatus, cortesiasVigentes } = await obterMetricas();

    expect(clinicas).toEqual({ total: 13, ativas: 10, suspensas: 3 });
    expect(porPlano.map((p) => [p.codigo, p.clinicas])).toEqual([["GRATUITO", 8], ["PLUS", 5], ["PRO", 0]]);
    expect(porStatus).toEqual([
      { status: "GRATUITO", clinicas: 8 },
      { status: "ATIVA", clinicas: 5 },
      { status: "EM_TOLERANCIA", clinicas: 0 },
      { status: "CANCELAMENTO_AGENDADO", clinicas: 0 },
    ]);
    expect(cortesiasVigentes).toBe(4);
  });

  it("deve preencher com 0 os meses sem cadastro e respeitar a virada do mês em Brasília", async () => {
    prismaMock.clinica.findMany.mockResolvedValue([
      { criadoEm: new Date("2026-12-01T02:59:59.000Z") }, // 30/11 em Brasília
      { criadoEm: new Date("2026-12-01T03:00:00.000Z") }, // 01/12 em Brasília
      { criadoEm: new Date("2027-01-01T02:00:00.000Z") }, // 31/12 em Brasília
    ] as never);

    const { novasClinicasPorMes } = await obterMetricas();

    expect(novasClinicasPorMes).toHaveLength(12);
    expect(novasClinicasPorMes[0]).toEqual({ mes: "2026-01", clinicas: 0 });
    expect(novasClinicasPorMes.slice(-3)).toEqual([
      { mes: "2026-10", clinicas: 0 },
      { mes: "2026-11", clinicas: 1 },
      { mes: "2026-12", clinicas: 2 },
    ]);
    expect(prismaMock.clinica.findMany.mock.calls[0]![0]!.where).toEqual({
      criadoEm: { gte: new Date("2026-01-01T03:00:00.000Z") },
    });
  });

  it("deve devolver os e-mails dos últimos 12 meses por tipo", async () => {
    prismaMock.usoEmailMensal.findMany.mockResolvedValue([
      { competencia: "2026-12", tipo: "CONSENTIMENTO", enviados: 7, falhas: 1 },
    ] as never);

    expect((await obterMetricas()).emails).toEqual([{ mes: "2026-12", tipo: "CONSENTIMENTO", enviados: 7, falhas: 1 }]);
    const { competencia } = prismaMock.usoEmailMensal.findMany.mock.calls[0]![0]!.where as any;
    expect([competencia.in.length, competencia.in[0], competencia.in[11]]).toEqual([12, "2026-01", "2026-12"]);
  });

  it("não deve ler nome de clínica, usuário ou paciente", async () => {
    await obterMetricas();

    expect(prismaMock.clinica.findMany.mock.calls[0]![0]!.select).toEqual({ criadoEm: true });
    expect(prismaMock.assinaturaClinica.findMany.mock.calls[0]![0]!.select!.clinica).toEqual({ select: { ativa: true } });
  });
});
