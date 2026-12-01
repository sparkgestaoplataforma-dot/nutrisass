import { describe, it, expect } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import {
  buscarVinculoUsuarioAtivo,
  listarClinicasAtivasDoUsuario,
  garantirProfissionalVinculado,
  garantirPacienteVinculado,
  escopoLeituraHistorico,
} from "./vinculos.service";

const CLINICA_A = "clinica-a";
const CLINICA_B = "clinica-b";
const USUARIO = "usuario-1";
const PACIENTE = "paciente-1";

function vinculoUsuario(
  perfil: "ADMIN" | "NUTRICIONISTA" | "SECRETARIA",
  status: "ATIVO" | "INATIVO" = "ATIVO",
  tipo: "CLINICA" | "AUTONOMO" = "CLINICA",
  clinicaAtiva = true,
) {
  return {
    perfil,
    status,
    usuario: { email: "u@nutri.com" },
    clinica: { tipo, ativa: clinicaAtiva },
  } as never;
}

describe("vinculos.service", () => {
  describe("buscarVinculoUsuarioAtivo", () => {
    it("consulta o vínculo pela chave composta clínica + usuário", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(vinculoUsuario("ADMIN"));

      await buscarVinculoUsuarioAtivo(USUARIO, CLINICA_A);

      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_usuarioId: { clinicaId: CLINICA_A, usuarioId: USUARIO } },
        select: {
          perfil: true,
          status: true,
          usuario: { select: { email: true } },
          clinica: { select: { tipo: true, ativa: true } },
        },
      });
    });

    it("devolve perfil e tipo da clínica a partir do vínculo ativo", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(
        vinculoUsuario("SECRETARIA", "ATIVO", "CLINICA"),
      );

      const vinculo = await buscarVinculoUsuarioAtivo(USUARIO, CLINICA_B);

      expect(vinculo).toEqual({
        usuarioId: USUARIO,
        clinicaId: CLINICA_B,
        email: "u@nutri.com",
        perfil: "SECRETARIA",
        tipoClinica: "CLINICA",
      });
    });

    it("retorna null para vínculo INATIVO", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(vinculoUsuario("ADMIN", "INATIVO"));
      await expect(buscarVinculoUsuarioAtivo(USUARIO, CLINICA_A)).resolves.toBeNull();
    });

    it("retorna null quando não existe vínculo", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(buscarVinculoUsuarioAtivo(USUARIO, CLINICA_A)).resolves.toBeNull();
    });

    it("retorna null quando a clínica foi desativada, mesmo com vínculo ATIVO", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(
        vinculoUsuario("ADMIN", "ATIVO", "CLINICA", false),
      );
      await expect(buscarVinculoUsuarioAtivo(USUARIO, CLINICA_A)).resolves.toBeNull();
    });
  });

  describe("listarClinicasAtivasDoUsuario", () => {
    it("lista somente vínculos ATIVOS em clínicas ativas, cada um com o seu próprio perfil", async () => {
      prismaMock.clinicaUsuario.findMany.mockResolvedValue([
        { perfil: "ADMIN", clinica: { id: CLINICA_A, nome: "A", tipo: "CLINICA", logomarca: "data:image/png;base64,AA" } },
        { perfil: "SECRETARIA", clinica: { id: CLINICA_B, nome: "B", tipo: "CLINICA", logomarca: null } },
      ] as never);

      const clinicas = await listarClinicasAtivasDoUsuario(USUARIO);

      expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { usuarioId: USUARIO, status: "ATIVO", clinica: { ativa: true } },
        }),
      );
      expect(clinicas).toEqual([
        { clinicaId: CLINICA_A, nome: "A", logomarca: "data:image/png;base64,AA", perfil: "ADMIN", tipoClinica: "CLINICA" },
        { clinicaId: CLINICA_B, nome: "B", logomarca: null, perfil: "SECRETARIA", tipoClinica: "CLINICA" },
      ]);
    });
  });

  describe("garantirProfissionalVinculado", () => {
    it("aceita vínculo ativo com perfil permitido", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(vinculoUsuario("NUTRICIONISTA"));
      await expect(
        garantirProfissionalVinculado(USUARIO, CLINICA_A, ["NUTRICIONISTA", "ADMIN"]),
      ).resolves.toMatchObject({ perfil: "NUTRICIONISTA", clinicaId: CLINICA_A });
    });

    it("responde 404 quando o perfil do vínculo não é permitido", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(vinculoUsuario("SECRETARIA"));
      await expect(
        garantirProfissionalVinculado(USUARIO, CLINICA_A, ["NUTRICIONISTA", "ADMIN"]),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it("responde 404 quando o vínculo está INATIVO", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(
        vinculoUsuario("NUTRICIONISTA", "INATIVO"),
      );
      await expect(
        garantirProfissionalVinculado(USUARIO, CLINICA_A, ["NUTRICIONISTA"]),
      ).rejects.toMatchObject({ statusCode: 404 });
    });

    it("responde 404 quando o profissional não tem vínculo com a clínica", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);
      await expect(
        garantirProfissionalVinculado(USUARIO, CLINICA_B, ["NUTRICIONISTA"]),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("garantirPacienteVinculado", () => {
    it("consulta o vínculo do paciente com a clínica informada", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);

      await garantirPacienteVinculado(PACIENTE, CLINICA_A);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE } },
        select: { status: true },
      });
    });

    it("vínculo encerrado bloqueia escrita (404)", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      await expect(garantirPacienteVinculado(PACIENTE, CLINICA_A)).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    it("vínculo encerrado permite leitura do histórico da própria clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "INATIVO" } as never);
      await expect(
        garantirPacienteVinculado(PACIENTE, CLINICA_A, { permitirEncerrado: true }),
      ).resolves.toBeUndefined();
    });

    it("responde 404 quando o paciente não tem vínculo com a clínica (inclusive para leitura)", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);
      await expect(garantirPacienteVinculado(PACIENTE, CLINICA_B)).rejects.toMatchObject({
        statusCode: 404,
      });
      await expect(
        garantirPacienteVinculado(PACIENTE, CLINICA_B, { permitirEncerrado: true }),
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("escopoLeituraHistorico (consentimento global do paciente)", () => {
    const CLINICA_C = "clinica-c";

    function vinculoDaSessao(status: "ATIVO" | "INATIVO" | null) {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(status ? ({ status } as never) : null);
    }

    /** Vínculos devolvidos somente quando o paciente assinou o termo (filtro na consulta). */
    function vinculosComConsentimento(vinculos: Array<{ clinicaId: string; status: "ATIVO" | "INATIVO" }>) {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue(vinculos as never);
    }

    it("consulta os vínculos do paciente exigindo termoAssinado = true", async () => {
      vinculoDaSessao("ATIVO");
      vinculosComConsentimento([]);

      await escopoLeituraHistorico(PACIENTE, CLINICA_B);

      expect(prismaMock.clinicaPaciente.findMany).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, paciente: { termoAssinado: true } },
        select: { clinicaId: true, status: true },
      });
    });

    it("sem consentimento: somente o histórico da própria clínica", async () => {
      vinculoDaSessao("ATIVO");
      vinculosComConsentimento([]);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({
        pacienteId: PACIENTE,
        clinicaId: CLINICA_B,
      });
    });

    it("com consentimento: histórico de todas as clínicas às quais o paciente está vinculado", async () => {
      vinculoDaSessao("ATIVO");
      vinculosComConsentimento([
        { clinicaId: CLINICA_A, status: "ATIVO" },
        { clinicaId: CLINICA_B, status: "ATIVO" },
        { clinicaId: CLINICA_C, status: "INATIVO" },
      ]);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({
        pacienteId: PACIENTE,
        clinicaId: { in: [CLINICA_A, CLINICA_B, CLINICA_C] },
      });
    });

    it("vínculo da sessão encerrado (INATIVO): mesmo com consentimento, apenas o próprio histórico", async () => {
      vinculoDaSessao("INATIVO");
      vinculosComConsentimento([
        { clinicaId: CLINICA_A, status: "ATIVO" },
        { clinicaId: CLINICA_B, status: "INATIVO" },
      ]);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({
        pacienteId: PACIENTE,
        clinicaId: CLINICA_B,
      });
    });

    it("clínica sem vínculo com o paciente: 404, mesmo com consentimento", async () => {
      vinculoDaSessao(null);
      vinculosComConsentimento([{ clinicaId: CLINICA_A, status: "ATIVO" }]);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_C)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaPaciente.findMany).not.toHaveBeenCalled();
    });
  });
});
