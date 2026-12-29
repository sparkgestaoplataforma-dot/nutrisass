import { afterAll, describe, expect, it, vi } from "vitest";
import { prisma } from "@/shared/providers/prisma";
import { registrarUsoEmail } from "@/shared/providers/uso-email";
import { obterMetricas } from "@/modules/backoffice/infra/metricas-backoffice.service";
import { criarClinicaGratuita } from "./fixtures";

/**
 * SAASN-249: contador de e-mails e métricas contra o banco real. O banco é compartilhado com as
 * outras suítes, então os testes comparam o antes e o depois, ou usam um mês só deles.
 */
afterAll(() => prisma.$disconnect());

describe("contador de e-mails", () => {
  it("deve somar 2 em dois envios simultâneos, e separar enviados, falhas e tipos", async () => {
    vi.useFakeTimers({ now: new Date("2001-06-15T12:00:00.000Z"), toFake: ["Date"] });
    try {
      await prisma.usoEmailMensal.deleteMany({ where: { competencia: "2001-06" } });
      await Promise.all([registrarUsoEmail("CONSENTIMENTO", true), registrarUsoEmail("CONSENTIMENTO", true)]);
      await Promise.all([registrarUsoEmail("CONSENTIMENTO", false), registrarUsoEmail("REDEFINICAO_SENHA", true)]);

      const linhas = await prisma.usoEmailMensal.findMany({ where: { competencia: "2001-06" }, orderBy: { tipo: "asc" } });
      expect(linhas).toEqual([
        { competencia: "2001-06", tipo: "CONSENTIMENTO", enviados: 2, falhas: 1 },
        { competencia: "2001-06", tipo: "REDEFINICAO_SENHA", enviados: 1, falhas: 0 },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("métricas da plataforma", () => {
  it("deve somar cada clínica uma vez em plano e em status, também a que não tem assinatura", async () => {
    await criarClinicaGratuita();
    await prisma.clinica.create({ data: { nome: "Sem assinatura", tipo: "CLINICA" } });

    const { clinicas, porPlano, porStatus, novasClinicasPorMes } = await obterMetricas();

    const soma = (itens: { clinicas: number }[]) => itens.reduce((total, item) => total + item.clinicas, 0);
    expect(clinicas.total).toBeGreaterThanOrEqual(2);
    expect(soma(porPlano)).toBe(clinicas.total);
    expect(soma(porStatus)).toBe(clinicas.total);
    expect(novasClinicasPorMes.at(-1)!.clinicas).toBeGreaterThanOrEqual(2);
  });
});
