import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import type { RequestUser } from "@/shared/middlewares/auth";
import { login, refresh, logout, me } from "./auth.controller";
import * as loginUseCase from "../application/login.usecase";
import * as refreshUseCase from "../application/refresh.usecase";
import * as logoutUseCase from "../application/logout.usecase";

vi.mock("../application/login.usecase", () => ({
  loginUseCase: vi.fn().mockResolvedValue({ accessToken: "abc", refreshToken: "def" }),
}));

vi.mock("../application/refresh.usecase", () => ({
  refreshUseCase: vi.fn().mockResolvedValue({ accessToken: "abc", refreshToken: "def" }),
}));

vi.mock("../application/logout.usecase", () => ({
  logoutUseCase: vi.fn().mockResolvedValue(undefined),
}));

describe("auth.controller", () => {
  let mockReq: { body: Record<string, unknown>; headers: { authorization: string }; user: RequestUser };
  let mockRes: { json: Mock; status: Mock };
  const req = () => mockReq as unknown as Request;
  const res = () => mockRes as unknown as Response;

  beforeEach(() => {
    vi.clearAllMocks();
    mockReq = {
      body: {},
      headers: { authorization: "Bearer token123" },
      user: {
        userId: "user-1",
        clinicaId: "clinica-1",
        email: "test@test.com",
        perfil: "ADMIN",
        tipoClinica: "CLINICA",
        sid: "sessao-1",
      },
    };
    mockRes = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
  });

  describe("login", () => {
    it("deve realizar login e retornar os tokens", async () => {
      mockReq.body = { email: "test@test.com", senha: "123" };
      await login(req(), res());

      expect(loginUseCase.loginUseCase).toHaveBeenCalledWith(mockReq.body);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { accessToken: "abc", refreshToken: "def" },
      });
    });
  });

  describe("refresh", () => {
    it("deve dar erro se refreshToken não for enviado", async () => {
      await refresh(req(), res());

      expect(mockRes.status).toHaveBeenCalledWith(400);
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: false }));
    });

    it("deve renovar os tokens", async () => {
      mockReq.body = { refreshToken: "def" };
      await refresh(req(), res());

      expect(refreshUseCase.refreshUseCase).toHaveBeenCalledWith("def");
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe("logout", () => {
    it("deve encerrar somente a sessão atual", async () => {
      await logout(req(), res());

      expect(logoutUseCase.logoutUseCase).toHaveBeenCalledWith("user-1", "sessao-1", "token123");
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    });
  });

  describe("me", () => {
    it("deve retornar o contexto da clínica ativa sem expor o identificador da sessão", async () => {
      await me(req(), res());

      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: {
          userId: "user-1",
          clinicaId: "clinica-1",
          email: "test@test.com",
          perfil: "ADMIN",
          tipoClinica: "CLINICA",
        },
      });
    });
  });

});
