import { describe, it, expect } from "vitest";
import { COTAS_GRATUITAS, type CotasClinica } from "@nutricao/shared";
import {
  calcularEntitlements,
  segundosDeValidadeDoCache,
  VALIDADE_MAXIMA_CACHE_SEGUNDOS,
  type AdicionalContratado,
  type CortesiaParaLimites,
  type EntradaCalculoLimites,
  type PlanoParaLimites,
} from "./calcular-entitlements";

const AGORA = new Date("2026-12-17T12:00:00.000Z");
const ONTEM = new Date("2026-12-16T12:00:00.000Z");
const AMANHA = new Date("2026-12-18T12:00:00.000Z");

const PLANO_GRATUITO: PlanoParaLimites = {
  codigo: "GRATUITO",
  cotas: { ...COTAS_GRATUITAS },
  recursos: { relatorios_completos: false },
};

const COTAS_PLUS: CotasClinica = {
  max_profissionais_clinicos: 2,
  max_secretarias: 1,
  max_templates_plano: 10,
  max_questionarios: 5,
  max_alimentos_custom: 100,
};
const PLANO_PLUS: PlanoParaLimites = {
  codigo: "PLUS",
  cotas: COTAS_PLUS,
  recursos: { relatorios_completos: true },
};

function entrada(parcial: Partial<EntradaCalculoLimites> = {}): EntradaCalculoLimites {
  return {
    plano: PLANO_PLUS,
    planoGratuito: PLANO_GRATUITO,
    status: "ATIVA",
    toleranciaAte: null,
    adicionais: [],
    cortesias: [],
    agora: AGORA,
    ...parcial,
  };
}

const pacoteProfissionais = (quantidade = 1, multiplicavel = true): AdicionalContratado => ({
  efeito: { tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 5 },
  quantidade,
  multiplicavel,
});

function cortesia(parcial: Partial<CortesiaParaLimites>): CortesiaParaLimites {
  return { id: "cortesia-1", cotas: null, recursos: null, validoAte: null, criadoEm: ONTEM, ...parcial };
}

