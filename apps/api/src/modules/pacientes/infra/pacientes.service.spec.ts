import { describe, it, expect, vi, beforeEach } from "vitest";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import {
  listarPacientesClinica,
  buscarPacientePorId,
  verificarSituacaoCpf,
  criarPacienteClinica,
  vincularPacienteExistente,
  editarPacienteClinica,
  corrigirIdentidadePaciente,
  encerrarVinculoPaciente,
  previaAnonimizacaoPaciente,
  anonimizarFichaPaciente,
  criarAvaliacaoPaciente,
  pegarNomePacienteDoQuestionario,
  pegarAvaliacoesPaciente,
} from "./pacientes.service";
import { AppError } from "@/shared/middlewares/errorHandler";
import { NOME_PACIENTE_ANONIMIZADO } from "@nutricao/shared";
import * as avaliacoesService from "../../avaliacoes/infra/avaliacoes.service";
import * as consentimentos from "@/modules/consentimentos/infra/consentimentos.service";

vi.mock("../../avaliacoes/infra/avaliacoes.service", () => ({
  pegarAvaliacoesPorPacienteId: vi.fn().mockResolvedValue([]),
}));

// A regra do termo é testada em `consentimentos.service.spec.ts`; aqui importa apenas
// que a vinculação crie a solicitação na MESMA transação e envie o e-mail depois.
vi.mock("@/modules/consentimentos/infra/consentimentos.service", () => ({
  criarSolicitacaoCompartilhamento: vi.fn(),
  enviarSolicitacaoPorEmail: vi.fn(),
}));

const CLINICA = "clinica-1";
const OUTRA_CLINICA = "clinica-2";
const USUARIO = "usuario-1";
const PACIENTE = "paciente-1";
const QUESTIONARIO = "questionario-1";
const CPF_MASCARADO = "529.982.247-25";
const CPF = "52998224725";
const EXPIRA = new Date("2026-12-09T12:00:00Z");

const chaveVinculo = (pacienteId = PACIENTE, clinicaId = CLINICA) => ({
  clinicaId_pacienteId: { clinicaId, pacienteId },
});

/** Retorno de `clinicaPaciente.findUnique` usado por `buscarPacientePorId`. */
function vinculoCompleto(status: "ATIVO" | "INATIVO" = "ATIVO") {
  return {
    status,
    nome: "Maria (ficha da clínica 1)",
    email: "maria@clinica1.com",
    whatsapp: "11999999999",
    convenioId: null,
    convenio: null,
    criadoEm: new Date("2026-01-01"),
    atualizadoEm: new Date("2026-01-02"),
    paciente: {
      id: PACIENTE,
      cpf: CPF,
      sexo: "FEMININO",
      dataNascimento: new Date("1990-05-20"),
      agendamentos: [],
    },
  } as never;
}

function statusVinculo(status: "ATIVO" | "INATIVO") {
  return { status } as never;
}

function violacaoUnicidade() {
  return Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
}

