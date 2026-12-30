import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { variaveisAusentesDoJob } from "@/config/validar-env-job";
import { executarRotinaDeAdaptacao } from "@/modules/assinaturas/infra/rotina-adaptacao.service";

/** Ponto de entrada do job diário (SAASN-256): código de saída e conexões fechadas. */
const redis = vi.hoisted(() => ({ disconnect: vi.fn() }));
vi.mock("@/shared/providers/redis", () => ({ redis }));
vi.mock("@/config/validar-env-job", () => ({ variaveisAusentesDoJob: vi.fn() }));
vi.mock("@/modules/assinaturas/infra/rotina-adaptacao.service", () => ({ executarRotinaDeAdaptacao: vi.fn() }));

const rodar = async () => {
  vi.resetModules();
  await import("./periodo-adaptacao.job");
  return process.exitCode;
};

let codigoAnterior: typeof process.exitCode;
beforeEach(() => {
  codigoAnterior = process.exitCode;
  process.exitCode = undefined;
  redis.disconnect.mockReset();
  vi.mocked(executarRotinaDeAdaptacao).mockReset();
  vi.mocked(variaveisAusentesDoJob).mockReset().mockReturnValue([]);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  process.exitCode = codigoAnterior;
  vi.restoreAllMocks();
});

describe("job:adaptacao", () => {
  it.each([
    ["sem falha, não deve mexer no código de saída", async () => ({ clinicas: 3, falhas: 0 }), undefined],
    ["com alguma falha, deve sair com 1", async () => ({ clinicas: 3, falhas: 1 }), 1],
    ["se nem conseguir listar as clínicas, deve sair com 1", async () => Promise.reject(new Error("banco fora")), 1],
  ])("%s, e sempre fechar as conexões", async (_caso, rotina, codigo) => {
    vi.mocked(executarRotinaDeAdaptacao).mockImplementation(rotina);

    expect(await rodar()).toBe(codigo);
    expect(prismaMock.$disconnect).toHaveBeenCalledOnce();
    expect(redis.disconnect).toHaveBeenCalledOnce();
  });

  it("deve se recusar a rodar sem as variáveis obrigatórias, dizendo quais, e sair com 1", async () => {
    vi.mocked(variaveisAusentesDoJob).mockReturnValue(["NODE_ENV", "RESEND_API_KEY"]);

    expect(await rodar()).toBe(1);

    expect(executarRotinaDeAdaptacao).not.toHaveBeenCalled();
    expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("NODE_ENV, RESEND_API_KEY");
    expect(redis.disconnect).toHaveBeenCalledOnce();
  });
});
