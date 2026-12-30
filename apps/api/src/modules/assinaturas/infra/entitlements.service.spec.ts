import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { CHAVES_COTA, COTAS_GRATUITAS, type LimitesClinica } from "@nutricao/shared";
import { mockDeep } from "vitest-mock-extended";
import type { PrismaClient } from "../../../../prisma/generated/client";
import type { Prisma } from "@/shared/providers/prisma";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { comoTransacaoTravada } from "@/test/transacao-travada";
import { redisDel, redisGet, redisSetComValidade } from "@/shared/providers/redis";
import {
  invalidarEntitlements,
  invalidarEntitlementsDeVarias,
  lerEntitlementsNaTransacao,
  obterEntitlements,
} from "./entitlements.service";

vi.mock("@/shared/providers/redis", () => ({
  redisGet: vi.fn(),
  redisSetComValidade: vi.fn(),
  redisDel: vi.fn(),
}));

const CLINICA = "clinica-1";
const CHAVE = `entitlements:${CLINICA}`;
const AGORA = new Date("2026-12-17T12:00:00.000Z");

const COTAS_PLUS = {
  max_profissionais_clinicos: 2,
  max_secretarias: 1,
  max_templates_plano: 10,
  max_questionarios: 5,
  max_alimentos_custom: 100,
};
const PLANO_GRATUITO_DB = {
  codigo: "GRATUITO",
  cotasJson: { ...COTAS_GRATUITAS },
  recursosJson: { relatorios_completos: false },
};

function assinaturaDb(parcial: Record<string, unknown> = {}) {
  return {
    id: "assinatura-1",
    status: "ATIVA",
    toleranciaAte: null,
    plano: { codigo: "PLUS", cotasJson: COTAS_PLUS, recursosJson: { relatorios_completos: true } },
    adicionais: [
      {
        quantidade: 2,
        adicional: {
          multiplicavel: true,
          efeitoJson: { tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 },
        },
      },
    ],
    ...parcial,
  };
}

/** Adicionais da assinatura simulada: o service os lê à parte (`assinaturaAdicional`, SAASN-231). */
function adicionaisDe(assinatura: unknown) {
  return ((assinatura as { adicionais?: unknown[] } | null)?.adicionais ?? []) as never;
}

/** Banco simulado: assinatura da clínica, plano GRATUITO do catálogo e cortesias vigentes. */
function banco(assinatura: unknown, cortesias: unknown[] = []) {
  prismaMock.assinaturaClinica.findUnique.mockResolvedValue(assinatura as never);
  prismaMock.assinaturaAdicional.findMany.mockResolvedValue(adicionaisDe(assinatura));
  prismaMock.plano.findUnique.mockResolvedValue(PLANO_GRATUITO_DB as never);
  prismaMock.cortesiaClinica.findMany.mockResolvedValue(cortesias as never);
}

const LIMITES_PLUS: LimitesClinica = {
  status: "ATIVA",
  planoCodigo: "PLUS",
  cotas: { ...COTAS_PLUS, max_secretarias: 1 + 10 },
  recursos: { relatorios_completos: true },
  toleranciaAte: null,
};

