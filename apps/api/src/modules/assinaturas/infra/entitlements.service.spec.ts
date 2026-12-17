import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { COTAS_GRATUITAS, type LimitesClinica } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { redisDel, redisGet, redisSetComValidade } from "@/shared/providers/redis";
import { invalidarEntitlements, obterEntitlements } from "./entitlements.service";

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

/** Banco simulado: assinatura da clínica, plano GRATUITO do catálogo e cortesias vigentes. */
function banco(assinatura: unknown, cortesias: unknown[] = []) {
  prismaMock.assinaturaClinica.findUnique.mockResolvedValue(assinatura as never);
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
        { cotasJson: { max_questionarios: null }, recursosJson: null, validoAte, criadoEm: AGORA },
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

    it("deve ignorar adicional e cortesia com JSON inválido, logando o problema", async () => {
      banco(
        assinaturaDb({
          adicionais: [{ quantidade: 1, adicional: { multiplicavel: false, efeitoJson: { tipo: "DESCONHECIDO" } } }],
        }),
        [{ cotasJson: { max_secretarias: -1 }, recursosJson: { relatorios_completos: "sim" }, validoAte: null, criadoEm: AGORA }],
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

    it("deve calcular sempre quando não houver Redis (testes/dev)", async () => {
      vi.mocked(redisSetComValidade).mockResolvedValue(false);
      banco(assinaturaDb());

      await obterEntitlements(CLINICA);
      await obterEntitlements(CLINICA);

      expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledTimes(2);
    });
  });

  describe("invalidarEntitlements", () => {
    it("deve apagar a chave de cache da clínica", async () => {
      await invalidarEntitlements(CLINICA);

      expect(redisDel).toHaveBeenCalledWith(CHAVE);
    });
  });
});
