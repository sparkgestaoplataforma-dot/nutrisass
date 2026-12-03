import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import {
  listarExamesBase,
  criarExameBase,
  editarExameBase,
  excluirExameBase,
  listarSolicitacoes,
  solicitarExame,
  registrarResultado,
  excluirSolicitacao,
} from "./exames.controller";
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
  prismaMock.assinaturaTermo.findFirst.mockResolvedValue(null); // sem aceite do termo de compartilhamento
}

describe("exames.controller", () => {
  let mockReq: {
    body: Record<string, unknown>;
    query: Record<string, string>;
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
      query: {},
      params: { pacienteId: PACIENTE, id: "exame-1" },
      user: { userId: "user-1", clinicaId: CLINICA },
    };
    mockRes = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
  });

  describe("Exames Base", () => {
    it("deve listar exames base com paginação e busca", async () => {
      mockReq.query = { page: "1", limit: "20", search: "glicemia" };
      prismaMock.exameBase.findMany.mockResolvedValue([{ id: "ex-1", nome: "Glicemia", codigo: "GJ" }] as never);

      await listarExamesBase(req(), res());

      expect(prismaMock.exameBase.findMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, ativo: true },
        orderBy: { nome: "asc" },
      });
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: [{ id: "ex-1", nome: "Glicemia", codigo: "GJ" }],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    });

    it("deve limitar a 100 itens no máximo", async () => {
      mockReq.query = { limit: "200" };
      prismaMock.exameBase.findMany.mockResolvedValue([]);

      await listarExamesBase(req(), res());

      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ limit: 100 }));
    });

    it("deve criar exame base customizado na clínica da sessão", async () => {
      mockReq.body = { codigo: "X1", nome: "Exame X" };
      prismaMock.exameBase.findFirst.mockResolvedValue(null);
      prismaMock.exameBase.create.mockResolvedValue({ id: "ex-new" } as never);

      await criarExameBase(req(), res());

      expect(prismaMock.exameBase.create).toHaveBeenCalledWith({
        data: { codigo: "X1", nome: "Exame X", clinicaId: CLINICA, isBase: false },
      });
      expect(mockRes.status).toHaveBeenCalledWith(201);
    });

    it("não deve permitir editar exame base padrao do sistema", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: "exame-1", isBase: true } as never);
      await expect(editarExameBase(req(), res())).rejects.toThrow(AppError);
      expect(prismaMock.exameBase.update).not.toHaveBeenCalled();
    });

    it("não deve permitir excluir exame base padrao do sistema", async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({ id: "exame-1", isBase: true } as never);
      await expect(excluirExameBase(req(), res())).rejects.toThrow(AppError);
      expect(prismaMock.exameBase.delete).not.toHaveBeenCalled();
    });
  });

  describe("Solicitações", () => {
    it("deve listar solicitações filtrando pelo clinicaId do registro", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.solicitacaoExame.findMany.mockResolvedValue([{ id: "sol-1" }] as never);

      await listarSolicitacoes(req(), res());

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.solicitacaoExame.findMany).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, clinicaId: CLINICA },
        include: { usuario: { select: { id: true, nome: true } }, clinica: { select: { nome: true } }, itens: { include: { exameBase: true } } },
        orderBy: { dataSolicitada: "desc" },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: [{ id: "sol-1" }] });
    });

    it("não deve listar solicitações de paciente sem vínculo", async () => {
      vinculoPaciente(null);
      await expect(listarSolicitacoes(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.findMany).not.toHaveBeenCalled();
    });

    it("deve solicitar exames gravando clinicaId da sessão", async () => {
      mockReq.body = { exameBaseIds: ["ex-1"] };
      vinculoPaciente("ATIVO");
      prismaMock.exameBase.count.mockResolvedValue(1);
      prismaMock.solicitacaoExame.create.mockResolvedValue({ id: "sol-new" } as never);

      await solicitarExame(req(), res());

      expect(prismaMock.solicitacaoExame.create).toHaveBeenCalledWith({
        data: {
          pacienteId: PACIENTE,
          clinicaId: CLINICA,
          usuarioId: "user-1",
          itens: { create: [{ exameBaseId: "ex-1" }] },
        },
        include: { itens: { include: { exameBase: true } } },
      });
      expect(mockRes.status).toHaveBeenCalledWith(201);
    });

    it("não deve solicitar exames para paciente sem vínculo", async () => {
      mockReq.body = { exameBaseIds: ["ex-1"] };
      vinculoPaciente(null);
      await expect(solicitarExame(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.create).not.toHaveBeenCalled();
    });

    it("não deve solicitar exames base de outra clínica", async () => {
      mockReq.body = { exameBaseIds: ["ex-1", "ex-outra-clinica"] };
      vinculoPaciente("ATIVO");
      prismaMock.exameBase.count.mockResolvedValue(1);

      await expect(solicitarExame(req(), res())).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.exameBase.count).toHaveBeenCalledWith({
        where: { id: { in: ["ex-1", "ex-outra-clinica"] }, clinicaId: CLINICA },
      });
      expect(prismaMock.solicitacaoExame.create).not.toHaveBeenCalled();
    });

    it("deve registrar resultado buscando o item pelo clinicaId da solicitação", async () => {
      mockReq.body = { itemId: "item-1", dataResultado: "2026-05-12", resultado: "OK" };
      prismaMock.solicitacaoExameItem.findFirst.mockResolvedValue({
        solicitacao: { pacienteId: PACIENTE },
      } as never);
      vinculoPaciente("ATIVO");
      prismaMock.solicitacaoExameItem.update.mockResolvedValue({ id: "item-1", resultado: "OK" } as never);

      await registrarResultado(req(), res());

      expect(prismaMock.solicitacaoExameItem.findFirst).toHaveBeenCalledWith({
        where: { id: "item-1", solicitacao: { clinicaId: CLINICA } },
        select: { solicitacao: { select: { pacienteId: true } } },
      });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, data: { id: "item-1", resultado: "OK" } });
    });

    it("não deve registrar resultado de item de outra clínica", async () => {
      mockReq.body = { itemId: "item-1", dataResultado: "2026-05-12", resultado: "OK" };
      prismaMock.solicitacaoExameItem.findFirst.mockResolvedValue(null);
      await expect(registrarResultado(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExameItem.update).not.toHaveBeenCalled();
    });

    it("deve excluir solicitação da própria clínica", async () => {
      prismaMock.solicitacaoExame.findFirst.mockResolvedValue({ pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.solicitacaoExame.delete.mockResolvedValue({} as never);

      await excluirSolicitacao(req(), res());

      expect(prismaMock.solicitacaoExame.findFirst).toHaveBeenCalledWith({
        where: { id: "exame-1", clinicaId: CLINICA },
        select: { pacienteId: true },
      });
      expect(prismaMock.solicitacaoExame.delete).toHaveBeenCalledWith({ where: { id: "exame-1" } });
      expect(mockRes.json).toHaveBeenCalledWith({ success: true, message: "Solicitação excluída" });
    });

    it("não deve excluir solicitação de outra clínica", async () => {
      prismaMock.solicitacaoExame.findFirst.mockResolvedValue(null);
      await expect(excluirSolicitacao(req(), res())).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.delete).not.toHaveBeenCalled();
    });
  });
});
