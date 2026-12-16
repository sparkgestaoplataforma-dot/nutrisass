import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import { getClinica, atualizarClinica, onboarding, transferirPropriedade } from "./clinica.controller";
import * as clinicaService from "./clinica.service";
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

/** Payload do onboarding: o CPF do responsável é obrigatório (aceita máscara). */
const onboardingBody = {
  tipo: "CLINICA" as const,
  clinica: { nome: "Clinica X" },
  admin: { nome: "Admin", email: "admin@x.com", cpf: "529.982.247-25", senha: "123456" },
};

/** Simula `usuario.findUnique` respondendo de acordo com a chave buscada (e-mail ou CPF). */
function usuariosExistentes(porChave: { email?: { id: string }; cpf?: { id: string } }) {
  prismaMock.usuario.findUnique.mockImplementation(((args: { where: { email?: string; cpf?: string } }) =>
    Promise.resolve(
      (args.where.email !== undefined ? porChave.email : args.where.cpf !== undefined ? porChave.cpf : undefined) ??
        null,
    )) as never);
}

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
    // Toda clínica nova nasce com a assinatura GRATUITO (SAASN-206).
    prismaMock.plano.findUnique.mockResolvedValue({ id: "plano-gratuito" } as never);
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

  describe("transferirPropriedade (SAASN-202)", () => {
    it("deve transferir a partir da sessão (clínica e ator) e do usuarioId do body", async () => {
      mockReq.body = { usuarioId: "destino-1" };
      const transferir = vi
        .spyOn(clinicaService, "transferirPropriedade")
        .mockResolvedValue({ proprietarioId: "destino-1", perfil: "ADMIN" });

      await transferirPropriedade(req(), res());

      expect(transferir).toHaveBeenCalledWith("clinica-1", "user-1", "destino-1");
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: { proprietarioId: "destino-1", perfil: "ADMIN" },
      });
    });
  });

  describe("onboarding", () => {
    it("fluxo atual: cria identidade global, clínica com vínculo PROPRIETARIO ATIVO e sessão", async () => {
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
      expect(prismaMock.usuario.findUnique).toHaveBeenCalledWith({
        where: { cpf: "52998224725" },
        select: { id: true },
      });
      expect(bcrypt.hash).toHaveBeenCalledWith("123456", 10);
      expect(prismaMock.usuario.create).toHaveBeenCalledWith({
        data: { nome: "Admin", email: "admin@x.com", cpf: "52998224725", senha: "hashed-password" },
        select: { id: true },
      });
      expect(prismaMock.clinica.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          nome: "Clinica X",
          cnpj: null,
          tipo: "CLINICA",
          vinculosUsuarios: { create: { usuarioId: "new-admin", perfil: "PROPRIETARIO", status: "ATIVO" } },
          convenios: { create: { nome: "Particular" } },
        }),
      });
      expect(emitir).toHaveBeenCalledWith("new-admin", "new-clinica");
      expect(mockRes.status).toHaveBeenCalledWith(201);
    });

    it("AUTONOMO: o responsável também recebe vínculo PROPRIETARIO", async () => {
      mockReq.body = { ...onboardingBody, tipo: "AUTONOMO" };
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.usuario.create.mockResolvedValue({ id: "new-admin" } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: "new-clinica" } as never);

      await onboarding(req(), res());

      expect(prismaMock.clinica.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          vinculosUsuarios: { create: { usuarioId: "new-admin", perfil: "PROPRIETARIO", status: "ATIVO" } },
        }),
      });
    });

    it("CPF já cadastrado em outro usuário responde 409 'CPF já cadastrado' sem criar nada", async () => {
      mockReq.body = onboardingBody;
      usuariosExistentes({ cpf: { id: "outro-usuario" } });

      await expect(onboarding(req(), res())).rejects.toMatchObject({
        statusCode: 409,
        message: "CPF já cadastrado",
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.usuario.create).not.toHaveBeenCalled();
    });

    it("o mesmo CPF de um paciente não impede o onboarding (unicidade independente)", async () => {
      mockReq.body = onboardingBody;
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "paciente-mesmo-cpf" } as never);
      prismaMock.usuario.create.mockResolvedValue({ id: "new-admin" } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: "new-clinica" } as never);

      await onboarding(req(), res());

      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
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
