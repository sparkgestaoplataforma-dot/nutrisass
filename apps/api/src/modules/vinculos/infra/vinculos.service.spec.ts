import { describe, it, expect } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { CODIGOS_ERRO } from "@nutricao/shared";
import {
  buscarVinculoUsuarioAtivo,
  listarClinicasAtivasDoUsuario,
  garantirProfissionalVinculado,
  garantirPacienteVinculado,
  escopoLeituraHistorico,
  compartilhamentoHistoricoAutorizado,
  fichaDoPaciente,
  pacienteNaClinica,
  travarClinica,
  relerPerfilDoAtor,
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

  describe("travarClinica", () => {
    it("deve bloquear a linha da clínica informada com SELECT ... FOR UPDATE", async () => {
      await travarClinica(prismaMock, CLINICA_A);

      expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
      const [sql, clinicaId] = prismaMock.$queryRaw.mock.calls[0] as unknown as [TemplateStringsArray, string];
      expect(sql.join("?")).toBe('SELECT "id" FROM "clinicas" WHERE "id" = ? FOR UPDATE');
      expect(clinicaId).toBe(CLINICA_A);
    });
  });

  describe("relerPerfilDoAtor (SAASN-214)", () => {
    it("deve devolver o perfil do vínculo ATIVO do ator, lido pelo tx e pela clínica da sessão", async () => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: "ADMIN", status: "ATIVO" } as never);

      await expect(relerPerfilDoAtor(prismaMock, CLINICA_A, USUARIO)).resolves.toBe("ADMIN");
      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_usuarioId: { clinicaId: CLINICA_A, usuarioId: USUARIO } },
        select: { perfil: true, status: true },
      });
    });

    it.each([
      ["ausente", null],
      ["INATIVO", { perfil: "PROPRIETARIO", status: "INATIVO" }],
    ])("deve retornar 403 quando o vínculo do ator estiver %s depois da trava", async (_caso, vinculo) => {
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(vinculo as never);

      await expect(relerPerfilDoAtor(prismaMock, CLINICA_A, USUARIO)).rejects.toMatchObject({
        statusCode: 403,
        codigo: CODIGOS_ERRO.VINCULO_INATIVO,
      });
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

  describe("escopoLeituraHistorico (aceite do termo de compartilhamento por clínica solicitante)", () => {
    const CLINICA_C = "clinica-c";

    function vinculoDaSessao(status: "ATIVO" | "INATIVO" | null) {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(status ? ({ status } as never) : null);
    }

    /** Aceite vigente do paciente para a clínica consultada (ou nenhum). */
    function aceiteVigente(existe: boolean) {
      prismaMock.aceiteTermo.findFirst.mockResolvedValue(existe ? ({ id: "aceite" } as never) : null);
    }

    it("consulta o aceite VIGENTE do termo de compartilhamento do paciente para a clínica da sessão", async () => {
      vinculoDaSessao("ATIVO");
      aceiteVigente(false);

      await escopoLeituraHistorico(PACIENTE, CLINICA_B);

      expect(prismaMock.aceiteTermo.findFirst).toHaveBeenCalledWith({
        where: {
          pacienteId: PACIENTE,
          clinicaSolicitanteId: CLINICA_B,
          status: "ACEITO",
          revogadoEm: null,
          termo: { tipo: "COMPARTILHAMENTO_DE_DADOS_PACIENTE" },
        },
        select: { id: true },
      });
    });

    it("sem aceite: somente o histórico da própria clínica (o vínculo sozinho não compartilha)", async () => {
      vinculoDaSessao("ATIVO");
      aceiteVigente(false);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({
        pacienteId: PACIENTE,
        clinicaId: CLINICA_B,
      });
    });

    it("com aceite vigente: TODO o histórico do paciente, de qualquer clínica de origem", async () => {
      vinculoDaSessao("ATIVO");
      aceiteVigente(true);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({ pacienteId: PACIENTE });
      // Não depende de quais clínicas estão vinculadas ao paciente.
      expect(prismaMock.clinicaPaciente.findMany).not.toHaveBeenCalled();
    });

    it("vínculo da sessão encerrado (INATIVO): mesmo com aceite, apenas o próprio histórico", async () => {
      vinculoDaSessao("INATIVO");
      aceiteVigente(true);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_B)).resolves.toEqual({
        pacienteId: PACIENTE,
        clinicaId: CLINICA_B,
      });
      expect(prismaMock.aceiteTermo.findFirst).not.toHaveBeenCalled();
    });

    it("clínica sem vínculo com o paciente: 404, sem consultar a autorização", async () => {
      vinculoDaSessao(null);
      aceiteVigente(true);

      await expect(escopoLeituraHistorico(PACIENTE, CLINICA_C)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.aceiteTermo.findFirst).not.toHaveBeenCalled();
    });
  });

  describe("compartilhamentoHistoricoAutorizado", () => {
    it("é verdadeiro apenas com aceite vigente para a própria clínica", async () => {
      prismaMock.aceiteTermo.findFirst.mockResolvedValueOnce({ id: "aceite" } as never);
      await expect(compartilhamentoHistoricoAutorizado(PACIENTE, CLINICA_A)).resolves.toBe(true);

      prismaMock.aceiteTermo.findFirst.mockResolvedValueOnce(null);
      await expect(compartilhamentoHistoricoAutorizado(PACIENTE, CLINICA_B)).resolves.toBe(false);
      expect(prismaMock.aceiteTermo.findFirst.mock.calls[1][0]?.where).toMatchObject({
        clinicaSolicitanteId: CLINICA_B,
      });
    });
  });

  describe("pacienteNaClinica / fichaDoPaciente", () => {
    it("lê os dados cadastrais da ficha da clínica informada e achata o resultado", () => {
      expect(pacienteNaClinica(CLINICA_A, { nome: true })).toEqual({
        select: { id: true, vinculos: { where: { clinicaId: CLINICA_A }, select: { nome: true }, take: 1 } },
      });
      expect(fichaDoPaciente({ id: PACIENTE, vinculos: [{ nome: "Ficha da A" }] })).toEqual({
        id: PACIENTE,
        nome: "Ficha da A",
      });
    });
  });
});
