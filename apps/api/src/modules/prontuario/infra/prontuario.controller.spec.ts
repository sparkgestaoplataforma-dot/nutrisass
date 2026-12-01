import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import {
  listarEvolucoes,
  criarEvolucao,
  editarEvolucao,
  excluirEvolucao,
  listarMedidas,
  criarMedida,
  editarMedida,
  excluirMedida,
} from "./prontuario.controller";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";

const CLINICA = "clinica-1";
const PACIENTE = "paciente-1";

const consultaVinculo = {
  where: { clinicaId_pacienteId: { clinicaId: CLINICA, pacienteId: PACIENTE } },
  select: { status: true },
};

function vinculoPaciente(status: "ATIVO" | "INATIVO" | null) {
  prismaMock.clinicaPaciente.findUnique.mockResolvedValue(status ? ({ status } as never) : null);
  prismaMock.clinicaPaciente.findMany.mockResolvedValue([]); // paciente sem consentimento de compartilhamento
}

describe("prontuario.controller", () => {
  let mockReq: {
    body: Record<string, unknown>;
    params: { pacienteId: string; id: string };
    user: { userId: string; clinicaId: string };
  };
  let mockRes: { json: Mock; status: Mock };
  const req = () => mockReq as unknown as Request<{ pacienteId: string; id: string }>;
  const res = () => mockRes as unknown as Response;

  beforeEach(() => {
    vi.clearAllMocks();
    mockReq = {
      body: {},
      params: { pacienteId: PACIENTE, id: "item-1" },
      user: { userId: "user-1", clinicaId: CLINICA },
    };
    mockRes = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
  });

  describe("Evolução Clínica", () => {
    it("deve listar evoluções filtrando pelo clinicaId do registro", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.evolucaoClinica.findMany.mockResolvedValue([{ id: "ev-1" }] as never);

      await listarEvolucoes(req(), res());

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.evolucaoClinica.findMany).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, clinicaId: CLINICA },
        include: { usuario: { select: { id: true, nome: true } }, clinica: { select: { nome: true } } },
        orderBy: { criadoEm: "desc" },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: [{ id: "ev-1" }] });
    });

    it("não deve listar evoluções de paciente sem vínculo com a clínica", async () => {
      vinculoPaciente(null);
      await expect(listarEvolucoes(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.findMany).not.toHaveBeenCalled();
    });

    it("deve criar evolução gravando clinicaId da sessão (201)", async () => {
      mockReq.body = { pacienteId: PACIENTE, estadoClinico: "Bem" };
      vinculoPaciente("ATIVO");
      prismaMock.evolucaoClinica.create.mockResolvedValue({ id: "ev-new" } as never);

      await criarEvolucao(req(), res());

      expect(prismaMock.evolucaoClinica.create).toHaveBeenCalledWith({
        // Profissional responsável vem da sessão (req.user), nunca do corpo.
        data: { estadoClinico: "Bem", pacienteId: PACIENTE, clinicaId: CLINICA, usuarioId: "user-1" },
      });
      expect(mockRes.status).toHaveBeenCalledWith(201);
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "ev-new" } });
    });

    it("não deve criar evolução para paciente sem vínculo", async () => {
      vinculoPaciente(null);
      await expect(criarEvolucao(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.create).not.toHaveBeenCalled();
    });

    it("deve editar evolução da própria clínica", async () => {
      mockReq.body = { estadoClinico: "Novo texto" };
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.evolucaoClinica.update.mockResolvedValue({ id: "item-1" } as never);

      await editarEvolucao(req(), res());

      expect(prismaMock.evolucaoClinica.findFirst).toHaveBeenCalledWith({
        where: { id: "item-1", clinicaId: CLINICA },
        select: { pacienteId: true },
      });
      expect(prismaMock.evolucaoClinica.update).toHaveBeenCalledWith({
        where: { id: "item-1" },
        data: { estadoClinico: "Novo texto" },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "item-1" } });
    });

    it("não deve editar evolução de outra clínica", async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue(null);
      await expect(editarEvolucao(req(), res())).rejects.toBeInstanceOf(AppError);
      expect(prismaMock.evolucaoClinica.update).not.toHaveBeenCalled();
    });

    it("deve excluir evolução da própria clínica", async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.evolucaoClinica.delete.mockResolvedValue({} as never);

      await excluirEvolucao(req(), res());

      expect(prismaMock.evolucaoClinica.findFirst).toHaveBeenCalledWith({
        where: { id: "item-1", clinicaId: CLINICA },
        select: { pacienteId: true },
      });
      expect(prismaMock.evolucaoClinica.delete).toHaveBeenCalledWith({ where: { id: "item-1" } });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, message: "Evolução excluída" });
    });

    it("não deve excluir evolução de outra clínica", async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue(null);
      await expect(excluirEvolucao(req(), res())).rejects.toBeInstanceOf(AppError);
      expect(prismaMock.evolucaoClinica.delete).not.toHaveBeenCalled();
    });
  });

  describe("Medidas", () => {
    it("deve listar medidas filtrando pelo clinicaId do registro", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.medida.findMany.mockResolvedValue([{ id: "med-1" }] as never);

      await listarMedidas(req(), res());

      expect(prismaMock.medida.findMany).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, clinicaId: CLINICA },
        include: { usuario: { select: { id: true, nome: true } }, clinica: { select: { nome: true } } },
        orderBy: { data: "desc" },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: [{ id: "med-1" }] });
    });

    it("não deve listar medidas de paciente sem vínculo", async () => {
      vinculoPaciente(null);
      await expect(listarMedidas(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.findMany).not.toHaveBeenCalled();
    });

    it("deve criar medida gravando clinicaId da sessão (201)", async () => {
      mockReq.body = { pacienteId: PACIENTE, data: "2026-05-12T10:00:00Z", peso: 70 };
      vinculoPaciente("ATIVO");
      prismaMock.medida.create.mockResolvedValue({ id: "med-new" } as never);

      await criarMedida(req(), res());

      expect(prismaMock.medida.create).toHaveBeenCalledWith({
        data: {
          peso: 70,
          pacienteId: PACIENTE,
          clinicaId: CLINICA,
          usuarioId: "user-1",
          data: new Date("2026-05-12T10:00:00Z"),
        },
      });
      expect(mockRes.status).toHaveBeenCalledWith(201);
    });

    it("não deve criar medida para paciente sem vínculo", async () => {
      mockReq.body = { data: "2026-05-12T10:00:00Z" };
      vinculoPaciente(null);
      await expect(criarMedida(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.create).not.toHaveBeenCalled();
    });

    it("deve editar medida existente da mesma clínica", async () => {
      mockReq.body = { peso: 74.5, cintura: 82, data: "2026-05-15" };
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.medida.update.mockResolvedValue({ id: "item-1", peso: 74.5 } as never);

      await editarMedida(req(), res());

      expect(prismaMock.medida.findFirst).toHaveBeenCalledWith({
        where: { id: "item-1", clinicaId: CLINICA },
        select: { pacienteId: true },
      });
      expect(prismaMock.medida.update).toHaveBeenCalledWith({
        where: { id: "item-1" },
        data: { peso: 74.5, cintura: 82, data: new Date("2026-05-15") },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "item-1", peso: 74.5 } });
    });

    it("não deve editar medida de outra clínica", async () => {
      prismaMock.medida.findFirst.mockResolvedValue(null);
      await expect(editarMedida(req(), res())).rejects.toBeInstanceOf(AppError);
      expect(prismaMock.medida.update).not.toHaveBeenCalled();
    });

    it("deve excluir medida da própria clínica", async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.medida.delete.mockResolvedValue({} as never);

      await excluirMedida(req(), res());

      expect(prismaMock.medida.findFirst).toHaveBeenCalledWith({
        where: { id: "item-1", clinicaId: CLINICA },
        select: { pacienteId: true },
      });
      expect(prismaMock.medida.delete).toHaveBeenCalledWith({ where: { id: "item-1" } });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, message: "Medida excluída" });
    });

    it("não deve excluir medida de outra clínica", async () => {
      prismaMock.medida.findFirst.mockResolvedValue(null);
      await expect(excluirMedida(req(), res())).rejects.toBeInstanceOf(AppError);
      expect(prismaMock.medida.delete).not.toHaveBeenCalled();
    });
  });
});