describe("pacientes.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
  });

  describe("listarPacientesClinica", () => {
    it("lista vínculos ATIVOS da clínica com a ficha DESTA clínica e o CPF global", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([
        {
          pacienteId: PACIENTE,
          nome: "Maria (ficha 1)",
          email: null,
          telefone: null,
          whatsapp: "11999999999",
          convenio: { id: "conv-1", nome: "Unimed" },
          paciente: { cpf: CPF },
        },
      ] as never);
      prismaMock.clinicaPaciente.count.mockResolvedValue(1);

      const result = await listarPacientesClinica(CLINICA, { busca: "Maria", page: 1, limit: 20 });

      const { where, orderBy } = prismaMock.clinicaPaciente.findMany.mock.calls[0][0] ?? {};
      expect(where).toMatchObject({ clinicaId: CLINICA, status: "ATIVO" });
      // A busca usa os dados cadastrais da ficha desta clínica, nunca os de Paciente.
      expect(where?.OR).toEqual(
        expect.arrayContaining([
          { nome: { contains: "Maria", mode: "insensitive" } },
          { paciente: { cpf: { contains: "Maria" } } },
        ]),
      );
      expect(orderBy).toEqual({ nome: "asc" });
      expect(result.data).toEqual([
        {
          id: PACIENTE,
          nome: "Maria (ficha 1)",
          email: null,
          telefone: null,
          whatsapp: "11999999999",
          cpf: CPF,
          convenio: { id: "conv-1", nome: "Unimed" },
        },
      ]);
      expect(result.total).toBe(1);
    });

    it("situação INATIVO lista vínculos encerrados desta clínica que ainda não foram anonimizados (SAASN-195)", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([]);
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      await listarPacientesClinica(CLINICA, { situacao: "INATIVO", busca: "Maria" });

      const { where } = prismaMock.clinicaPaciente.findMany.mock.calls[0][0] ?? {};
      expect(where).toMatchObject({ clinicaId: CLINICA, status: "INATIVO", anonimizadoEm: null });
      expect(prismaMock.clinicaPaciente.count.mock.calls[0][0]?.where).toEqual(where);
    });

    it("sem situação informada lista somente vínculos ATIVOS (sem filtro de anonimização)", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([]);
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      await listarPacientesClinica(CLINICA);

      const { where } = prismaMock.clinicaPaciente.findMany.mock.calls[0][0] ?? {};
      expect(where).toEqual({ clinicaId: CLINICA, status: "ATIVO" });
    });

    it("busca por CPF mascarado também procura pelos dígitos", async () => {
      prismaMock.clinicaPaciente.findMany.mockResolvedValue([]);
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      await listarPacientesClinica(CLINICA, { busca: CPF_MASCARADO });

      const { where } = prismaMock.clinicaPaciente.findMany.mock.calls[0][0] ?? {};
      expect(where?.OR).toEqual(expect.arrayContaining([{ paciente: { cpf: { contains: CPF } } }]));
    });
  });

  describe("buscarPacientePorId", () => {
    it("devolve a ficha desta clínica + CPF/sexo/nascimento globais e só os agendamentos da clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(vinculoCompleto());

      const result = await buscarPacientePorId(PACIENTE, CLINICA);

      const args = prismaMock.clinicaPaciente.findUnique.mock.calls[0][0];
      expect(args.where).toEqual(chaveVinculo());
      expect(args.select?.paciente).toEqual({
        select: {
          id: true,
          cpf: true,
          sexo: true,
          dataNascimento: true,
          agendamentos: {
            where: { clinicaId: CLINICA },
            orderBy: { dataHora: "desc" },
            take: 10,
            include: { convenio: { select: { nome: true } } },
          },
        },
      });
      expect(result).toMatchObject({
        id: PACIENTE,
        nome: "Maria (ficha da clínica 1)",
        email: "maria@clinica1.com",
        cpf: CPF,
        sexo: "FEMININO",
      });
      expect(result).not.toHaveProperty("status");
      expect(result).not.toHaveProperty("paciente");
    });

    it("paciente excluído (vínculo INATIVO) responde 404, como antes", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(vinculoCompleto("INATIVO"));
      await expect(buscarPacientePorId(PACIENTE, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
    });

    it("lança 404 quando o paciente não tem vínculo com a clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);
      await expect(buscarPacientePorId(PACIENTE, CLINICA)).rejects.toThrow(
        new AppError("Paciente não encontrado", 404),
      );
    });
  });

  describe("verificarSituacaoCpf (somente a situação, nunca dados)", () => {
    it("CPF inexistente → DISPONIVEL", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);

      await expect(verificarSituacaoCpf(CLINICA, CPF_MASCARADO)).resolves.toBe("DISPONIVEL");
      expect(prismaMock.paciente.findUnique).toHaveBeenCalledWith({ where: { cpf: CPF }, select: { id: true } });
    });

    it("CPF de identidade sem vínculo com a clínica → CADASTRADO (sem ler fichas de outras clínicas)", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: PACIENTE } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(verificarSituacaoCpf(CLINICA, CPF)).resolves.toBe("CADASTRADO");
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: chaveVinculo(),
        select: { status: true },
      });
      expect(prismaMock.clinicaPaciente.findMany).not.toHaveBeenCalled();
    });

    it("vínculo encerrado desta clínica → CADASTRADO (pode vincular de novo)", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: PACIENTE } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("INATIVO"));
      await expect(verificarSituacaoCpf(CLINICA, CPF)).resolves.toBe("CADASTRADO");
    });

    it("vínculo ATIVO desta clínica → JA_VINCULADO", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: PACIENTE } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      await expect(verificarSituacaoCpf(CLINICA, CPF)).resolves.toBe("JA_VINCULADO");
    });
  });

  describe("criarPacienteClinica (paciente NOVO)", () => {
    const novo = { nome: "Maria", cpf: CPF_MASCARADO, whatsapp: "11999999999", sexo: "FEMININO" as const };

    it("cria a identidade (CPF só dígitos, sexo, nascimento) e o vínculo ATIVO com a ficha desta clínica", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);
      prismaMock.paciente.create.mockResolvedValue({ id: PACIENTE } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(vinculoCompleto());

      await criarPacienteClinica(CLINICA, { ...novo, dataNascimento: "1990-05-20", email: "m@x.com" });

      const { data } = prismaMock.paciente.create.mock.calls[0][0];
      // A identidade global guarda SOMENTE CPF, sexo, nascimento e o e-mail de
      // identidade: a ficha (nome, contatos, endereço, documentos) fica só no vínculo.
      const { vinculos: _vinculos, ...identidade } = data;
      expect(identidade).toEqual({
        cpf: CPF,
        sexo: "FEMININO",
        dataNascimento: new Date("1990-05-20"),
        email: "m@x.com",
      });
      expect(data.vinculos).toEqual({
        create: expect.objectContaining({
          clinicaId: CLINICA,
          convenioId: null,
          status: "ATIVO",
          nome: "Maria",
          email: "m@x.com",
          whatsapp: "11999999999",
          validadeCarteira: null,
        }),
      });
      // Os dados globais não entram na ficha da clínica.
      expect(data.vinculos?.create).not.toHaveProperty("cpf");
      expect(data.vinculos?.create).not.toHaveProperty("sexo");
      expect(data.vinculos?.create).not.toHaveProperty("dataNascimento");
    });

    it("CPF já existente → 409 PACIENTE_CPF_CADASTRADO, sem vincular nem alterar nada", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: PACIENTE } as never);

      await expect(criarPacienteClinica(CLINICA, novo)).rejects.toMatchObject({
        statusCode: 409,
        codigo: "PACIENTE_CPF_CADASTRADO",
      });
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });

    it("com convênio de outra clínica responde 404 e não cria nada", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        criarPacienteClinica(CLINICA, { ...novo, convenioId: "11111111-1111-4111-8111-111111111111" }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
    });

    it("converte violação de unicidade do CPF (cadastro simultâneo) em 409 PACIENTE_CPF_CADASTRADO", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);
      prismaMock.paciente.create.mockRejectedValue(violacaoUnicidade());

      await expect(criarPacienteClinica(CLINICA, novo)).rejects.toMatchObject({
        statusCode: 409,
        codigo: "PACIENTE_CPF_CADASTRADO",
      });
    });
  });

  describe("vincularPacienteExistente", () => {
    const ficha = { cpf: CPF_MASCARADO, nome: "Maria (ficha da clínica 1)", whatsapp: "11988887777", cep: "58000000" };

    function identidadeExistente() {
      prismaMock.paciente.findUnique.mockResolvedValue({ id: PACIENTE } as never);
    }

    function solicitacao(resultado: Awaited<ReturnType<typeof consentimentos.criarSolicitacaoCompartilhamento>>) {
      vi.mocked(consentimentos.criarSolicitacaoCompartilhamento).mockResolvedValue(resultado);
    }

    beforeEach(() => {
      // 1ª consulta: vínculo existente nesta clínica (nenhum); 2ª: leitura final da ficha.
      prismaMock.clinicaPaciente.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(vinculoCompleto());
      prismaMock.clinicaPaciente.count.mockResolvedValue(1);
      solicitacao({ situacao: "SOLICITADO", aceiteId: "aceite-1", token: "token-secreto", expiraEm: EXPIRA });
      vi.mocked(consentimentos.enviarSolicitacaoPorEmail).mockResolvedValue(true);
    });

    it("cria o vínculo com a ficha DESTA clínica, sem alterar a identidade global nem outras fichas", async () => {
      identidadeExistente();

      const result = await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(prismaMock.$queryRaw).toHaveBeenCalledOnce(); // identidade bloqueada na transação
      expect(prismaMock.clinicaPaciente.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          clinicaId: CLINICA,
          pacienteId: PACIENTE,
          status: "ATIVO",
          convenioId: null,
          nome: "Maria (ficha da clínica 1)",
          whatsapp: "11988887777",
          cep: "58000000",
          email: null,
        }),
      });
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.paciente.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.updateMany).not.toHaveBeenCalled();
      expect(result.paciente.nome).toBe("Maria (ficha da clínica 1)");
    });

    it("descarta CPF/sexo/nascimento manipulados: a ficha não recebe dados globais", async () => {
      identidadeExistente();

      await vincularPacienteExistente(CLINICA, USUARIO, {
        ...ficha,
        ...({ sexo: "MASCULINO", dataNascimento: "2000-01-01" } as object),
      });

      const { data } = prismaMock.clinicaPaciente.create.mock.calls[0][0];
      expect(data).not.toHaveProperty("sexo");
      expect(data).not.toHaveProperty("dataNascimento");
      expect(data).not.toHaveProperty("cpf");
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });

    it("cria a solicitação de consentimento na MESMA transação e envia o e-mail depois do commit", async () => {
      identidadeExistente();

      const result = await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(consentimentos.criarSolicitacaoCompartilhamento).toHaveBeenCalledWith(prismaMock, {
        pacienteId: PACIENTE,
        clinicaSolicitanteId: CLINICA,
        solicitadoPorUsuarioId: USUARIO,
      });
      expect(consentimentos.enviarSolicitacaoPorEmail).toHaveBeenCalledWith({
        aceiteId: "aceite-1",
        pacienteId: PACIENTE,
        clinicaSolicitanteId: CLINICA,
        token: "token-secreto",
        expiraEm: EXPIRA,
      });
      expect(result.consentimento).toEqual({ situacao: "SOLICITADO", emailEnviado: true });
      // O token nunca é devolvido à clínica.
      expect(JSON.stringify(result)).not.toContain("token-secreto");
    });

    it("falha no envio do e-mail não desfaz o vínculo: informa emailEnviado = false", async () => {
      identidadeExistente();
      vi.mocked(consentimentos.enviarSolicitacaoPorEmail).mockResolvedValue(false);

      const result = await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(result.consentimento).toEqual({ situacao: "SOLICITADO", emailEnviado: false });
      expect(prismaMock.clinicaPaciente.create).toHaveBeenCalledOnce();
    });

    it("aceite já vigente para esta clínica: não cria solicitação nem envia e-mail", async () => {
      identidadeExistente();
      solicitacao({ situacao: "JA_AUTORIZADO" });

      const result = await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(result.consentimento).toEqual({ situacao: "JA_AUTORIZADO", emailEnviado: false });
      expect(consentimentos.enviarSolicitacaoPorEmail).not.toHaveBeenCalled();
    });

    it("paciente sem vínculo com nenhuma outra clínica: não solicita consentimento", async () => {
      identidadeExistente();
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      const result = await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(prismaMock.clinicaPaciente.count).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, clinicaId: { not: CLINICA } },
      });
      expect(consentimentos.criarSolicitacaoCompartilhamento).not.toHaveBeenCalled();
      expect(result.consentimento).toEqual({ situacao: "NAO_NECESSARIO", emailEnviado: false });
    });

    it("vínculo encerrado desta clínica é reativado com a NOVA ficha informada", async () => {
      identidadeExistente();
      prismaMock.clinicaPaciente.findUnique.mockReset();
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("INATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());

      await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: expect.objectContaining({ status: "ATIVO", nome: "Maria (ficha da clínica 1)", convenioId: null }),
      });
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });

    it("ficha anonimizada desta clínica é reposta com a NOVA ficha e a marca de anonimização é limpa (SAASN-195)", async () => {
      identidadeExistente();
      prismaMock.clinicaPaciente.findUnique.mockReset();
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("INATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());

      await vincularPacienteExistente(CLINICA, USUARIO, ficha);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: expect.objectContaining({
          status: "ATIVO",
          nome: "Maria (ficha da clínica 1)",
          inativadoEm: null,
          anonimizadoEm: null,
          anonimizadoPorUsuarioId: null,
        }),
      });
    });

    it("paciente já ATIVO nesta clínica → 409, sem gravar nada", async () => {
      identidadeExistente();
      prismaMock.clinicaPaciente.findUnique.mockReset();
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));

      await expect(vincularPacienteExistente(CLINICA, USUARIO, ficha)).rejects.toMatchObject({ statusCode: 409 });
      expect(prismaMock.clinicaPaciente.create).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
      expect(consentimentos.criarSolicitacaoCompartilhamento).not.toHaveBeenCalled();
    });

    it("vinculação simultânea da mesma clínica (unicidade clínica+paciente) → 409", async () => {
      identidadeExistente();
      prismaMock.clinicaPaciente.create.mockRejectedValue(violacaoUnicidade());

      await expect(vincularPacienteExistente(CLINICA, USUARIO, ficha)).rejects.toMatchObject({ statusCode: 409 });
      expect(consentimentos.enviarSolicitacaoPorEmail).not.toHaveBeenCalled();
    });

    it("CPF sem identidade → 404, sem gravar nada", async () => {
      prismaMock.paciente.findUnique.mockResolvedValue(null);

      await expect(vincularPacienteExistente(CLINICA, USUARIO, ficha)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
    });
  });

  describe("editarPacienteClinica (ficha desta clínica)", () => {
    beforeEach(() => {
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("ATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());
    });

    it("atualização parcial: grava somente os campos enviados, na ficha desta clínica", async () => {
      await editarPacienteClinica(PACIENTE, CLINICA, { nome: "Maria S.", cep: "58000-000" });

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { nome: "Maria S.", cep: "58000-000" },
      });
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.updateMany).not.toHaveBeenCalled();
    });

    it("null limpa o campo; ausente não altera (não zera campos não enviados)", async () => {
      await editarPacienteClinica(PACIENTE, CLINICA, { email: null, validadeCarteira: null, convenioId: null });

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { email: null, validadeCarteira: null, convenioId: null },
      });
    });

    it("datas da ficha são convertidas e o convênio é gravado no vínculo", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue({ id: "conv-1" } as never);

      await editarPacienteClinica(PACIENTE, CLINICA, { validadeCarteira: "2027-01-31", convenioId: "conv-1" });

      expect(prismaMock.convenio.findFirst).toHaveBeenCalledWith({
        where: { id: "conv-1", clinicaId: CLINICA },
        select: { id: true },
      });
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: { validadeCarteira: new Date("2027-01-31"), convenioId: "conv-1" },
      });
    });

    it("CPF, sexo e nascimento manipulados no payload nunca chegam à identidade global", async () => {
      await editarPacienteClinica(PACIENTE, CLINICA, {
        nome: "Maria",
        ...({ cpf: "11111111111", sexo: "MASCULINO", dataNascimento: "2000-01-01" } as object),
      });

      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({ where: chaveVinculo(), data: { nome: "Maria" } });
    });

    it("payload sem campos não grava nada", async () => {
      await editarPacienteClinica(PACIENTE, CLINICA, {});
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });

    it("convênio de outra clínica responde 404 sem gravar", async () => {
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        editarPacienteClinica(PACIENTE, CLINICA, { convenioId: "conv-de-outra-clinica" }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });

    it("com vínculo INATIVO responde 404 e não altera nada", async () => {
      prismaMock.clinicaPaciente.findUnique.mockReset();
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("INATIVO"));

      await expect(editarPacienteClinica(PACIENTE, CLINICA, { nome: "X" })).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });
  });

  describe("corrigirIdentidadePaciente (correção controlada dos dados globais)", () => {
    beforeEach(() => {
      prismaMock.clinicaPaciente.findUnique
        .mockResolvedValueOnce(statusVinculo("ATIVO"))
        .mockResolvedValueOnce(vinculoCompleto());
    });

    it("paciente exclusivo desta clínica: corrige CPF (normalizado), sexo, nascimento e e-mail de identidade", async () => {
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);

      await corrigirIdentidadePaciente(PACIENTE, CLINICA, {
        cpf: CPF_MASCARADO,
        sexo: "FEMININO",
        dataNascimento: "1990-05-20",
        email: "identidade@x.com",
      });

      expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
      expect(prismaMock.clinicaPaciente.count).toHaveBeenCalledWith({
        where: { pacienteId: PACIENTE, clinicaId: { not: CLINICA } },
      });
      expect(prismaMock.paciente.update).toHaveBeenCalledWith({
        where: { id: PACIENTE },
        data: { cpf: CPF, sexo: "FEMININO", dataNascimento: new Date("1990-05-20"), email: "identidade@x.com" },
      });
    });

    it("paciente vinculado a outra clínica: 409 IDENTIDADE_COMPARTILHADA, sem alterar nada", async () => {
      prismaMock.clinicaPaciente.count.mockResolvedValue(1);

      await expect(
        corrigirIdentidadePaciente(PACIENTE, CLINICA, { dataNascimento: "1990-05-20" }),
      ).rejects.toMatchObject({ statusCode: 409, codigo: "IDENTIDADE_COMPARTILHADA" });
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });

    it("CPF de outro paciente (unicidade) → 409", async () => {
      prismaMock.clinicaPaciente.count.mockResolvedValue(0);
      prismaMock.paciente.update.mockRejectedValue(violacaoUnicidade());

      await expect(corrigirIdentidadePaciente(PACIENTE, CLINICA, { cpf: CPF })).rejects.toMatchObject({
        statusCode: 409,
      });
    });

    it("sem vínculo ATIVO com a clínica: 404", async () => {
      prismaMock.clinicaPaciente.findUnique.mockReset();
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(corrigirIdentidadePaciente(PACIENTE, OUTRA_CLINICA, { sexo: "MASCULINO" })).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
    });
  });

  describe("encerrarVinculoPaciente", () => {
    it("marca o vínculo como INATIVO e nunca exclui a identidade do paciente", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.clinicaPaciente.update.mockResolvedValue({} as never);

      await encerrarVinculoPaciente(PACIENTE, CLINICA);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        // A data inicia a carência para liberar a vaga de alimento presa (SAASN-241).
        data: { status: "INATIVO", inativadoEm: expect.any(Date) },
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

  describe("previaAnonimizacaoPaciente (SAASN-195)", () => {
    it("conta somente os agendamentos FUTUROS do paciente nesta clínica", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.agendamento.count.mockResolvedValue(3);

      const antes = Date.now();
      await expect(previaAnonimizacaoPaciente(PACIENTE, CLINICA)).resolves.toEqual({ agendamentosFuturos: 3 });

      const { where } = prismaMock.agendamento.count.mock.calls[0][0] as {
        where: { clinicaId: string; pacienteId: string; dataHora: { gte: Date } };
      };
      expect(where.clinicaId).toBe(CLINICA);
      expect(where.pacienteId).toBe(PACIENTE);
      expect(where.dataHora.gte.getTime()).toBeGreaterThanOrEqual(antes);
    });

    it("também vale para vínculo já encerrado (INATIVO)", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("INATIVO"));
      prismaMock.agendamento.count.mockResolvedValue(0);

      await expect(previaAnonimizacaoPaciente(PACIENTE, CLINICA)).resolves.toEqual({ agendamentosFuturos: 0 });
    });

    it("responde 404 sem vínculo nesta clínica, sem consultar a agenda", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(previaAnonimizacaoPaciente(PACIENTE, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.agendamento.count).not.toHaveBeenCalled();
    });
  });

  describe("anonimizarFichaPaciente (LGPD art. 18, VI — SAASN-195)", () => {
    function vinculoParaAnonimizar(status: "ATIVO" | "INATIVO" = "ATIVO", anonimizadoEm: Date | null = null) {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status, anonimizadoEm } as never);
    }

    beforeEach(() => {
      prismaMock.$queryRaw.mockResolvedValue([] as never);
      prismaMock.agendamento.deleteMany.mockResolvedValue({ count: 2 });
      prismaMock.agendamento.updateMany.mockResolvedValue({ count: 1 });
      prismaMock.clinicaPaciente.update.mockResolvedValue({} as never);
    });

    it("apaga os dados pessoais da ficha desta clínica, encerra o vínculo e registra quem e quando", async () => {
      vinculoParaAnonimizar();

      await anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledTimes(1);
      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledWith({
        where: chaveVinculo(),
        data: {
          nome: NOME_PACIENTE_ANONIMIZADO,
          email: null,
          telefone: null,
          whatsapp: null,
          identidade: null,
          ufIdentidade: null,
          orgaoExpedidor: null,
          endereco: null,
          bairro: null,
          municipio: null,
          uf: null,
          cep: null,
          profissao: null,
          escolaridade: null,
          nomeMae: null,
          numeroCarteira: null,
          validadeCarteira: null,
          convenioId: null,
          status: "INATIVO",
          inativadoEm: expect.any(Date),
          anonimizadoEm: expect.any(Date),
          anonimizadoPorUsuarioId: USUARIO,
        },
      });
    });

    it("apaga os agendamentos FUTUROS desta clínica e só limpa a observação dos passados", async () => {
      vinculoParaAnonimizar();

      const result = await anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO);

      const { anonimizadoEm } = prismaMock.clinicaPaciente.update.mock.calls[0][0].data as { anonimizadoEm: Date };
      expect(prismaMock.agendamento.deleteMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, pacienteId: PACIENTE, dataHora: { gte: anonimizadoEm } },
      });
      expect(prismaMock.agendamento.updateMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, pacienteId: PACIENTE, dataHora: { lt: anonimizadoEm }, observacao: { not: null } },
        data: { observacao: null },
      });
      expect(prismaMock.agendamento.delete).not.toHaveBeenCalled();
      expect(result).toEqual({ agendamentosExcluidos: 2 });
    });

    it("executa tudo em uma única transação, com a identidade bloqueada", async () => {
      vinculoParaAnonimizar();

      await anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO);

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(prismaMock.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it("nunca altera nem apaga a identidade global, outras fichas ou o histórico clínico", async () => {
      vinculoParaAnonimizar();

      await anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO);

      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.paciente.delete).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.delete).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.evolucaoClinica.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.medida.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.deleteMany).not.toHaveBeenCalled();
    });

    it("também anonimiza um vínculo já encerrado (INATIVO), mantendo a data da inativação", async () => {
      const inativadoEm = new Date("2026-11-20");
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "INATIVO", anonimizadoEm: null, inativadoEm } as never);

      await anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO);

      expect(prismaMock.clinicaPaciente.update).toHaveBeenCalledTimes(1);
      expect(prismaMock.clinicaPaciente.update.mock.calls[0][0].data).toMatchObject({ inativadoEm });
    });

    it("responde 404 sem vínculo nesta clínica, sem gravar nada", async () => {
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(null);

      await expect(anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.agendamento.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });

    it("responde 409 quando a ficha já foi anonimizada, sem gravar nada", async () => {
      vinculoParaAnonimizar("INATIVO", new Date("2026-12-01"));

      await expect(anonimizarFichaPaciente(PACIENTE, CLINICA, USUARIO)).rejects.toMatchObject({ statusCode: 409 });
      expect(prismaMock.agendamento.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.update).not.toHaveBeenCalled();
    });
  });

  describe("pegarNomePacienteDoQuestionario (tela pública do questionário)", () => {
    const QUESTIONARIO = "questionario-1";
    const CLINICA_QUESTIONARIO = "clinica-do-questionario";

    it("devolve o nome da ficha da clínica dona do questionário, só com vínculo ATIVO", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: CLINICA_QUESTIONARIO } as never);
      prismaMock.clinicaPaciente.findFirst.mockResolvedValue({ nome: "Ana da Ficha" } as never);

      await expect(pegarNomePacienteDoQuestionario(PACIENTE, QUESTIONARIO)).resolves.toBe("Ana da Ficha");

      expect(prismaMock.questionario.findUnique).toHaveBeenCalledWith({
        where: { id: QUESTIONARIO },
        select: { clinicaId: true },
      });
      expect(prismaMock.clinicaPaciente.findFirst).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA_QUESTIONARIO, pacienteId: PACIENTE, status: "ATIVO" },
        select: { nome: true },
      });
      // Nunca lê a identidade global.
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
    });

    it("vínculo encerrado ou ficha anonimizada (sempre INATIVO) → 404", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: CLINICA_QUESTIONARIO } as never);
      prismaMock.clinicaPaciente.findFirst.mockResolvedValue(null);

      await expect(pegarNomePacienteDoQuestionario(PACIENTE, QUESTIONARIO)).rejects.toMatchObject({
        statusCode: 404,
        message: "Paciente não encontrado",
      });
    });

    it("questionário inexistente → mesmo 404, sem consultar o vínculo", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(null);

      await expect(pegarNomePacienteDoQuestionario(PACIENTE, QUESTIONARIO)).rejects.toMatchObject({
        statusCode: 404,
        message: "Paciente não encontrado",
      });
      expect(prismaMock.clinicaPaciente.findFirst).not.toHaveBeenCalled();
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

    it("não registra nem altera consentimento de compartilhamento (nenhuma escrita além da avaliação)", async () => {
      prismaMock.questionario.findUnique.mockResolvedValue(questionario());
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue(statusVinculo("ATIVO"));
      prismaMock.avaliacao.create.mockResolvedValue({ id: "nova-avaliacao" } as never);

      await criarAvaliacaoPaciente(PACIENTE, QUESTIONARIO, {
        respostas: [{ perguntaId: "p1", nota: 1 }],
        ...({ consentimentoCompartilhamento: true } as object),
      });

      expect(prismaMock.paciente.update).not.toHaveBeenCalled();
      expect(prismaMock.paciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.aceiteTermo.create).not.toHaveBeenCalled();
      expect(prismaMock.aceiteTermo.updateMany).not.toHaveBeenCalled();
      expect(prismaMock.avaliacao.create.mock.calls[0][0].data).not.toHaveProperty("consentimentoCompartilhamento");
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
  });

  describe("pegarAvaliacoesPaciente", () => {
    it("deve repassar a chamada para avaliacoesService", async () => {
      await pegarAvaliacoesPaciente(PACIENTE, CLINICA, 1, 10);
      expect(avaliacoesService.pegarAvaliacoesPorPacienteId).toHaveBeenCalledWith(PACIENTE, CLINICA, 1, 10);
    });
  });
});
