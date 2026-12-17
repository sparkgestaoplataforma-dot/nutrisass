import { describe, it, expect, vi, beforeEach } from "vitest";
import { CHAVES_COTA, COTAS_GRATUITAS, type LimitesClinica } from "@nutricao/shared";
import { mockDeep, mockReset } from "vitest-mock-extended";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { AppError } from "@/shared/middlewares/errorHandler";
import { lerEntitlementsNaTransacao, obterEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import { assertQuota } from "./assert-quota";

vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({
  lerEntitlementsNaTransacao: vi.fn(),
  obterEntitlements: vi.fn(),
}));

const CLINICA = "clinica-1";
/** `tx` próprio, separado do `prisma` global mockado: um acesso fora da transação não passa despercebido. */
const txMock = mockDeep<PrismaClient>();
const tx = txMock as never;

function limites(cotas: Partial<LimitesClinica["cotas"]> = {}): LimitesClinica {
  return {
    status: "ATIVA",
    planoCodigo: "PLUS",
    cotas: { ...COTAS_GRATUITAS, ...cotas },
    recursos: { relatorios_completos: true },
    toleranciaAte: null,
  };
}

async function erroDe(promessa: Promise<unknown>): Promise<AppError> {
  const erro = await promessa.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(erro).toBeInstanceOf(AppError);
  return erro as AppError;
}

describe("assertQuota (SAASN-208)", () => {
  beforeEach(() => {
    mockReset(txMock);
    vi.mocked(lerEntitlementsNaTransacao).mockReset();
    vi.mocked(obterEntitlements).mockReset();
    txMock.$queryRaw.mockResolvedValue([] as never);
  });

  it("assertQuota deve passar abaixo do limite e quando o limite for null", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_questionarios: 5 }));
    txMock.questionario.count.mockResolvedValue(4);
    await expect(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).resolves.toBeUndefined();

    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_questionarios: null }));
    txMock.questionario.count.mockResolvedValue(10_000);
    await expect(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).resolves.toBeUndefined();
  });

  it("não deve contar o uso quando a cota for ilimitada", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_alimentos_custom: null }));

    await assertQuota(tx, CLINICA, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);

    expect(txMock.alimento.count).not.toHaveBeenCalled();
  });

  it("assertQuota deve lançar 402 QUOTA_EXCEEDED ao atingir o limite", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_templates_plano: 2 }));
    txMock.planoAlimentar.count.mockResolvedValue(2);

    const erro = await erroDe(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_TEMPLATES_PLANO));

    expect(erro.statusCode).toBe(402);
    expect(erro.codigo).toBe("QUOTA_EXCEEDED");
    expect(erro.message).toMatch(/2/);
  });

  it("deve bloquear já a primeira criação quando o limite for 0", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_secretarias: 0 }));
    txMock.clinicaUsuario.count.mockResolvedValue(0);

    const erro = await erroDe(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS));

    expect(erro.codigo).toBe("QUOTA_EXCEEDED");
  });

  it("deve continuar bloqueando quem já está acima da cota (downgrade)", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_profissionais_clinicos: 1 }));
    txMock.clinicaUsuario.count.mockResolvedValue(3);

    const erro = await erroDe(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS));

    expect(erro.codigo).toBe("QUOTA_EXCEEDED");
  });

  it("clínica Gratuita só com o questionário padrão do onboarding ainda cria 1 questionário próprio", async () => {
    // Decisão do PR #49: o padrão ocupa a cota e o Gratuito tem 2 (o padrão + 1 próprio).
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue({ ...limites(), status: "GRATUITO", planoCodigo: "GRATUITO" });

    txMock.questionario.count.mockResolvedValue(1);
    await expect(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).resolves.toBeUndefined();

    txMock.questionario.count.mockResolvedValue(2);
    const erro = await erroDe(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS));
    expect(erro.codigo).toBe("QUOTA_EXCEEDED");
  });

  it("assertQuota deve considerar o incremento (troca de perfil conta +1 no destino)", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_profissionais_clinicos: 3 }));
    txMock.clinicaUsuario.count.mockResolvedValue(2);

    await expect(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS, 1)).resolves.toBeUndefined();

    const erro = await erroDe(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS, 2));
    expect(erro.codigo).toBe("QUOTA_EXCEEDED");
  });

  it("deve recusar incremento que não seja inteiro positivo, sem consultar nada", async () => {
    for (const incremento of [0, -1, 1.5, Number.NaN]) {
      await expect(assertQuota(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS, incremento)).rejects.toThrow(/incremento/i);
    }
    expect(txMock.$queryRaw).not.toHaveBeenCalled();
    expect(lerEntitlementsNaTransacao).not.toHaveBeenCalled();
  });

  it("assertQuota deve travar a clínica antes de contar", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_secretarias: 5 }));
    txMock.clinicaUsuario.count.mockResolvedValue(1);

    await assertQuota(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);

    const trava = txMock.$queryRaw.mock.invocationCallOrder[0];
    expect(trava).toBeDefined();
    expect(trava).toBeLessThan(vi.mocked(lerEntitlementsNaTransacao).mock.invocationCallOrder[0]);
    expect(trava).toBeLessThan(txMock.clinicaUsuario.count.mock.invocationCallOrder[0]);
    expect(txMock.$queryRaw.mock.calls[0]).toContain(CLINICA);
  });

  it("deve ler os limites pela transação, depois da trava e sem cache", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_secretarias: 5 }));
    txMock.clinicaUsuario.count.mockResolvedValue(1);

    await assertQuota(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);

    expect(lerEntitlementsNaTransacao).toHaveBeenCalledWith(tx, CLINICA);
    expect(obterEntitlements).not.toHaveBeenCalled();
  });

  it("deve contar o uso só na clínica informada", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_alimentos_custom: 10 }));
    txMock.alimento.count.mockResolvedValue(3);

    await assertQuota(tx, CLINICA, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);

    expect(txMock.alimento.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, ativo: true } });
  });
});
