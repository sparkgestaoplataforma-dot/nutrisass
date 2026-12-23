import { describe, it, expect, vi, beforeEach } from "vitest";
import { CHAVES_COTA, COTAS_GRATUITAS, type LimitesClinica } from "@nutricao/shared";
import { mockDeep, mockReset } from "vitest-mock-extended";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { AppError } from "@/shared/middlewares/errorHandler";
import { lerEntitlementsNaTransacao, obterEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { comoTransacaoTravada } from "@/test/transacao-travada";
import { assertQuota } from "./assert-quota";

vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({
  lerEntitlementsNaTransacao: vi.fn(),
  obterEntitlements: vi.fn(),
}));

const CLINICA = "clinica-1";
/** `tx` próprio, separado do `prisma` global mockado: um acesso fora da transação não passa despercebido. */
const txMock = mockDeep<PrismaClient>();
const tx = comoTransacaoTravada(txMock, CLINICA);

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
  });

  it("deve recusar clinicaId diferente do travado, sem ler limites nem contar (SAASN-225)", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_questionarios: 5 }));

    await expect(assertQuota(tx, "outra-clinica", CHAVES_COTA.MAX_QUESTIONARIOS)).rejects.toThrow(
      /operação é na clínica outra-clinica, mas a transação travou clinica-1/,
    );
    expect(lerEntitlementsNaTransacao).not.toHaveBeenCalled();
    expect(txMock.questionario.count).not.toHaveBeenCalled();
  });

  it("deve recusar tx que não veio do comTravaDaClinica, mesmo forçando o tipo (SAASN-225)", async () => {
    const semTrava = mockDeep<PrismaClient>() as unknown as Parameters<typeof assertQuota>[0];

    await expect(assertQuota(semTrava, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).rejects.toThrow(
      /a transação travou nenhuma clínica/,
    );
    expect(lerEntitlementsNaTransacao).not.toHaveBeenCalled();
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

  it("não deve travar de novo: a trava já foi feita pelo comTravaDaClinica (SAASN-219)", async () => {
    vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue(limites({ max_secretarias: 5 }));
    txMock.clinicaUsuario.count.mockResolvedValue(1);

    await assertQuota(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);

    expect(txMock.$queryRaw).not.toHaveBeenCalled();
  });

  it("só deve aceitar o tx do comTravaDaClinica (verificado pelo tsc no npm run lint)", () => {
    // Nunca executado: o que vale são as checagens de tipo abaixo.
    const _checagensDeTipo = async () => {
      // @ts-expect-error o prisma global roda a contagem em autocommit, sem trava
      await assertQuota(prisma, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);
      await prisma.$transaction(async (txComum) => {
        // @ts-expect-error tx de $transaction sem a trava da clínica
        await assertQuota(txComum, CLINICA, CHAVES_COTA.MAX_SECRETARIAS);
      });
      await comTravaDaClinica(CLINICA, (txTravado) => assertQuota(txTravado, CLINICA, CHAVES_COTA.MAX_SECRETARIAS));
    };
    expect(_checagensDeTipo).toBeTypeOf("function");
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

    expect(txMock.alimento.count).toHaveBeenCalledTimes(1);
    expect(txMock.alimento.count.mock.calls[0]![0]?.where).toMatchObject({ clinicaId: CLINICA });
  });
});
