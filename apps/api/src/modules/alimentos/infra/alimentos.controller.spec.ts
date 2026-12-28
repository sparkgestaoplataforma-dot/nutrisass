import { describe, it, expect, vi, beforeEach } from "vitest";
import { Request, Response } from "express";
import * as controller from "./alimentos.controller";
import * as service from "./alimentos.service";

vi.mock("./alimentos.service");

describe("alimentos.controller", () => {
  let req: Partial<Request>;
  let res: Partial<Response>;

  beforeEach(() => {
    vi.clearAllMocks();
    req = {
      user: { clinicaId: "clinica-1" } as any,
      query: {},
      params: {},
      body: {},
    };
    res = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
  });

  describe("listar", () => {
    it("deve listar os alimentos e retornar na resposta", async () => {
      const mockResult = { data: [], total: 0, page: 1, totalPages: 0 };
      vi.mocked(service.pegarAlimentos).mockResolvedValue(mockResult as any);

      await controller.listar(req as Request, res as Response);

      expect(service.pegarAlimentos).toHaveBeenCalledWith("clinica-1", undefined, 1, 20, undefined);
      expect(res.json).toHaveBeenCalledWith({ success: true, ...mockResult });
    });

    it("deve passar parâmetros de query para o service", async () => {
      req.query = { q: "arroz", page: "2", limit: "10" };
      vi.mocked(service.pegarAlimentos).mockResolvedValue({} as any);

      await controller.listar(req as Request, res as Response);

      expect(service.pegarAlimentos).toHaveBeenCalledWith("clinica-1", "arroz", 2, 10, undefined);
    });
  });

  describe("criar", () => {
    it("deve criar um alimento e retornar com status 201", async () => {
      req.body = { nome: "Frango" };
      vi.mocked(service.criarAlimento).mockResolvedValue({ id: "1", nome: "Frango" } as any);

      await controller.criar(req as Request, res as Response);

      expect(service.criarAlimento).toHaveBeenCalledWith("clinica-1", req.body);
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({ success: true, data: { id: "1", nome: "Frango" } });
    });
  });

  describe("buscarPorId", () => {
    it("deve buscar o alimento por ID e retornar", async () => {
      req.params = { id: "alimento-1" };
      vi.mocked(service.pegarAlimentoPorId).mockResolvedValue({ id: "alimento-1" } as any);

      await controller.buscarPorId(req as any, res as Response);

      expect(service.pegarAlimentoPorId).toHaveBeenCalledWith("alimento-1", "clinica-1");
      expect(res.json).toHaveBeenCalledWith({ success: true, data: { id: "alimento-1" } });
    });
  });

  describe("vagas presas (SAASN-241)", () => {
    it("deve listar as vagas presas da clínica da sessão", async () => {
      vi.mocked(service.listarVagasPresas).mockResolvedValue([]);

      await controller.listarVagasPresas(req as Request, res as Response);

      expect(service.listarVagasPresas).toHaveBeenCalledWith("clinica-1");
      expect(res.json).toHaveBeenCalledWith({ success: true, data: [] });
    });

    it("deve liberar a vaga do alimento na clínica da sessão", async () => {
      req.params = { id: "alimento-1" };

      await controller.liberarVaga(req as Request, res as Response);

      expect(service.liberarVaga).toHaveBeenCalledWith("alimento-1", "clinica-1");
      expect(res.json).toHaveBeenCalledWith({ success: true });
    });
  });
});