describe("calcularEntitlements (SAASN-207)", () => {
  describe("base: plano pelo status da assinatura", () => {
    it("deve usar o plano contratado quando a assinatura estiver ATIVA", () => {
      const limites = calcularEntitlements(entrada());

      expect(limites).toEqual({
        status: "ATIVA",
        planoCodigo: "PLUS",
        cotas: COTAS_PLUS,
        recursos: { relatorios_completos: true },
        toleranciaAte: null,
      });
    });

    it("deve usar o plano GRATUITO quando o status for GRATUITO, mesmo que o planoId aponte para outro plano", () => {
      const limites = calcularEntitlements(entrada({ status: "GRATUITO" }));

      expect(limites.planoCodigo).toBe("GRATUITO");
      expect(limites.cotas).toEqual(COTAS_GRATUITAS);
      expect(limites.recursos).toEqual({ relatorios_completos: false });
    });

    it.each(["EM_TOLERANCIA", "CANCELAMENTO_AGENDADO"] as const)(
      "deve manter os benefícios em %s (plano contratado + add-ons, inclusive os que saem no fim do ciclo)",
      (status) => {
        const toleranciaAte = status === "EM_TOLERANCIA" ? AMANHA : null;

        const limites = calcularEntitlements(
          entrada({ status, toleranciaAte, adicionais: [pacoteProfissionais()] }),
        );

        expect(limites.planoCodigo).toBe("PLUS");
        expect(limites.cotas.max_profissionais_clinicos).toBe(2 + 5);
        expect(limites.recursos.relatorios_completos).toBe(true);
        expect(limites.toleranciaAte).toBe(toleranciaAte?.toISOString() ?? null);
      },
    );

    it("deve preencher toleranciaAte só quando a assinatura estiver EM_TOLERANCIA", () => {
      expect(calcularEntitlements(entrada({ status: "ATIVA", toleranciaAte: AMANHA })).toleranciaAte).toBeNull();
    });
  });

  describe("add-ons", () => {
    it("deve aplicar add-ons também no status GRATUITO", () => {
      const limites = calcularEntitlements(
        entrada({
          status: "GRATUITO",
          adicionais: [
            pacoteProfissionais(),
            { efeito: { tipo: "LIBERA_RECURSO", recurso: "relatorios_completos" }, quantidade: 1, multiplicavel: false },
          ],
        }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(1 + 5);
      expect(limites.recursos.relatorios_completos).toBe(true);
    });

    it("deve somar pacotes multiplicáveis (quantidade 2 de +5 → 1 + 10)", () => {
      const limites = calcularEntitlements(entrada({ status: "GRATUITO", adicionais: [pacoteProfissionais(2)] }));

      expect(limites.cotas.max_profissionais_clinicos).toBe(1 + 10);
    });

    it("deve contar uma vez só o adicional não multiplicável gravado com quantidade maior que 1", () => {
      const limites = calcularEntitlements(
        entrada({ status: "GRATUITO", adicionais: [pacoteProfissionais(3, false)] }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(1 + 5);
    });

    it.each([
      ["antes", [{ efeito: { tipo: "COTA_ILIMITADA", cota: "max_profissionais_clinicos" }, quantidade: 1, multiplicavel: false }, pacoteProfissionais()]],
      ["depois", [pacoteProfissionais(), { efeito: { tipo: "COTA_ILIMITADA", cota: "max_profissionais_clinicos" }, quantidade: 1, multiplicavel: false }]],
    ] as [string, AdicionalContratado[]][])(
      "deve tornar a cota ilimitada quando um add-on define null (ilimitado %s do pacote)",
      (_ordem, adicionais) => {
        const limites = calcularEntitlements(entrada({ adicionais }));

        expect(limites.cotas.max_profissionais_clinicos).toBeNull();
        expect(limites.cotas.max_secretarias).toBe(COTAS_PLUS.max_secretarias);
      },
    );

    it("deve manter ilimitada a cota que o plano já deixa ilimitada (null + número = null)", () => {
      const plano = { ...PLANO_PLUS, cotas: { ...COTAS_PLUS, max_profissionais_clinicos: null } };

      const limites = calcularEntitlements(entrada({ plano, adicionais: [pacoteProfissionais(2)] }));

      expect(limites.cotas.max_profissionais_clinicos).toBeNull();
    });

    it("deve ignorar o adicional cujo efeito é inválido no banco", () => {
      const limites = calcularEntitlements(
        entrada({ adicionais: [{ efeito: null, quantidade: 1, multiplicavel: true }] }),
      );

      expect(limites.cotas).toEqual(COTAS_PLUS);
    });
  });

  describe("cortesias", () => {
    it("deve aplicar cortesia vigente que aumenta o valor do plano", () => {
      const limites = calcularEntitlements(
        entrada({
          status: "GRATUITO",
          cortesias: [
            cortesia({
              cotas: { max_profissionais_clinicos: 3, max_questionarios: null },
              recursos: { relatorios_completos: true },
              validoAte: AMANHA,
            }),
          ],
        }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(3);
      expect(limites.cotas.max_questionarios).toBeNull();
      expect(limites.cotas.max_secretarias).toBe(COTAS_GRATUITAS.max_secretarias);
      expect(limites.recursos.relatorios_completos).toBe(true);
    });

    // Vale o maior entre o plano e a cortesia (decisão do Jeffson, SAASN-248).
    it.each([
      ["plano 5 e cortesia 4 → 5", 5, 4, 5],
      ["plano 2 e cortesia 10 → 10", 2, 10, 10],
      ["plano ilimitado e cortesia 10 → ilimitado", null, 10, null],
      ["plano 5 e cortesia ilimitada → ilimitado", 5, null, null],
      ["plano 5 e cortesia 0 → 5", 5, 0, 5],
    ])("deve valer o maior: %s", (_caso, doPlano, daCortesia, esperado) => {
      const plano: PlanoParaLimites = { ...PLANO_PLUS, cotas: { ...COTAS_PLUS, max_profissionais_clinicos: doPlano } };

      const limites = calcularEntitlements(
        entrada({ plano, cortesias: [cortesia({ cotas: { max_profissionais_clinicos: daCortesia } })] }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(esperado);
    });

    it("não deve desligar recurso do plano com a cortesia", () => {
      const limites = calcularEntitlements(entrada({ cortesias: [cortesia({ recursos: { relatorios_completos: false } })] }));

      expect(limites.recursos.relatorios_completos).toBe(true);
    });

    it("deve comparar o plano só com a cortesia mais recente, não com a maior delas", () => {
      const limites = calcularEntitlements(
        entrada({
          status: "GRATUITO",
          cortesias: [
            cortesia({ id: "antiga", cotas: { max_secretarias: 9 }, recursos: { relatorios_completos: true }, criadoEm: ONTEM }),
            cortesia({ id: "nova", cotas: { max_secretarias: 4 }, recursos: { relatorios_completos: false }, criadoEm: AGORA }),
          ],
        }),
      );

      expect(limites.cotas.max_secretarias).toBe(4);
      expect(limites.recursos.relatorios_completos).toBe(false);
    });

    it("deve somar o pacote pago por cima do plano quando ele é maior que a cortesia (plano 5, cortesia 4, pacote 5 → 10)", () => {
      const plano: PlanoParaLimites = { ...PLANO_PLUS, cotas: { ...COTAS_PLUS, max_profissionais_clinicos: 5 } };

      const limites = calcularEntitlements(
        entrada({
          plano,
          adicionais: [pacoteProfissionais()],
          cortesias: [cortesia({ cotas: { max_profissionais_clinicos: 4 } })],
        }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(10);
    });

    // A cortesia vale contra o PLANO; o que a clínica paga soma por cima (decisão do PR #48).
    it("deve manter o pacote pago somando por cima da cortesia (cortesia 4 + pacote 5 → 9)", () => {
      const limites = calcularEntitlements(
        entrada({
          adicionais: [pacoteProfissionais()],
          cortesias: [cortesia({ cotas: { max_profissionais_clinicos: 4 } })],
        }),
      );

      expect(limites.cotas.max_profissionais_clinicos).toBe(4 + 5);
    });

    it("deve manter ilimitada a cota de um adicional pago mesmo com cortesia numérica na mesma chave", () => {
      const limites = calcularEntitlements(
        entrada({
          adicionais: [{ efeito: { tipo: "COTA_ILIMITADA", cota: "max_questionarios" }, quantidade: 1, multiplicavel: false }],
          cortesias: [cortesia({ cotas: { max_questionarios: 20 } })],
        }),
      );

      expect(limites.cotas.max_questionarios).toBeNull();
    });

    it("deve manter ligado o recurso de um adicional pago mesmo com cortesia que o desliga", () => {
      const limites = calcularEntitlements(
        entrada({
          adicionais: [{ efeito: { tipo: "LIBERA_RECURSO", recurso: "relatorios_completos" }, quantidade: 1, multiplicavel: false }],
          cortesias: [cortesia({ recursos: { relatorios_completos: false } })],
        }),
      );

      expect(limites.recursos.relatorios_completos).toBe(true);
    });

    it("deve tratar cortesia com validoAte nulo como indeterminada", () => {
      const limites = calcularEntitlements(
        entrada({ status: "GRATUITO", cortesias: [cortesia({ recursos: { relatorios_completos: true } })] }),
      );

      expect(limites.recursos.relatorios_completos).toBe(true);
    });

    it.each([
      ["no passado", ONTEM],
      ["exatamente agora", AGORA],
    ])("deve ignorar cortesia com validoAte %s", (_caso, validoAte) => {
      const limites = calcularEntitlements(
        entrada({ cortesias: [cortesia({ cotas: { max_secretarias: 50 }, validoAte })] }),
      );

      expect(limites.cotas.max_secretarias).toBe(COTAS_PLUS.max_secretarias);
    });

    it("deve fazer a cortesia mais recente vencer na mesma chave, qualquer que seja a ordem recebida", () => {
      const limites = calcularEntitlements(
        entrada({
          cortesias: [
            cortesia({ cotas: { max_secretarias: 9 }, criadoEm: AGORA }),
            cortesia({ cotas: { max_secretarias: 4, max_questionarios: 7 }, criadoEm: ONTEM }),
          ],
        }),
      );

      expect(limites.cotas.max_secretarias).toBe(9);
      expect(limites.cotas.max_questionarios).toBe(7);
    });

    it("deve desempatar pelo id as cortesias criadas no mesmo instante, qualquer que seja a ordem recebida", () => {
      const a = cortesia({ id: "a", cotas: { max_secretarias: 6 }, criadoEm: AGORA });
      const b = cortesia({ id: "b", cotas: { max_secretarias: 8 }, criadoEm: AGORA });

      expect(calcularEntitlements(entrada({ cortesias: [a, b] })).cotas.max_secretarias).toBe(8);
      expect(calcularEntitlements(entrada({ cortesias: [b, a] })).cotas.max_secretarias).toBe(8);
    });
  });

  describe("falha fechada", () => {
    it("deve cair no plano GRATUITO do banco quando o JSON do plano contratado for inválido", () => {
      const planoInvalido: PlanoParaLimites = { codigo: "PLUS", cotas: {}, recursos: {} };

      const limites = calcularEntitlements(entrada({ plano: planoInvalido }));

      expect(limites.cotas).toEqual(COTAS_GRATUITAS);
      expect(limites.recursos).toEqual({ relatorios_completos: false });
    });

    it("deve responder como GRATUITO quando a clínica não tiver plano (sem assinatura)", () => {
      const limites = calcularEntitlements(entrada({ plano: null, status: "GRATUITO" }));

      expect(limites.planoCodigo).toBe("GRATUITO");
      expect(limites.cotas).toEqual(COTAS_GRATUITAS);
    });

    it("deve cair no Gratuito só na chave que faltar no plano contratado, mantendo as demais", () => {
      const { max_alimentos_custom: _ausente, ...cotasSemUmaChave } = COTAS_PLUS;
      const plano: PlanoParaLimites = { codigo: "PLUS", cotas: cotasSemUmaChave, recursos: {} };

      const limites = calcularEntitlements(entrada({ plano }));

      expect(limites.planoCodigo).toBe("PLUS");
      expect(limites.cotas).toEqual({ ...COTAS_PLUS, max_alimentos_custom: COTAS_GRATUITAS.max_alimentos_custom });
      expect(limites.recursos).toEqual({ relatorios_completos: false });
    });

    it("deve manter null (ilimitado) do plano como valor válido, sem cair no Gratuito", () => {
      const plano: PlanoParaLimites = { codigo: "PRO", cotas: { ...COTAS_PLUS, max_questionarios: null }, recursos: {} };

      expect(calcularEntitlements(entrada({ plano })).cotas.max_questionarios).toBeNull();
    });

    it("deve cair nas cotas gratuitas quando uma chave não existir em lugar nenhum", () => {
      const ilegivel: PlanoParaLimites = { codigo: "GRATUITO", cotas: {}, recursos: {} };

      const limites = calcularEntitlements(
        entrada({ plano: { ...ilegivel, codigo: "PRO" }, planoGratuito: ilegivel }),
      );

      expect(limites.cotas).toEqual(COTAS_GRATUITAS);
      expect(limites.recursos).toEqual({ relatorios_completos: false });
    });

    it("não deve alterar os objetos recebidos nem COTAS_GRATUITAS", () => {
      const cotasAntes = { ...COTAS_PLUS };

      calcularEntitlements(entrada({ adicionais: [pacoteProfissionais()], planoGratuito: null, plano: null, status: "GRATUITO" }));
      calcularEntitlements(entrada({ adicionais: [pacoteProfissionais()] }));

      expect(COTAS_PLUS).toEqual(cotasAntes);
      expect(COTAS_GRATUITAS.max_profissionais_clinicos).toBe(1);
    });
  });
});

describe("segundosDeValidadeDoCache (SAASN-207)", () => {
  it("deve usar a validade máxima (300s) sem cortesia com data", () => {
    expect(VALIDADE_MAXIMA_CACHE_SEGUNDOS).toBe(300);
    expect(segundosDeValidadeDoCache([cortesia({ validoAte: null })], AGORA)).toBe(300);
  });

  it("deve expirar o cache quando vencer a cortesia vigente mais próxima", () => {
    const emDoisMinutos = new Date(AGORA.getTime() + 120_000);
    const emUmMinuto = new Date(AGORA.getTime() + 60_000);

    expect(
      segundosDeValidadeDoCache([cortesia({ validoAte: emDoisMinutos }), cortesia({ validoAte: emUmMinuto })], AGORA),
    ).toBe(60);
  });

  it("deve ignorar cortesias vencidas e nunca devolver menos de 1 segundo", () => {
    expect(segundosDeValidadeDoCache([cortesia({ validoAte: ONTEM })], AGORA)).toBe(300);
    expect(segundosDeValidadeDoCache([cortesia({ validoAte: new Date(AGORA.getTime() + 200) })], AGORA)).toBe(1);
  });
});