describe("entitlements.service (SAASN-207)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(AGORA);
    vi.mocked(redisGet).mockResolvedValue(null);
    vi.mocked(redisSetComValidade).mockResolvedValue(true);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("obterEntitlements", () => {
    it("obterEntitlements deve usar o cache quando existir e consultar o banco só no miss", async () => {
      vi.mocked(redisGet).mockResolvedValueOnce(JSON.stringify(LIMITES_PLUS));

      await expect(obterEntitlements(CLINICA)).resolves.toEqual(LIMITES_PLUS);
      expect(redisGet).toHaveBeenCalledWith(CHAVE);
      expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.cortesiaClinica.findMany).not.toHaveBeenCalled();

      banco(assinaturaDb());
      await expect(obterEntitlements(CLINICA)).resolves.toEqual(LIMITES_PLUS);
      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledOnce();
    });

    it("deve calcular no miss e gravar no cache com a validade máxima de 300s", async () => {
      banco(assinaturaDb());

      const limites = await obterEntitlements(CLINICA);

      expect(limites).toEqual(LIMITES_PLUS);
      expect(redisSetComValidade).toHaveBeenCalledWith(CHAVE, JSON.stringify(LIMITES_PLUS), 300);
    });

    it("obterEntitlements deve filtrar assinatura e cortesias por clinicaId", async () => {
      banco(assinaturaDb());

      await obterEntitlements(CLINICA);

      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clinicaId: CLINICA } }),
      );
      expect(prismaMock.cortesiaClinica.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clinicaId: CLINICA, OR: [{ validoAte: null }, { validoAte: { gt: AGORA } }] },
        }),
      );
      expect(prismaMock.plano.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { codigo: "GRATUITO" } }),
      );
    });

    it("deve aplicar a cortesia vigente e encurtar a validade do cache até ela vencer", async () => {
      const validoAte = new Date(AGORA.getTime() + 90_000);
      banco(assinaturaDb(), [
        { id: "c1", cotasJson: { max_questionarios: null }, recursosJson: null, validoAte, criadoEm: AGORA },
      ]);

      const limites = await obterEntitlements(CLINICA);

      expect(limites.cotas.max_questionarios).toBeNull();
      expect(redisSetComValidade).toHaveBeenCalledWith(CHAVE, JSON.stringify(limites), 90);
    });

    it("deve responder como GRATUITO e logar aviso quando a clínica não tiver assinatura", async () => {
      banco(null);

      const limites = await obterEntitlements(CLINICA);

      expect(limites).toEqual({
        status: "GRATUITO",
        planoCodigo: "GRATUITO",
        cotas: COTAS_GRATUITAS,
        recursos: { relatorios_completos: false },
        toleranciaAte: null,
      });
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(CLINICA));
    });

    it("não deve derrubar a requisição com JSON inválido no plano: loga e cai no gratuito", async () => {
      banco(
        assinaturaDb({
          plano: { codigo: "PLUS", cotasJson: { max_secretarias: "muitas" }, recursosJson: { desconhecido: true } },
          adicionais: [],
        }),
      );

      const limites = await obterEntitlements(CLINICA);

      expect(limites.cotas).toEqual(COTAS_GRATUITAS);
      expect(limites.recursos).toEqual({ relatorios_completos: false });
      expect(console.error).toHaveBeenCalled();
    });

    it("deve aproveitar as chaves válidas do plano e cair no Gratuito só na chave inválida ou ausente", async () => {
      const { max_alimentos_custom: _ausente, ...cotasSemUmaChave } = COTAS_PLUS;
      banco(
        assinaturaDb({
          plano: {
            codigo: "PLUS",
            // Chave nova de uma migration que este código ainda não conhece + uma chave inválida.
            cotasJson: { ...cotasSemUmaChave, max_questionarios: "muitos", max_chave_futura: 3 },
            recursosJson: { relatorios_completos: true, recurso_futuro: true },
          },
          adicionais: [],
        }),
      );

      const limites = await obterEntitlements(CLINICA);

      expect(limites.planoCodigo).toBe("PLUS");
      expect(limites.cotas).toEqual({
        ...COTAS_PLUS,
        max_questionarios: COTAS_GRATUITAS.max_questionarios,
        max_alimentos_custom: COTAS_GRATUITAS.max_alimentos_custom,
      });
      expect(limites.recursos).toEqual({ relatorios_completos: true });
      expect(console.error).toHaveBeenCalled();
    });

    it("deve aproveitar as chaves válidas da cortesia e ignorar só a inválida", async () => {
      banco(assinaturaDb({ adicionais: [] }), [
        { id: "c1", cotasJson: { max_questionarios: 50, max_secretarias: -1 }, recursosJson: null, validoAte: null, criadoEm: AGORA },
      ]);

      const limites = await obterEntitlements(CLINICA);

      expect(limites.cotas.max_questionarios).toBe(50);
      expect(limites.cotas.max_secretarias).toBe(COTAS_PLUS.max_secretarias);
    });

    it("deve ordenar as cortesias por criadoEm e desempatar pelo id", async () => {
      banco(assinaturaDb());

      await obterEntitlements(CLINICA);

      expect(prismaMock.cortesiaClinica.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: [{ criadoEm: "asc" }, { id: "asc" }] }),
      );
    });

    it("deve ignorar adicional e cortesia com JSON inválido, logando o problema", async () => {
      banco(
        assinaturaDb({
          adicionais: [{ quantidade: 1, adicional: { multiplicavel: false, efeitoJson: { tipo: "DESCONHECIDO" } } }],
        }),
        [{ id: "c1", cotasJson: { max_secretarias: -1 }, recursosJson: { relatorios_completos: "sim" }, validoAte: null, criadoEm: AGORA }],
      );

      const limites = await obterEntitlements(CLINICA);

      expect(limites.cotas).toEqual(COTAS_PLUS);
      expect(limites.recursos).toEqual({ relatorios_completos: true });
      expect(console.error).toHaveBeenCalledTimes(3);
    });

    it("deve recalcular quando o valor em cache estiver corrompido", async () => {
      vi.mocked(redisGet).mockResolvedValueOnce("{nao-e-json");
      banco(assinaturaDb());

      await expect(obterEntitlements(CLINICA)).resolves.toEqual(LIMITES_PLUS);
      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledOnce();
    });

    const { max_alimentos_custom: _removida, ...cotasSemUmaChave } = COTAS_GRATUITAS;

    it.each([
      [
        "gravado por versão anterior, sem uma chave de cota",
        JSON.stringify({ ...LIMITES_PLUS, cotas: cotasSemUmaChave }),
      ],
      ["sem uma chave de recurso", JSON.stringify({ ...LIMITES_PLUS, recursos: {} })],
      ["com status desconhecido", JSON.stringify({ ...LIMITES_PLUS, status: "SUSPENSA" })],
      ["objeto vazio", "{}"],
      ["número", "1"],
    ])("deve recalcular quando o cache for JSON válido mas não for LimitesClinica (%s)", async (_caso, bruto) => {
      vi.mocked(redisGet).mockResolvedValueOnce(bruto);
      banco(assinaturaDb());

      const limites = await obterEntitlements(CLINICA);

      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledOnce();
      expect(Object.keys(limites.cotas).sort()).toEqual(Object.values(CHAVES_COTA).sort());
      expect(limites).toEqual(LIMITES_PLUS);
    });

    it("deve aceitar do cache o LimitesClinica completo em EM_TOLERANCIA (toleranciaAte em ISO)", async () => {
      const emTolerancia = { ...LIMITES_PLUS, status: "EM_TOLERANCIA", toleranciaAte: AGORA.toISOString() };
      vi.mocked(redisGet).mockResolvedValueOnce(JSON.stringify(emTolerancia));

      await expect(obterEntitlements(CLINICA)).resolves.toEqual(emTolerancia);
      expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
    });

    it("deve calcular sempre quando não houver Redis (testes/dev)", async () => {
      vi.mocked(redisSetComValidade).mockResolvedValue(false);
      banco(assinaturaDb());

      await obterEntitlements(CLINICA);
      await obterEntitlements(CLINICA);

      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe("lerEntitlementsNaTransacao (SAASN-208)", () => {
    it("deve calcular pela transação recebida, sem ler nem gravar o cache", async () => {
      const tx = mockDeep<PrismaClient>();
      tx.assinaturaClinica.findUnique.mockResolvedValue(assinaturaDb() as never);
      tx.assinaturaAdicional.findMany.mockResolvedValue(adicionaisDe(assinaturaDb()));
      tx.plano.findUnique.mockResolvedValue(PLANO_GRATUITO_DB as never);
      tx.cortesiaClinica.findMany.mockResolvedValue([] as never);
      vi.mocked(redisGet).mockResolvedValue(JSON.stringify({ ...LIMITES_PLUS, planoCodigo: "PRO" }));

      await expect(lerEntitlementsNaTransacao(comoTransacaoTravada(tx, CLINICA), CLINICA)).resolves.toEqual(LIMITES_PLUS);

      expect(tx.assinaturaClinica.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clinicaId: CLINICA } }),
      );
      expect(tx.cortesiaClinica.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ clinicaId: CLINICA }) }),
      );
      expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
      expect(redisGet).not.toHaveBeenCalled();
      expect(redisSetComValidade).not.toHaveBeenCalled();
    });

    it("deve fazer uma leitura por vez na transação, que usa uma única conexão (SAASN-231)", async () => {
      const tx = mockDeep<PrismaClient>();
      let emAndamento = 0;
      let maximoSimultaneo = 0;
      /** Leitura que só termina num tick seguinte, como uma query de verdade na conexão. */
      const leitura = <T>(valor: T) => async () => {
        emAndamento += 1;
        maximoSimultaneo = Math.max(maximoSimultaneo, emAndamento);
        await new Promise((resolve) => setTimeout(resolve, 0));
        emAndamento -= 1;
        return valor;
      };
      tx.assinaturaClinica.findUnique.mockImplementation(leitura(assinaturaDb()) as never);
      tx.assinaturaAdicional.findMany.mockImplementation(leitura(adicionaisDe(assinaturaDb())) as never);
      tx.plano.findUnique.mockImplementation(leitura(PLANO_GRATUITO_DB) as never);
      tx.cortesiaClinica.findMany.mockImplementation(leitura([]) as never);

      await expect(lerEntitlementsNaTransacao(comoTransacaoTravada(tx, CLINICA), CLINICA)).resolves.toEqual(LIMITES_PLUS);

      expect(tx.assinaturaClinica.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.assinaturaAdicional.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { assinaturaId: "assinatura-1" } }),
      );
      expect(tx.plano.findUnique).toHaveBeenCalledTimes(1);
      expect(tx.cortesiaClinica.findMany).toHaveBeenCalledTimes(1);
      expect(maximoSimultaneo).toBe(1);
    });
  });

  describe("lerEntitlementsNaTransacao: plano anterior a uma edição do catálogo (SAASN-256)", () => {
    const comCota = (codigo: string, max_secretarias: number) => ({
      codigo,
      cotasJson: { ...COTAS_PLUS, max_secretarias },
      recursosJson: {},
    });
    const secretarias = async (assinatura: Record<string, unknown> | null, anterior: ReturnType<typeof comCota>) => {
      const tx = mockDeep<PrismaClient>();
      tx.assinaturaClinica.findUnique.mockResolvedValue(assinatura as never);
      tx.assinaturaAdicional.findMany.mockResolvedValue([] as never);
      tx.plano.findUnique.mockResolvedValue(comCota("GRATUITO", 2) as never);
      tx.cortesiaClinica.findMany.mockResolvedValue([] as never);
      return (await lerEntitlementsNaTransacao(comoTransacaoTravada(tx, CLINICA), CLINICA, anterior)).cotas.max_secretarias;
    };
    const noPlus = () => assinaturaDb({ status: "ATIVA", plano: comCota("PLUS", 7) });

    it("deve calcular com o plano anterior no lugar do gravado, também quando é o Gratuito", async () => {
      expect(await secretarias(noPlus(), comCota("PLUS", 3))).toBe(3);
      expect(await secretarias(null, comCota("GRATUITO", 1))).toBe(1);
    });

    it("deve ignorar o plano anterior se a clínica já está em outro plano", async () => {
      expect(await secretarias(noPlus(), comCota("PRO", 3))).toBe(7);
    });
  });

  describe("lerEntitlementsNaTransacao: clínica da trava (SAASN-225)", () => {
    it("deve recusar ler os limites de outra clínica num tx que travou outra, sem consultar o banco", async () => {
      const tx = mockDeep<PrismaClient>();

      await expect(lerEntitlementsNaTransacao(comoTransacaoTravada(tx, "clinica-a"), "clinica-b")).rejects.toThrow(
        /operação é na clínica clinica-b, mas a transação travou clinica-a/,
      );
      expect(tx.assinaturaClinica.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("lerEntitlementsNaTransacao: tipo (SAASN-225)", () => {
    it("não deve compilar com o tx de um $transaction comum, sem a trava da clínica", () => {
      const txComum = mockDeep<PrismaClient>() as unknown as Prisma.TransactionClient;
      // @ts-expect-error -- só a TransacaoTravada do comTravaDaClinica é aceita
      const chamar = () => lerEntitlementsNaTransacao(txComum, CLINICA);
      expect(chamar).toBeTypeOf("function");
    });
  });

  describe("invalidarEntitlements", () => {
    it("deve apagar a chave de cache da clínica", async () => {
      await invalidarEntitlements(CLINICA);

      expect(redisDel).toHaveBeenCalledWith(CHAVE);
    });
  });

  describe("invalidarEntitlementsDeVarias (SAASN-246)", () => {
    it("deve apagar o cache de cada clínica, também além de um lote", async () => {
      const ids = Array.from({ length: 450 }, (_, i) => `clinica-${i}`);
      vi.mocked(redisDel).mockClear();

      await invalidarEntitlementsDeVarias(ids);

      expect(vi.mocked(redisDel).mock.calls.map(([chave]) => chave)).toEqual(ids.map((id) => `entitlements:${id}`));
    });
  });
});
