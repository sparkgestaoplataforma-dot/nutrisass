import { describe, expect, it } from "vitest";
import { calcularMrr, type AssinaturaParaMrr } from "./calcular-mrr";

const assinatura = (parcial: Partial<AssinaturaParaMrr> = {}): AssinaturaParaMrr => ({
  status: "ATIVA",
  clinicaAtiva: true,
  precoContratadoCentavos: 3990,
  adicionais: [],
  ...parcial,
});

describe("calcularMrr (SAASN-249)", () => {
  it("deve somar o plano e os adicionais pela quantidade", () => {
    const adicionais = [
      { quantidade: 3, precoUnitarioContratadoCentavos: 1000 },
      { quantidade: 1, precoUnitarioContratadoCentavos: 500 },
    ];

    expect(calcularMrr([assinatura({ adicionais }), assinatura()])).toEqual({
      mrrCentavos: 3990 + 3500 + 3990,
      mrrEmRiscoCentavos: 0,
    });
  });

  it("deve ignorar o Gratuito e a clínica suspensa, mesmo com preço gravado", () => {
    expect(calcularMrr([assinatura({ status: "GRATUITO" }), assinatura({ clinicaAtiva: false })])).toEqual({
      mrrCentavos: 0,
      mrrEmRiscoCentavos: 0,
    });
  });

  it("deve separar o valor em risco sem tirá-lo do total", () => {
    const resultado = calcularMrr([
      assinatura({ precoContratadoCentavos: 100 }),
      assinatura({ precoContratadoCentavos: 20, status: "EM_TOLERANCIA" }),
      assinatura({ precoContratadoCentavos: 3, status: "CANCELAMENTO_AGENDADO" }),
      assinatura({ precoContratadoCentavos: 5000, status: "EM_TOLERANCIA", clinicaAtiva: false }),
    ]);

    expect(resultado).toEqual({ mrrCentavos: 123, mrrEmRiscoCentavos: 23 });
  });

  it("deve devolver zero sem assinaturas", () => {
    expect(calcularMrr([])).toEqual({ mrrCentavos: 0, mrrEmRiscoCentavos: 0 });
  });
});
