import { describe, expect, it } from "vitest";
import type { CotasClinica, EfeitoAdicional } from "@nutricao/shared";
import { adicionaisRedundantes, calcularCiclo, derivarStatus } from "./compor-assinatura";

describe("derivarStatus (SAASN-247)", () => {
  it.each([
    ["GRATUITO", [], "GRATUITO"],
    ["GRATUITO", [{}], "ATIVA"],
    ["PLUS", [], "ATIVA"],
    ["PRO", [{}], "ATIVA"],
  ] as const)("plano %s com adicionais %j → %s", (plano, adicionais, esperado) => {
    expect(derivarStatus(plano, adicionais)).toBe(esperado);
  });
});

describe("calcularCiclo (SAASN-247)", () => {
  // Meia-noite de Brasília = 03:00 UTC.
  it.each([
    ["depois do dia, no meio do mês", "2026-12-15T12:00:00Z", 10, "2026-12-10", "2027-01-10"],
    ["antes do dia: o ciclo começou no mês passado", "2026-12-05T12:00:00Z", 10, "2026-11-10", "2026-12-10"],
    ["no próprio dia do vencimento", "2026-12-10T12:00:00Z", 10, "2026-12-10", "2027-01-10"],
    ["antes do dia em janeiro: volta para dezembro", "2027-01-05T12:00:00Z", 10, "2026-12-10", "2027-01-10"],
    ["dia 28 em fevereiro", "2027-02-28T12:00:00Z", 28, "2027-02-28", "2027-03-28"],
    ["dia 28, no começo de março", "2027-03-01T12:00:00Z", 28, "2027-02-28", "2027-03-28"],
    ["29 de fevereiro de ano bissexto", "2028-02-29T12:00:00Z", 28, "2028-02-28", "2028-03-28"],
    // 23h do dia 9 em Brasília já é dia 10 em UTC: o vencimento ainda não chegou.
    ["23h de Brasília na véspera do vencimento", "2026-12-10T02:00:00Z", 10, "2026-11-10", "2026-12-10"],
    ["23h de Brasília no último dia do ano", "2027-01-01T02:00:00Z", 1, "2026-12-01", "2027-01-01"],
    ["exatamente à meia-noite de Brasília", "2026-12-10T03:00:00Z", 10, "2026-12-10", "2027-01-10"],
  ])("%s", (_caso, agora, dia, inicio, fim) => {
    expect(calcularCiclo(new Date(agora), dia)).toEqual({
      inicio: new Date(`${inicio}T03:00:00.000Z`),
      fim: new Date(`${fim}T03:00:00.000Z`),
    });
  });

  it.each([0, 29, 1.5])("deve recusar o dia %s", (dia) => {
    expect(() => calcularCiclo(new Date(), dia)).toThrow("dia de vencimento inválido");
  });
});

describe("adicionaisRedundantes (SAASN-247)", () => {
  const PRO = {
    cotas: {
      max_profissionais_clinicos: 5,
      max_secretarias: null,
      max_templates_plano: null,
      max_questionarios: 20,
      max_alimentos_custom: 100,
    } satisfies CotasClinica,
    recursos: { relatorios_completos: true },
  };
  const redundante = (efeito: EfeitoAdicional | null, plano: Parameters<typeof adicionaisRedundantes>[0] = PRO) =>
    adicionaisRedundantes(plano, [{ efeito }]).length === 1;

  it("deve apontar cota já ilimitada e recurso já incluído", () => {
    expect(redundante({ tipo: "COTA_ILIMITADA", cota: "max_templates_plano" })).toBe(true);
    expect(redundante({ tipo: "PACOTE_COTA", cota: "max_templates_plano", incremento: 5 })).toBe(true);
    expect(redundante({ tipo: "LIBERA_RECURSO", recurso: "relatorios_completos" })).toBe(true);
  });

  it("deve manter o que ainda acrescenta algo ao plano", () => {
    expect(redundante({ tipo: "COTA_ILIMITADA", cota: "max_questionarios" })).toBe(false);
    expect(redundante({ tipo: "PACOTE_COTA", cota: "max_questionarios", incremento: 5 })).toBe(false);
    expect(
      redundante(
        { tipo: "LIBERA_RECURSO", recurso: "relatorios_completos" },
        { ...PRO, recursos: { relatorios_completos: false } },
      ),
    ).toBe(false);
  });

  it("nunca deve apontar pacote de assento, nem com a cota ilimitada no plano", () => {
    expect(redundante({ tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 5 })).toBe(false);
    expect(redundante({ tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 })).toBe(false);
  });

  it("deve manter o adicional de efeito inválido e o de cota que o plano não informa", () => {
    expect(redundante(null)).toBe(false);
    expect(redundante({ tipo: "COTA_ILIMITADA", cota: "max_questionarios" }, { cotas: {}, recursos: {} })).toBe(false);
  });
});
