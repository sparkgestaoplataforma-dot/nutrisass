import { describe, it, expect, vi } from "vitest";
import type { Request, Response } from "express";
import { errorHandler } from "@/shared/middlewares/errorHandler";

function erroPrisma(code: string, meta?: Record<string, unknown>) {
  return Object.assign(new Error(`Prisma ${code}`), {
    name: "PrismaClientKnownRequestError",
    code,
    clientVersion: "test",
    meta,
  });
}

function executar(err: Error) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  errorHandler(err, {} as Request, res as unknown as Response, vi.fn());
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

describe("errorHandler — erros conhecidos do Prisma", () => {
  it("P2002 (unicidade) responde 409 sem expor detalhes do banco", () => {
    const { status, body } = executar(erroPrisma("P2002", { target: ["email"] }));
    expect(status).toBe(409);
    expect(body).toEqual({ success: false, message: "Registro já cadastrado" });
  });

  it("P2003 (chave estrangeira) responde 400", () => {
    const { status, body } = executar(erroPrisma("P2003", { field_name: "convenioId" }));
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: "Referência inválida a um registro relacionado" });
  });

  it("P2025 (registro não encontrado) responde 404", () => {
    const { status, body } = executar(erroPrisma("P2025"));
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, message: "Registro não encontrado" });
  });

  it("P2028 (transação passou do prazo, ex.: fila na trava da clínica) responde 503 'tente novamente' (SAASN-225)", () => {
    const { status, body } = executar(erroPrisma("P2028"));
    expect(status).toBe(503);
    expect(body).toEqual({
      success: false,
      message: "A operação demorou mais que o esperado. Tente novamente em instantes.",
    });
  });

  it("P2028 vai para o log: também cobre tx usado depois do commit, que é bug e não fila (SAASN-225)", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const erro = erroPrisma("P2028");

    const { status } = executar(erro);

    expect(status).toBe(503);
    expect(log).toHaveBeenCalledWith(expect.any(String), erro);
    log.mockRestore();
  });

  it("erros do Prisma mapeados para 4xx não vão para o log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    executar(erroPrisma("P2002", { target: ["email"] }));

    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("outros códigos do Prisma continuam como 500", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status } = executar(erroPrisma("P1001"));
    expect(status).toBe(500);
  });

  it("erro comum com propriedade code (não Prisma) continua como 500", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("x"), { code: "P2002" });
    expect(executar(err).status).toBe(500);
  });
});
