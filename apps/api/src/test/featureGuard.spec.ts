import { describe, it, expect, vi, beforeEach } from "vitest";
import { COTAS_GRATUITAS, type LimitesClinica } from "@nutricao/shared";
import { featureGuard } from "../shared/middlewares/featureGuard";
import { AppError } from "../shared/middlewares/errorHandler";
import { obterEntitlements } from "../modules/assinaturas/infra/entitlements.service";

vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({
  obterEntitlements: vi.fn(),
}));

const CLINICA = "clinica-1";

function limites(relatoriosCompletos: boolean): LimitesClinica {
  return {
    status: "ATIVA",
    planoCodigo: "PLUS",
    cotas: { ...COTAS_GRATUITAS },
    recursos: { relatorios_completos: relatoriosCompletos },
    toleranciaAte: null,
  };
}

async function run(user?: { clinicaId: string; perfil: string; tipoClinica: "AUTONOMO" | "CLINICA" }) {
  const next = vi.fn();
  const req: any = { user, body: { clinicaId: "outra-clinica" } };
  let error: unknown;
  try {
    await featureGuard("relatorios_completos")(req, {} as any, next);
  } catch (err) {
    error = err;
  }
  return { next, error };
}

const PROPRIETARIO = { clinicaId: CLINICA, perfil: "PROPRIETARIO", tipoClinica: "CLINICA" as const };

describe("featureGuard (SAASN-208)", () => {
  beforeEach(() => {
    vi.mocked(obterEntitlements).mockReset();
  });

  it("featureGuard deve chamar next quando a feature estiver ligada", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue(limites(true));

    const { next, error } = await run(PROPRIETARIO);

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });

  it("featureGuard deve responder 402 FEATURE_LOCKED quando desligada", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue(limites(false));

    const { next, error } = await run(PROPRIETARIO);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).statusCode).toBe(402);
    expect((error as AppError).codigo).toBe("FEATURE_LOCKED");
    expect(next).not.toHaveBeenCalled();
  });

  it("deve consultar os limites da clínica da sessão, nunca a do payload", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue(limites(true));

    await run(PROPRIETARIO);

    expect(obterEntitlements).toHaveBeenCalledWith(CLINICA);
  });

  it("deve bloquear também o modo AUTONOMO: o plano vale para todos os modos", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue(limites(false));

    const { error } = await run({ ...PROPRIETARIO, tipoClinica: "AUTONOMO" });

    expect((error as AppError).codigo).toBe("FEATURE_LOCKED");
  });

  it("deve responder 401 sem sessão, sem consultar os limites", async () => {
    const { next, error } = await run(undefined);

    expect((error as AppError).statusCode).toBe(401);
    expect(obterEntitlements).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("deve falhar fechado quando o recurso não vier nos limites", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue({ ...limites(true), recursos: {} } as never);

    const { error } = await run(PROPRIETARIO);

    expect((error as AppError).codigo).toBe("FEATURE_LOCKED");
  });
});
