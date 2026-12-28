import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response } from "express";
import { loginOperadorUseCase } from "@/modules/backoffice/application/login-operador.usecase";
import * as controller from "./backoffice-auth.controller";

vi.mock("@/modules/backoffice/application/login-operador.usecase", () => ({ loginOperadorUseCase: vi.fn() }));

const operador = { id: "op-1", nome: "Ana Operadora", email: "ana@nutrisaas.test" };

function resposta() {
  return { json: vi.fn() } as unknown as Response;
}

describe("backoffice-auth.controller (SAASN-239)", () => {
  beforeEach(() => {
    vi.mocked(loginOperadorUseCase).mockReset();
  });

  it("login deve passar as credenciais e o IP da requisição e devolver a sessão", async () => {
    const sessao = { accessToken: "token", operador };
    vi.mocked(loginOperadorUseCase).mockResolvedValue(sessao);
    const body = { email: operador.email, senha: "senha-bem-comprida-1" };
    const res = resposta();

    await controller.login({ body, ip: "203.0.113.7" } as Request, res);

    expect(loginOperadorUseCase).toHaveBeenCalledWith(body, "203.0.113.7");
    expect(res.json).toHaveBeenCalledWith({ success: true, data: sessao });
  });

  it("me deve devolver o operador autenticado", () => {
    const res = resposta();
    controller.me({ operador } as Request, res);
    expect(res.json).toHaveBeenCalledWith({ success: true, data: operador });
  });
});
