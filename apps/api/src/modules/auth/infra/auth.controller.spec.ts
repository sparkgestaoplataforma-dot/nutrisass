import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import type { RequestUser } from "@/shared/middlewares/auth";
import type { SessaoClaims } from "../application/sessao";
import {
  login,
  refresh,
  logout,
  me,
  listarClinicas,
  selecionarClinica,
  sairDaClinica,
} from "./auth.controller";
import * as loginUseCase from "../application/login.usecase";
import * as refreshUseCase from "../application/refresh.usecase";
import * as logoutUseCase from "../application/logout.usecase";
import * as clinicaSessao from "../application/clinica-sessao.usecase";

vi.mock("../application/clinica-sessao.usecase", () => ({
  listarClinicasDisponiveisUseCase: vi.fn().mockResolvedValue({ usuario: { nome: "U", email: "u@x.com" }, clinicas: [] }),
  selecionarClinicaUseCase: vi.fn().mockResolvedValue({ accessToken: "na-clinica", refreshToken: "r1" }),
  sairDaClinicaUseCase: vi.fn().mockResolvedValue({ accessToken: "sem-clinica", refreshToken: "r2" }),
}));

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
  let mockReq: {
    body: Record<string, unknown>;
    headers: { authorization: string };
    user: RequestUser;
    sessao: SessaoClaims;
  };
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
      sessao: { userId: "user-1", clinicaId: null, sid: "sessao-1" },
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

  describe("seleção de clínica (sessão, com ou sem clínica ativa)", () => {
    it("listarClinicas usa apenas a identidade da sessão", async () => {
      await listarClinicas(req(), res());

      expect(clinicaSessao.listarClinicasDisponiveisUseCase).toHaveBeenCalledWith("user-1");
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { usuario: { nome: "U", email: "u@x.com" }, clinicas: [] },
      });
    });

    it("selecionarClinica repassa a sessão, o token atual e a clínica escolhida", async () => {
      mockReq.body = { clinicaId: "clinica-2" };

      await selecionarClinica(req(), res());

      expect(clinicaSessao.selecionarClinicaUseCase).toHaveBeenCalledWith(
        { userId: "user-1", sid: "sessao-1", accessToken: "token123" },
        "clinica-2",
      );
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { accessToken: "na-clinica", refreshToken: "r1" },
      });
    });

    it("sairDaClinica repassa a sessão e o token atual", async () => {
      await sairDaClinica(req(), res());

      expect(clinicaSessao.sairDaClinicaUseCase).toHaveBeenCalledWith({
        userId: "user-1",
        sid: "sessao-1",
        accessToken: "token123",
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { accessToken: "sem-clinica", refreshToken: "r2" },
      });
    });
  });
});
