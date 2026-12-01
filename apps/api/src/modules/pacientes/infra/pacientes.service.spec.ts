import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import {
  listarPacientesClinica,
  buscarPacientePorId,
  criarPacienteClinica,
  editarPacienteClinica,
  encerrarVinculoPaciente,
  criarAvaliacaoPaciente,
  pegarNomePacientePorId,
  pegarAvaliacoesPaciente,
  pegarConsentimentoParaQuestionario,
} from "./pacientes.service";
import { AppError } from "@/shared/middlewares/errorHandler";
import * as avaliacoesService from "../../avaliacoes/infra/avaliacoes.service";

vi.mock("../../avaliacoes/infra/avaliacoes.service", () => ({
  pegarAvaliacoesPorPacienteId: vi.fn().mockResolvedValue([]),
}));

const CLINICA = "clinica-1";
const PACIENTE = "paciente-1";
const QUESTIONARIO = "questionario-1";
const CPF_MASCARADO = "529.982.247-25";
const CPF = "52998224725";

const chaveVinculo = (pacienteId = PACIENTE, clinicaId = CLINICA) => ({
  clinicaId_pacienteId: { clinicaId, pacienteId },
});

const selectBuscaPaciente = {
  status: true,
  convenioId: true,
  convenio: { select: { id: true, nome: true } },
  paciente: {
    include: {
      agendamentos: {
        where: { clinicaId: CLINICA },
        orderBy: { dataHora: "desc" },
        take: 10,
        include: { convenio: { select: { nome: true } } },
      },
    },
  },
};

/** Retorno de `clinicaPaciente.findUnique` usado por `buscarPacientePorId`. */
function vinculoCompleto(pacienteId = PACIENTE, status: "ATIVO" | "INATIVO" = "ATIVO") {
  return {
    status,
    convenioId: null,
    convenio: null,
    paciente: { id: pacienteId, nome: "Maria", cpf: CPF, agendamentos: [] },
  } as never;
}

function statusVinculo(status: "ATIVO" | "INATIVO") {
  return { status } as never;
}

