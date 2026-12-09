import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";
import type { Request, Response } from "express";
import { getDashboard } from "./dashboard.controller";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";

const CLINICA = "550e8400-e29b-41d4-a716-446655440000";
const NUTRI_FILTRO = "550e8400-e29b-41d4-a716-446655440001";
const USUARIO = "550e8400-e29b-41d4-a716-446655440002";

describe("dashboard.controller", () => {
  let mockReq: {
    user: { clinicaId: string; userId: string; perfil: string; tipoClinica: string };
    query: Record<string, string>;
  };
  let mockRes: { json: Mock; status: Mock };
  const req = () => mockReq as unknown as Request;
  const res = () => mockRes as unknown as Response;

  beforeEach(() => {
    vi.clearAllMocks();
    mockReq = {
      user: { clinicaId: CLINICA, userId: USUARIO, perfil: "NUTRICIONISTA", tipoClinica: "CLINICA" },
      query: {},
    };
    mockRes = {
      json: vi.fn(),
      status: vi.fn().mockReturnThis(),
    };
    prismaMock.clinicaPaciente.count.mockResolvedValueOnce(10).mockResolvedValueOnce(3);
    prismaMock.agendamento.count.mockResolvedValue(5);
    prismaMock.agendamento.findMany.mockResolvedValue([]);
  });

  describe("getDashboard", () => {
    it("conta pacientes pelos vínculos da clínica (ATIVOS e vinculados no mês)", async () => {
      await getDashboard(req(), res());

      expect(prismaMock.clinicaPaciente.count).toHaveBeenCalledTimes(2);
      expect(prismaMock.clinicaPaciente.count).toHaveBeenNthCalledWith(1, {
        where: { clinicaId: CLINICA, status: "ATIVO" },
      });
      expect(prismaMock.clinicaPaciente.count).toHaveBeenNthCalledWith(2, {
        where: {
          clinicaId: CLINICA,
          criadoEm: { gte: expect.any(Date), lte: expect.any(Date) },
        },
      });
      expect(prismaMock.paciente.count).not.toHaveBeenCalled();
      expect(prismaMock.agendamento.count).toHaveBeenCalledTimes(5);

      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: {
          totalPacientes: 10,
          pacientesMes: 3,
          agendaHoje: 5,
          agendamentosMes: 5,
          realizadosMes: 5,
          canceladosMes: 5,
          naoCompareceuMes: 5,
          proximosAgendamentos: [],
        },
      });
    });

    it("NUTRICIONISTA em CLINICA vê apenas a própria agenda (ignora filtro da query)", async () => {
      mockReq.query = { nutricionistaId: NUTRI_FILTRO };

      await getDashboard(req(), res());

      expect(prismaMock.agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId: CLINICA,
            nutricionistaId: USUARIO,
            dataHora: { gte: expect.any(Date), lt: expect.any(Date) },
          },
        }),
      );
    });

    it("SECRETARIA visualiza a clínica toda quando não filtra por profissional", async () => {
      mockReq.user.perfil = "SECRETARIA";

      await getDashboard(req(), res());

      expect(prismaMock.agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clinicaId: CLINICA, dataHora: { gte: expect.any(Date), lt: expect.any(Date) } },
        }),
      );
      expect(prismaMock.clinicaPaciente.count).toHaveBeenNthCalledWith(1, {
        where: { clinicaId: CLINICA, status: "ATIVO" },
      });
    });

    it.each(["ADMIN", "PROPRIETARIO"])("%s pode filtrar por profissional via query", async (perfil) => {
      mockReq.user.perfil = perfil;
      mockReq.query = { nutricionistaId: NUTRI_FILTRO };

      await getDashboard(req(), res());

      expect(prismaMock.agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId: CLINICA,
            nutricionistaId: NUTRI_FILTRO,
            dataHora: { gte: expect.any(Date), lt: expect.any(Date) },
          },
        }),
      );
    });
  });
});
