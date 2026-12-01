import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import { getClinica, atualizarClinica, onboarding } from "./clinica.controller";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import bcrypt from "bcryptjs";
import * as sessao from "@/modules/auth/application/sessao";

vi.mock("bcryptjs", () => ({
  default: {
    hash: vi.fn().mockResolvedValue("hashed-password"),
  },
}));

vi.mock("@/shared/providers/redis", () => ({
  redisGet: vi.fn().mockResolvedValue(null),
  redisSet: vi.fn().mockResolvedValue(undefined),
  redisDel: vi.fn().mockResolvedValue(undefined),
}));

/** Mesmo payload que o onboarding atual envia (sem CPF). */
const onboardingBody = {
  tipo: "CLINICA" as const,
  clinica: { nome: "Clinica X" },
  admin: { nome: "Admin", email: "admin@x.com", senha: "123456" },
};

describe("clinica.controller", () => {
  let mockReq: { body: unknown; headers: Record<string, string>; user: Record<string, string> };
  let mockRes: { json: Mock; status: Mock };
  const req = () => mockReq as unknown as Request;
  const res = () => mockRes as unknown as Response;

  beforeEach(() => {
    vi.clearAllMocks();
    mockReq = {
      body: {},
      headers: { authorization: "Bearer token-atual" },
      user: { userId: "user-1", clinicaId: "clinica-1", sid: "sessao-1" },
    };
    mockRes = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
  });

  describe("getClinica", () => {
    it("deve retornar os dados da clinica", async () => {
      prismaMock.clinica.findUnique.mockResolvedValue({ id: "clinica-1", nome: "Teste" } as never);

      await getClinica(req(), res());

      expect(prismaMock.clinica.findUnique).toHaveBeenCalledWith({ where: { id: "clinica-1" } });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "clinica-1", nome: "Teste" } });
    });
  });

  describe("atualizarClinica", () => {
    it("deve atualizar os dados da clinica", async () => {
      mockReq.body = { nome: "Novo Nome" };
      prismaMock.clinica.update.mockResolvedValue({ id: "clinica-1", nome: "Novo Nome" } as never);

      await atualizarClinica(req(), res());

      expect(prismaMock.clinica.update).toHaveBeenCalledWith({ where: { id: "clinica-1" }, data: { nome: "Novo Nome" } });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "clinica-1", nome: "Novo Nome" } });
    });

    it("converte CNPJ vazio em null para não colidir na unicidade", async () => {
      mockReq.body = { cnpj: "" };
      prismaMock.clinica.update.mockResolvedValue({ id: "clinica-1" } as never);

      await atualizarClinica(req(), res());

      expect(prismaMock.clinica.update).toHaveBeenCalledWith({ where: { id: "clinica-1" }, data: { cnpj: null } });
    });
  });

  describe("onboarding", () => {
    it("fluxo atual: cria identidade global, clínica com vínculo ADMIN ATIVO e sessão", async () => {
      mockReq.body = onboardingBody;
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.usuario.create.mockResolvedValue({ id: "new-admin" } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: "new-clinica" } as never);
      const emitir = vi.spyOn(sessao, "emitirSessao");

      await onboarding(req(), res());

      expect(prismaMock.usuario.findUnique).toHaveBeenCalledWith({
        where: { email: "admin@x.com" },
        select: { id: true },
      });
      expect(bcrypt.hash).toHaveBeenCalledWith("123456", 10);
      expect(prismaMock.usuario.create).toHaveBeenCalledWith({
        data: { nome: "Admin", email: "admin@x.com", senha: "hashed-password" },
        select: { id: true },
      });
      expect(prismaMock.clinica.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          nome: "Clinica X",
          cnpj: null,
          tipo: "CLINICA",
          vinculosUsuarios: { create: { usuarioId: "new-admin", perfil: "ADMIN", status: "ATIVO" } },
          convenios: { create: { nome: "Particular" } },
        }),
      });
      expect(emitir).toHaveBeenCalledWith("new-admin", "new-clinica");
      expect(mockRes.status).toHaveBeenCalledWith(201);
    });

    it("AUTONOMO: o responsável recebe vínculo NUTRICIONISTA", async () => {
      mockReq.body = { ...onboardingBody, tipo: "AUTONOMO" };
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.usuario.create.mockResolvedValue({ id: "new-admin" } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: "new-clinica" } as never);

      await onboarding(req(), res());

      expect(prismaMock.clinica.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vinculosUsuarios: { create: { usuarioId: "new-admin", perfil: "NUTRICIONISTA", status: "ATIVO" } },
        }),
      });
    });

    it("grava o CPF normalizado quando informado", async () => {
      mockReq.body = { ...onboardingBody, admin: { ...onboardingBody.admin, cpf: "529.982.247-25" } };
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.usuario.create.mockResolvedValue({ id: "new-admin" } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: "new-clinica" } as never);

      await onboarding(req(), res());

      expect(prismaMock.usuario.create).toHaveBeenCalledWith({
        data: { nome: "Admin", email: "admin@x.com", senha: "hashed-password", cpf: "52998224725" },
        select: { id: true },
      });
    });

    it("e-mail já cadastrado continua respondendo 409 'E-mail já cadastrado'", async () => {
      mockReq.body = onboardingBody;
      prismaMock.usuario.findUnique.mockResolvedValue({ id: "existente" } as never);

      await expect(onboarding(req(), res())).rejects.toMatchObject({
        statusCode: 409,
        message: "E-mail já cadastrado",
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

});