describe("pacientes.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
  });

  describe("listarPacientesClinica", () => {
    it("lista vínculos ATIVOS da clínica e devolve o paciente achatado com o convênio do vínculo", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([
        {
          convenio: { id: "conv-1", nome: "Unimed" },
          paciente: { id: PACIENTE, nome: "Maria", email: null, telefone: null, whatsapp: "11999999999", cpf: CPF },
        },
      ] as never);
      prismaMock.clinicaPaciente.count.mockResolvedValue(1);

      const result = await listarPacientesClinica(CLINICA, { busca: "Maria", page: 1, limit: 20 });

      const where = {
        clinicaId: CLINICA,
        status: "ATIVO",
        paciente: {
          OR: [
            { nome: { contains: "Maria", mode: "insensitive" } },
            { email: { contains: "Maria", mode: "insensitive" } },
            { telefone: { contains: "Maria" } },
            { whatsapp: { contains: "Maria" } },
            { cpf: { contains: "Maria" } },
          ],
        },
      };
      expect(prismaMock.clinicaPaciente.findMany).toHaveBeenCalledWith({
        where,
        select: {
          convenio: { select: { id: true, nome: true } },
          paciente: {
            select: { id: true, nome: true, email: true, telefone: true, whatsapp: true, cpf: true },
          },
        },
        orderBy: { paciente: { nome: "asc" } },
        skip: 0,
        take: 20,
      });
      expect(prismaMock.clinicaPaciente.count).toHaveBeenCalledWith({ where });
      expect(prismaMock.paciente.findMany).not.toHaveBeenCalled();
      expect(result).toEqual({
        data: [
          {
            id: PACIENTE,
            nome: "Maria",
            email: null,
            telefone: null,
            whatsapp: "11999999999",
            cpf: CPF,
            convenio: { id: "conv-1", nome: "Unimed" },
          },
        ],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });
    });

    it("busca por CPF mascarado também procura pelos dígitos", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([]);
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      await listarPacientesClinica(CLINICA, { busca: CPF_MASCARADO, page: 2, limit: 10 });

      expect(prismaMock.clinicaPaciente.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId: CLINICA,
            status: "ATIVO",
            paciente: {
              OR: expect.arrayContaining([{ cpf: { contains: CPF } }, { cpf: { contains: CPF_MASCARADO } }]),
            },
          },
          skip: 10,
          take: 10,
        }),
      );
    });
  });

  describe("buscarPacientePorId", () => {
    it("busca pelo vínculo da clínica e inclui somente agendamentos da própria clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({
        status: "ATIVO",
        convenioId: "conv-1",
        convenio: { id: "conv-1", nome: "Unimed" },
        paciente: { id: PACIENTE, nome: "Maria", agendamentos: [] },
      } as never);

      const result = await buscarPacientePorId(PACIENTE, CLINICA);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: chaveVinculo(),
        select: selectBuscaPaciente,
      });
      expect(result).toEqual({
        id: PACIENTE,
        nome: "Maria",
        agendamentos: [],
        convenioId: "conv-1",
        convenio: { id: "conv-1", nome: "Unimed" },
      });
    });

    it("paciente excluído (vínculo INATIVO) responde 404, como antes", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({
        status: "INATIVO",
        convenioId: null,
        convenio: null,
        paciente: { id: PACIENTE, nome: "Maria", agendamentos: [] },
      } as never);

      await expect(buscarPacientePorId(PACIENTE, CLINICA)).rejects.toMatchObject({
        statusCode: 404,
        message: "Paciente não encontrado",
      });
    });

    it("lança 404 quando o paciente não tem vínculo com a clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(buscarPacientePorId(PACIENTE, CLINICA)).rejects.toMatchObject({
        statusCode: 404,
        message: "Paciente não encontrado",
      });
    });
  });

  describe("criarPacienteClinica", () => {
    const novoPaciente = {
      nome: "Maria",
      cpf: CPF_MASCARADO,
      whatsapp: "11999999999",
    };

    it("com CPF novo cria a identidade (CPF só dígitos) e o vínculo ATIVO aninhado", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);
      prismaMock.paciente.create.mockResolvedValue({ id: "pac-novo" } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(vinculoCompleto("pac-novo"));

      const result = await criarPacienteClinica(CLINICA, novoPaciente);

      expect(prismaMock.paciente.findUnique).toHaveBeenCalledWith({
        where: { cpf: CPF },
        select: { id: true },
      });
      expect(prismaMock.paciente.create).toHaveBeenCalledWith({
        data: {
          nome: "Maria",
          cpf: CPF,
          whatsapp: "11999999999",
          vinculos: { create: { clinicaId: CLINICA, convenioId: null, status: "ATIVO" } },
        },
        select: { id: true },
      });
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ id: "pac-novo" });
      expect(result).not.toHaveProperty("pacienteExistente");
    });

    it("com CPF já existente apenas vincula, sem duplicar nem sobrescrever a identidade", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "pac-existente" } as never);
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(vinculoCompleto("pac-existente"));
      prismaMock.clinicaPaciente.create.mockResolvedValue({} as never);

      const result = await criarPacienteClinica(CLINICA, { ...novoPaciente, nome: "Outro Nome" });

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenNthCalledWith(1, {
        where: chaveVinculo("pac-existente"),
        select: { status: true },
      });
      expect(prismaMock.clinicaPaciente.create).toHaveBeenCalledWith({
        data: { clinicaId: CLINICA, pacienteId: "pac-existente", convenioId: null, status: "ATIVO" },
      });
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      // Resposta no mesmo formato do cadastro normal (transparente para a tela).
      expect(result).toMatchObject({ id: "pac-existente", nome: "Maria" });
      expect(result).not.toHaveProperty("pacienteExistente");
    });

    it("com CPF existente e vínculo ATIVO na clínica responde 409", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "pac-existente" } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));

      await expect(criarPacienteClinica(CLINICA, novoPaciente)).rejects.toMatchObject({
        statusCode: 409,
        message: "Paciente já cadastrado nesta clínica",
      });
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
    });

    it("com CPF existente e vínculo INATIVO reativa o vínculo com o convênio informado", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue({ id: "conv-1" } as never);
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "pac-existente" } as never);
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("INATIVO"))
        .mockResolvedValueOnce(vinculoCompleto("pac-existente"));
      prismaMock.clinicaPaciente.update.mockResolvedValue({} as never);
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);

      const result = await criarPacienteClinica(CLINICA, { ...novoPaciente, convenioId: "conv-1" });

      // Paciente só desta clínica: o recadastro grava os dados digitados (como a recriação de antes).
      expect(prismaMock.clinicaPaciente.count).toHaveBeenCalledWith({
        where: { pacienteId: "pac-existente", clinicaId: { not: CLINICA } },
      });
      expect(prismaMock.paciente.update).toHaveBeenCalledWith({
        where: { id: "pac-existente" },
        data: { nome: "Maria", cpf: CPF, whatsapp: "11999999999" },
      });

      expect(prismaMock.convenio.findFirst).toHaveBeenCalledWith({
        where: { id: "conv-1", clinicaId: CLINICA },
        select: { id: true },
      });
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo("pac-existente"),
        data: { status: "ATIVO", convenioId: "conv-1" },
      });
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
      expect(result).toMatchObject({ id: "pac-existente" });
    });

    it("recadastro de paciente que também pertence a outra clínica não sobrescreve os dados dela", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: "pac-existente" } as never);
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("INATIVO"))
        .mockResolvedValueOnce(vinculoCompleto("pac-existente"));
      prismaMock.clinicaPaciente.count.mockResolvedValue(1);
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);

      await criarPacienteClinica(CLINICA, { ...novoPaciente, nome: "Nome Digitado" });

      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo("pac-existente"),
        data: { status: "ATIVO", convenioId: null },
      });
    });

    it("com convênio de outra clínica responde 404 e não cria nada", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        criarPacienteClinica(CLINICA, { ...novoPaciente, convenioId: "conv-outra" }),
      ).rejects.toMatchObject({ statusCode: 404, message: "Convênio não encontrado" });
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
    });

    it("converte violação de unicidade do CPF (corrida) em 409", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);
      prismaMock.paciente.create.mockRejectedValue({ code: "P2002" });

      await expect(criarPacienteClinica(CLINICA, novoPaciente)).rejects.toMatchObject({
        statusCode: 409,
      });
    });
  });

  describe("editarPacienteClinica", () => {
    it("com vínculo INATIVO responde 404 e não altera nada", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("INATIVO"));

      await expect(editarPacienteClinica(PACIENTE, CLINICA, { nome: "Novo" })).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });

    it("sem vínculo com a clínica responde 404", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(editarPacienteClinica(PACIENTE, CLINICA, { nome: "Novo" })).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });

    it("mantém a semântica da edição atual: sexo, datas e convênio ausentes são limpos; demais campos ausentes não mudam", async () => {
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("ATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());
      prismaMock.paciente.update.mockResolvedValue({} as never);

      await editarPacienteClinica(PACIENTE, CLINICA, { nome: "Maria Silva", cpf: CPF_MASCARADO });

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenNthCalledWith(1, {
        where: chaveVinculo(),
        select: { status: true },
      });
      expect(prismaMock.paciente.update).toHaveBeenCalledWith({
        where: { id: PACIENTE },
        data: {
          nome: "Maria Silva",
          cpf: CPF,
          sexo: null,
          dataNascimento: null,
          validadeCarteira: null,
        },
      });
      // O convênio fica no vínculo desta clínica (a identidade global não é tocada por ele).
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { convenioId: null },
      });
    });

    it("dados enviados pelo formulário são gravados (datas convertidas)", async () => {
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("ATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());

      await editarPacienteClinica(PACIENTE, CLINICA, {
        nome: "Maria",
        sexo: "FEMININO",
        dataNascimento: "1990-05-10",
        email: "maria@x.com",
      });

      expect(prismaMock.paciente.update).toHaveBeenCalledWith({
        where: { id: PACIENTE },
        data: {
          nome: "Maria",
          sexo: "FEMININO",
          email: "maria@x.com",
          dataNascimento: new Date("1990-05-10"),
          validadeCarteira: null,
        },
      });
    });

    it("troca de convênio valida o convênio na clínica e grava no vínculo", async () => {
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("ATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());
      prismaMock.convenio.findFirst.mockResolvedValue({ id: "conv-2" } as never);
      prismaMock.clinicaPaciente.update.mockResolvedValue({} as never);

      await editarPacienteClinica(PACIENTE, CLINICA, { convenioId: "conv-2" });

      expect(prismaMock.convenio.findFirst).toHaveBeenCalledWith({
        where: { id: "conv-2", clinicaId: CLINICA },
        select: { id: true },
      });
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { convenioId: "conv-2" },
      });
      const { data } = prismaMock.paciente.update.mock.calls[0][0] as unknown as { data: Record<string, unknown> };
      expect(data).not.toHaveProperty("convenioId");
    });

    it("convênio de outra clínica na edição responde 404 sem gravar", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        editarPacienteClinica(PACIENTE, CLINICA, { convenioId: "conv-outra" }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe("encerrarVinculoPaciente", () => {
    it("marca o vínculo como INATIVO e nunca exclui a identidade do paciente", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.clinicaPaciente.update.mockResolvedValue({} as never);

      await encerrarVinculoPaciente(PACIENTE, CLINICA);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { status: "INATIVO" },
      });
      expect(prismaMock.paciente.delete).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.delete).not.toHaveBeenCalled();
    });

    it("responde 404 quando o vínculo já está encerrado", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("INATIVO"));

      await expect(encerrarVinculoPaciente(PACIENTE, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });
  });

  describe("pegarNomePacientePorId", () => {
    it("deve retornar o nome do paciente", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ nome: "João" } as never);

      const result = await pegarNomePacientePorId(PACIENTE);

      expect(prismaMock.paciente.findUnique).toHaveBeenCalledWith({
        where: { id: PACIENTE },
        select: { nome: true },
      });
      expect(result).toBe("João");
    });

    it("deve lançar erro se paciente não for encontrado", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);

      await expect(pegarNomePacientePorId(PACIENTE)).rejects.toThrow(
        new AppError("Paciente não encontrado", 404),
      );
    });
  });

  describe("criarAvaliacaoPaciente (resposta pública)", () => {
    const CLINICA_QUESTIONARIO = "clinica-do-questionario";

    function questionario(overrides: Record<string, unknown> = {}) {
      return {
        clinicaId: CLINICA_QUESTIONARIO,
        ativo: true,
        labelEscolha: [{ nota: 0 }, { nota: 1 }, { nota: 2 }, { nota: 3 }],
        modulos: [{ perguntas: [{ id: "p1" }, { id: "p2" }] }, { perguntas: [{ id: "p3" }] }],
        ...overrides,
      } as never;
    }

    /** Situação global do consentimento do paciente (`Paciente.termoAssinado`). */
    function termoAssinado(assinado: boolean) {
      prismaMock.paciente.findUnique.mockResolvedValue({ termoAssinado: assinado } as never);
    }

    function respostaValida() {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.avaliacao.create.mockResolvedValue({ id: "nova-avaliacao" } as never);
    }

    const respostas = [{ perguntaId: "p1", nota: 1 }];

    beforeEach(() => {
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);
      termoAssinado(true);
    });

    it("usa o clinicaId do questionário e calcula a pontuação no servidor", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.avaliacao.create.mockResolvedValue({ id: "nova-avaliacao", scoreTotal: 6 } as never);

      const result = await criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, {
        respostas: [
          { perguntaId: "p1", nota: 3 },
          { perguntaId: "p2", nota: 1 },
          { perguntaId: "p3", nota: 2 },
        ],
      });

      expect(prismaMock.questionario.findUnique).toHaveBeenCalledWith({
        where: { id: QUESTIONARIO },
        select: {
          clinicaId: true,
          ativo: true,
          labelEscolha: { select: { nota: true } },
          modulos: { select: { perguntas: { select: { id: true } } } },
        },
      });
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: chaveVinculo(PACIENTE, CLINICA_QUESTIONARIO),
        select: { status: true },
      });
      expect(prismaMock.avaliacao.create).toHaveBeenCalledWith({
        data: {
          clinicaId: CLINICA_QUESTIONARIO,
          pacienteId: PACIENTE,
          questionarioId: QUESTIONARIO,
          scoreTotal: 6,
          respostas: {
            create: [
              { pacienteId: PACIENTE, perguntaId: "p1", nota: 3 },
              { pacienteId: PACIENTE, perguntaId: "p2", nota: 1 },
              { pacienteId: PACIENTE, perguntaId: "p3", nota: 2 },
            ],
          },
        },
      });
      expect(result.id).toBe("nova-avaliacao");
    });

    it("responde 404 se o questionário não existir", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(null);

      await expect(criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas: [] })).rejects.toThrow(
        new AppError("Questionário não encontrado", 404),
      );
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    it("responde 400 se o questionário estiver inativo", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario({ ativo: false }));

      await expect(criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas: [] })).rejects.toThrow(
        new AppError("Questionário inativo. Utilize a versão ativa mais recente", 400),
      );
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    it("responde 404 se o paciente não tiver vínculo ATIVO com a clínica do questionário", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(
        criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas: [{ perguntaId: "p1", nota: 1 }] }),
      ).rejects.toThrow(new AppError("Paciente não encontrado", 404));
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    it("responde 400 se a resposta contiver pergunta de outro questionário", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));

      await expect(
        criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, {
          respostas: [{ perguntaId: "pergunta-alheia", nota: 1 }],
        }),
      ).rejects.toThrow(new AppError("Resposta contém pergunta que não pertence ao questionário", 400));
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    it("responde 400 se a mesma pergunta for respondida duas vezes", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));

      await expect(
        criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, {
          respostas: [
            { perguntaId: "p1", nota: 1 },
            { perguntaId: "p1", nota: 3 },
          ],
        }),
      ).rejects.toThrow(new AppError("Pergunta respondida mais de uma vez", 400));
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    it("responde 400 se a nota não existir nas opções (labelEscolha) do questionário", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));

      await expect(
        criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas: [{ perguntaId: "p1", nota: 4 }] }),
      ).rejects.toThrow(new AppError("Nota inválida para este questionário", 400));
      expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
    });

    describe("termo de compartilhamento do histórico (consentimento global)", () => {
      it("sem termo assinado, exige a resposta ao termo (400) e não grava nada", async () => {
        respostaValida();
        termoAssinado(false);

        await expect(criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas })).rejects.toThrow(
          new AppError("Responda se autoriza o compartilhamento do seu histórico clínico", 400),
        );
        expect(prismaMock.avaliacao.create).not.toHaveBeenCalled();
        expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      });

      it("aceite persiste termoAssinado = true no Paciente global, na mesma transação da avaliação", async () => {
        respostaValida();
        termoAssinado(false);

        await criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas, consentimentoCompartilhamento: true });

        expect(prismaMock.$transaction).toHaveBeenCalledOnce();
        expect(prismaMock.avaliacao.create).toHaveBeenCalledOnce();
        expect(prismaMock.paciente.update).toHaveBeenCalledWith({
          where: { id: PACIENTE },
          data: { termoAssinado: true },
        });
      });

      it("recusa não bloqueia o questionário e mantém termoAssinado = false", async () => {
        respostaValida();
        termoAssinado(false);

        const result = await criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, {
          respostas,
          consentimentoCompartilhamento: false,
        });

        expect(result.id).toBe("nova-avaliacao");
        expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      });

      it("com o termo já assinado, a resposta ao termo não é exigida", async () => {
        respostaValida();
        termoAssinado(true);

        await expect(criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas })).resolves.toMatchObject({
          id: "nova-avaliacao",
        });
        expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      });

      it("uma recusa enviada depois do aceite não revoga o consentimento", async () => {
        respostaValida();
        termoAssinado(true);

        await criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, { respostas, consentimentoCompartilhamento: false });

        expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      });
    });
  });

  describe("pegarConsentimentoParaQuestionario (rota pública do questionário)", () => {
    const CLINICA_QUESTIONARIO = "clinica-do-questionario";

    it("devolve somente a situação do termo, após validar questionário e vínculo ATIVO", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: CLINICA_QUESTIONARIO, ativo: true } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.paciente.findUnique.mockResolvedValue({ termoAssinado: false } as never);

      await expect(pegarConsentimentoParaQuestionario(PACIENTE, QUESTIONARIO)).resolves.toEqual({
        termoAssinado: false,
      });
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: chaveVinculo(PACIENTE, CLINICA_QUESTIONARIO),
        select: { status: true },
      });
      expect(prismaMock.paciente.findUnique).toHaveBeenCalledWith({
        where: { id: PACIENTE },
        select: { termoAssinado: true },
      });
    });

    it("404 quando o questionário não existe", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(null);
      await expect(pegarConsentimentoParaQuestionario(PACIENTE, QUESTIONARIO)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
    });

    it("400 quando o questionário está inativo", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: CLINICA_QUESTIONARIO, ativo: false } as never);
      await expect(pegarConsentimentoParaQuestionario(PACIENTE, QUESTIONARIO)).rejects.toMatchObject({ statusCode: 400 });
    });

    it("404 quando o paciente não tem vínculo ATIVO com a clínica do questionário", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: CLINICA_QUESTIONARIO, ativo: true } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);
      await expect(pegarConsentimentoParaQuestionario(PACIENTE, QUESTIONARIO)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
    });
  });

  describe("pegarAvaliacoesPaciente", () => {
    it("deve repassar a chamada para avaliacoesService", async () => {
      await pegarAvaliacoesPaciente(PACIENTE, CLINICA, 1, 10);
      expect(avaliacoesService.pegarAvaliacoesPorPacienteId).toHaveBeenCalledWith(PACIENTE, CLINICA, 1, 10);
    });
  });
});
