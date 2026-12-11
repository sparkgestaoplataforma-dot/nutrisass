import { describe, it, expect, vi, beforeEach } from "vitest";
import type { CreateAgendamentoInput } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import {
  pegarAgendamentosDia,
  criarAgendamento,
  editarAgendamento,
  alterarStatusAgendamento,
  excluirAgendamento,
  obterDadosGuiaTiss,
} from "./agenda.service";

const CLINICA = "550e8400-e29b-41d4-a716-446655440000";
const USUARIO = "550e8400-e29b-41d4-a716-446655440001";
const PACIENTE = "550e8400-e29b-41d4-a716-446655440002";
const AGENDAMENTO = "550e8400-e29b-41d4-a716-446655440003";
const NUTRI = "550e8400-e29b-41d4-a716-446655440004";
const OUTRO_NUTRI = "550e8400-e29b-41d4-a716-446655440005";
const OUTRO_PACIENTE = "550e8400-e29b-41d4-a716-446655440006";
const CONVENIO = "550e8400-e29b-41d4-a716-446655440007";
const OUTRA_CLINICA = "550e8400-e29b-41d4-a716-446655440099";

const MSG_CONFLITO_CLINICA =
  "Já existe um agendamento ativo para este nutricionista neste horário. Caso deseje marcar no mesmo horário, utilize a opção de Encaixe.";
const MSG_CONFLITO_OUTRA_CLINICA = "O profissional não está disponível neste horário.";
const STATUS_INATIVOS = ["CANCELADO", "NAO_COMPARECEU", "DESISTIU", "REMARCOU"];

const DATA_HORA = "2026-05-12T10:00:00Z";

function input(overrides: Partial<CreateAgendamentoInput> = {}): CreateAgendamentoInput {
  return {
    pacienteId: PACIENTE,
    // Valor enviado pelo cliente: nunca deve ser usado como autor do agendamento.
    criadoPorUsuarioId: OUTRO_NUTRI,
    nutricionistaId: NUTRI,
    dataHora: DATA_HORA,
    tipo: "CONSULTA",
    status: "AGENDADO",
    encaixe: false,
    ...overrides,
  };
}

function vinculoPaciente(status: "ATIVO" | "INATIVO" | null) {
  prismaMock.clinicaPaciente.findUnique.mockResolvedValue(status ? ({ status } as never) : null);
}

function vinculoProfissional(
  perfil: "PROPRIETARIO" | "NUTRICIONISTA" | "ADMIN" | "SECRETARIA",
  status = "ATIVO",
) {
  prismaMock.clinicaUsuario.findUnique.mockResolvedValue({
    perfil,
    status,
    usuario: { email: "nutri@x.com" },
    clinica: { tipo: "CLINICA" },
  } as never);
}

function consultaVinculoProfissional(usuarioId: string) {
  return {
    where: { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId } },
    select: {
      perfil: true,
      status: true,
      usuario: { select: { email: true } },
      clinica: { select: { tipo: true, ativa: true } },
    },
  };
}

/** Dados cadastrais do paciente: ficha DESTA clínica (vínculo), nunca a identidade global. */
const pacienteNaClinica = (campos: Record<string, true>) => ({
  select: { id: true, vinculos: { where: { clinicaId: CLINICA }, select: campos, take: 1 } },
});

const includeCriacao = {
  paciente: pacienteNaClinica({ nome: true, telefone: true }),
  convenio: { select: { id: true, nome: true } },
};

/** Paciente como o Prisma devolve com `pacienteNaClinica` (ficha da clínica no vínculo). */
const PACIENTE_COM_FICHA = { id: PACIENTE, vinculos: [{ nome: "Maria (ficha da clínica)", telefone: "8399" }] };

describe("agenda.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.agendamento.findFirst.mockResolvedValue(null);
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
  });

  /** IDs de profissionais bloqueados (SELECT ... FOR UPDATE), na ordem das chamadas. */
  function profissionaisBloqueados(): string[] {
    return prismaMock.$queryRaw.mock.calls.map((c) => (c as unknown[])[1] as string);
  }

  describe("concorrência na checagem de conflito (SAASN-185)", () => {
    it("criação: bloqueia o profissional e faz checagem + gravação na mesma transação", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.create.mockResolvedValue({ paciente: { id: "p", vinculos: [] } } as never);

      await criarAgendamento(input(), USUARIO, CLINICA);

      expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
      expect(profissionaisBloqueados()).toEqual([input().nutricionistaId]);
      const lock = prismaMock.$queryRaw.mock.invocationCallOrder[0];
      expect(lock).toBeLessThan(prismaMock.agendamento.findFirst.mock.invocationCallOrder.at(-1)!);
      expect(prismaMock.agendamento.findFirst.mock.invocationCallOrder.at(-1)!).toBeLessThan(
        prismaMock.agendamento.create.mock.invocationCallOrder[0],
      );
    });

    it("conflito dentro da transação não grava", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.findFirst.mockResolvedValue({ clinicaId: CLINICA } as never);

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({ statusCode: 400 });
      expect(profissionaisBloqueados()).toHaveLength(1);
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("edição com troca de profissional bloqueia os dois, em ordem estável", async () => {
      prismaMock.agendamento.findFirst
        .mockResolvedValueOnce({ id: "ag", clinicaId: CLINICA, nutricionistaId: "zzz", pacienteId: "p",
          dataHora: new Date("2026-12-10T10:00:00Z"), encaixe: false } as never)
        .mockResolvedValue(null);
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.update.mockResolvedValue({ paciente: { id: "p", vinculos: [] } } as never);

      await editarAgendamento("ag", { nutricionistaId: "aaa" } as never, CLINICA);

      expect(profissionaisBloqueados()).toEqual(["aaa", "zzz"]);
      expect(prismaMock.agendamento.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ nutricionistaId: "aaa" }) }),
      );
    });

    it("reativação de status bloqueia o profissional antes de checar o conflito", async () => {
      prismaMock.agendamento.findFirst
        .mockResolvedValueOnce({ id: "ag", clinicaId: CLINICA, nutricionistaId: "n1", status: "CANCELADO",
          dataHora: new Date("2026-12-10T10:00:00Z"), encaixe: false } as never)
        .mockResolvedValue(null);
      prismaMock.agendamento.update.mockResolvedValue({ paciente: { id: "p", vinculos: [] } } as never);

      await alterarStatusAgendamento("ag", { status: "AGENDADO" } as never, CLINICA);

      expect(profissionaisBloqueados()).toEqual(["n1"]);
    });
  });

  describe("pegarAgendamentosDia", () => {
    it("filtra a agenda do dia pela clínica e pelo profissional", async () => {
      prismaMock.agendamento.findMany.mockResolvedValue([{ id: AGENDAMENTO, paciente: PACIENTE_COM_FICHA }] as never);

      const result = await pegarAgendamentosDia("2026-05-12", CLINICA, NUTRI);

      expect(prismaMock.agendamento.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            clinicaId: CLINICA,
            nutricionistaId: NUTRI,
            dataHora: { gte: expect.any(Date), lte: expect.any(Date) },
          },
          orderBy: { dataHora: "asc" },
        }),
      );
      expect(result).toHaveLength(1);
      // Nome e telefone vêm da ficha da clínica, achatados no formato da tela.
      expect(prismaMock.agendamento.findMany.mock.calls[0][0]?.include?.paciente).toEqual(
        pacienteNaClinica({ nome: true, telefone: true, email: true }),
      );
      expect(result[0].paciente).toEqual({ id: PACIENTE, nome: "Maria (ficha da clínica)", telefone: "8399" });
    });
  });

  describe("criarAgendamento", () => {
    it("valida vínculos, grava clinicaId da sessão e usa o usuarioId do argumento como autor", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.convenio.findFirst.mockResolvedValue({ id: CONVENIO } as never);
      prismaMock.agendamento.create.mockResolvedValue({ id: "novo", paciente: PACIENTE_COM_FICHA } as never);

      const result = await criarAgendamento(
        input({ convenioId: CONVENIO, observacao: "Primeira consulta" }),
        USUARIO,
        CLINICA,
      );

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_pacienteId: { clinicaId: CLINICA, pacienteId: PACIENTE } },
        select: { status: true },
      });
      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith(consultaVinculoProfissional(NUTRI));
      expect(prismaMock.convenio.findFirst).toHaveBeenCalledWith({
        where: { id: CONVENIO, clinicaId: CLINICA },
        select: { id: true },
      });
      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith({
        where: {
          nutricionistaId: NUTRI,
          dataHora: new Date(DATA_HORA),
          status: { notIn: STATUS_INATIVOS },
          OR: [{ clinicaId: { not: CLINICA } }, { clinicaId: CLINICA, encaixe: false }],
        },
        select: { clinicaId: true },
      });
      expect(prismaMock.agendamento.create).toHaveBeenCalledWith({
        data: {
          clinicaId: CLINICA,
          pacienteId: PACIENTE,
          criadoPorUsuarioId: USUARIO,
          nutricionistaId: NUTRI,
          convenioId: CONVENIO,
          dataHora: new Date(DATA_HORA),
          tipo: "CONSULTA",
          status: "AGENDADO",
          encaixe: false,
          observacao: "Primeira consulta",
        },
        include: includeCriacao,
      });
      expect(result.id).toBe("novo");
    });

    it("responde 404 se o paciente não tiver vínculo ATIVO com a clínica", async () => {
      vinculoPaciente(null);

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({
        statusCode: 404,
        message: "Paciente não encontrado",
      });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("responde 404 se o paciente tiver vínculo INATIVO", async () => {
      vinculoPaciente("INATIVO");

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("responde 404 se o profissional não tiver vínculo ATIVO com a clínica", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA", "INATIVO");

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({
        statusCode: 404,
        message: "Profissional não encontrado",
      });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("deve aceitar o PROPRIETARIO como profissional de atendimento da agenda", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("PROPRIETARIO");
      prismaMock.agendamento.create.mockResolvedValue({ paciente: { id: "p", vinculos: [] } } as never);

      await criarAgendamento(input(), USUARIO, CLINICA);

      expect(prismaMock.agendamento.create).toHaveBeenCalledTimes(1);
    });

    it("responde 404 se o profissional for SECRETARIA na clínica", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("SECRETARIA");

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({
        statusCode: 404,
        message: "Profissional não encontrado",
      });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("responde 404 se o convênio for de outra clínica", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("ADMIN");
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        criarAgendamento(input({ convenioId: CONVENIO }), USUARIO, CLINICA),
      ).rejects.toMatchObject({ statusCode: 404, message: "Convênio não encontrado" });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("bloqueia conflito na própria clínica quando não é encaixe", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.findFirst.mockResolvedValue({ clinicaId: CLINICA } as never);

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({
        statusCode: 400,
        message: MSG_CONFLITO_CLINICA,
      });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("encaixe ignora conflitos da própria clínica, mas considera qualquer agendamento (inclusive encaixe) de outras clínicas", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.findFirst.mockResolvedValue(null);
      prismaMock.agendamento.create.mockResolvedValue({ id: "novo_encaixe", paciente: PACIENTE_COM_FICHA } as never);

      const result = await criarAgendamento(input({ encaixe: true }), USUARIO, CLINICA);

      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith({
        where: {
          nutricionistaId: NUTRI,
          dataHora: new Date(DATA_HORA),
          status: { notIn: STATUS_INATIVOS },
          OR: [{ clinicaId: { not: CLINICA } }],
        },
        select: { clinicaId: true },
      });
      expect(result.id).toBe("novo_encaixe");
    });

    it("conflito em outra clínica bloqueia com mensagem genérica, mesmo com encaixe", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.findFirst.mockResolvedValue({ clinicaId: OUTRA_CLINICA } as never);

      await expect(
        criarAgendamento(input({ encaixe: true }), USUARIO, CLINICA),
      ).rejects.toMatchObject({ statusCode: 400, message: MSG_CONFLITO_OUTRA_CLINICA });
      expect(prismaMock.agendamento.create).not.toHaveBeenCalled();
    });

    it("conflito em outra clínica bloqueia com mensagem genérica sem encaixe", async () => {
      vinculoPaciente("ATIVO");
      vinculoProfissional("NUTRICIONISTA");
      prismaMock.agendamento.findFirst.mockResolvedValue({ clinicaId: OUTRA_CLINICA } as never);

      await expect(criarAgendamento(input(), USUARIO, CLINICA)).rejects.toMatchObject({
        statusCode: 400,
        message: MSG_CONFLITO_OUTRA_CLINICA,
      });
    });
  });

  describe("editarAgendamento", () => {
    const existente = {
      id: AGENDAMENTO,
      clinicaId: CLINICA,
      pacienteId: PACIENTE,
      nutricionistaId: NUTRI,
      dataHora: new Date(DATA_HORA),
      encaixe: false,
    };

    it("responde 404 para agendamento de outra clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue(null);

      await expect(
        editarAgendamento(AGENDAMENTO, { observacao: "x" }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO, clinicaId: CLINICA },
      });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });

    it("edita campos simples sem revalidar paciente/profissional inalterados", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValueOnce(existente as never).mockResolvedValueOnce(null);
      prismaMock.agendamento.update.mockResolvedValue({ id: AGENDAMENTO, paciente: PACIENTE_COM_FICHA } as never);

      await editarAgendamento(
        AGENDAMENTO,
        { observacao: "teste", pacienteId: PACIENTE, nutricionistaId: NUTRI },
        CLINICA,
      );

      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.agendamento.update).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO },
        data: { pacienteId: PACIENTE, nutricionistaId: NUTRI, observacao: "teste" },
        include: {
          paciente: pacienteNaClinica({ nome: true, telefone: true, email: true }),
          convenio: { select: { id: true, nome: true } },
        },
      });
    });

    it("troca de profissional e paciente valida os novos vínculos e persiste nutricionistaId", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValueOnce(existente as never).mockResolvedValueOnce(null);
      vinculoPaciente("ATIVO");
      vinculoProfissional("ADMIN");
      prismaMock.agendamento.update.mockResolvedValue({ id: AGENDAMENTO, paciente: PACIENTE_COM_FICHA } as never);

      await editarAgendamento(
        AGENDAMENTO,
        { pacienteId: OUTRO_PACIENTE, nutricionistaId: OUTRO_NUTRI },
        CLINICA,
      );

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_pacienteId: { clinicaId: CLINICA, pacienteId: OUTRO_PACIENTE } },
        select: { status: true },
      });
      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith(
        consultaVinculoProfissional(OUTRO_NUTRI),
      );
      expect(prismaMock.agendamento.findFirst).toHaveBeenNthCalledWith(2, {
        where: {
          nutricionistaId: OUTRO_NUTRI,
          dataHora: new Date(DATA_HORA),
          status: { notIn: STATUS_INATIVOS },
          id: { not: AGENDAMENTO },
          OR: [{ clinicaId: { not: CLINICA } }, { clinicaId: CLINICA, encaixe: false }],
        },
        select: { clinicaId: true },
      });
      expect(prismaMock.agendamento.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: AGENDAMENTO },
          data: { pacienteId: OUTRO_PACIENTE, nutricionistaId: OUTRO_NUTRI },
        }),
      );
    });

    it("troca para profissional sem vínculo ATIVO responde 404 e não atualiza", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValueOnce(existente as never);
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);

      await expect(
        editarAgendamento(AGENDAMENTO, { nutricionistaId: OUTRO_NUTRI }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 404, message: "Profissional não encontrado" });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });

    it("troca para paciente sem vínculo responde 404 e não atualiza", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValueOnce(existente as never);
      vinculoPaciente(null);

      await expect(
        editarAgendamento(AGENDAMENTO, { pacienteId: OUTRO_PACIENTE }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 404, message: "Paciente não encontrado" });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });

    it("convênio de outra clínica na edição responde 404", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValueOnce(existente as never);
      prismaMock.convenio.findFirst.mockResolvedValue(null);

      await expect(
        editarAgendamento(AGENDAMENTO, { convenioId: CONVENIO }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 404, message: "Convênio não encontrado" });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });

    it("permite alterar de encaixe para normal se não houver outro normal ativo", async () => {
      prismaMock.agendamento.findFirst
        .mockResolvedValueOnce({ ...existente, encaixe: true } as never)
        .mockResolvedValueOnce(null);
      prismaMock.agendamento.update.mockResolvedValue({ id: AGENDAMENTO, encaixe: false, paciente: PACIENTE_COM_FICHA } as never);

      const result = await editarAgendamento(AGENDAMENTO, { encaixe: false }, CLINICA);

      expect(result.encaixe).toBe(false);
      expect(prismaMock.agendamento.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { encaixe: false } }),
      );
    });

    it("conflito em outra clínica bloqueia a edição", async () => {
      prismaMock.agendamento.findFirst
        .mockResolvedValueOnce(existente as never)
        .mockResolvedValueOnce({ clinicaId: OUTRA_CLINICA } as never);

      await expect(
        editarAgendamento(AGENDAMENTO, { dataHora: "2026-05-12T11:00:00Z" }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 400, message: MSG_CONFLITO_OUTRA_CLINICA });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });
  });

  describe("alterarStatusAgendamento", () => {
    it("altera o status de agendamento da própria clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue({
        id: AGENDAMENTO,
        status: "AGENDADO",
        nutricionistaId: NUTRI,
        dataHora: new Date(DATA_HORA),
        encaixe: false,
      } as never);
      prismaMock.agendamento.update.mockResolvedValue({ id: AGENDAMENTO, status: "PRESENTE", paciente: PACIENTE_COM_FICHA } as never);

      const result = await alterarStatusAgendamento(AGENDAMENTO, { status: "PRESENTE" }, CLINICA);

      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO, clinicaId: CLINICA },
      });
      expect(prismaMock.agendamento.update).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO },
        data: { status: "PRESENTE" },
        include: includeCriacao,
      });
      expect(result.status).toBe("PRESENTE");
    });

    it("reativar agendamento cancelado verifica conflito de horário", async () => {
      prismaMock.agendamento.findFirst
        .mockResolvedValueOnce({
          id: AGENDAMENTO,
          status: "CANCELADO",
          nutricionistaId: NUTRI,
          dataHora: new Date(DATA_HORA),
          encaixe: false,
        } as never)
        .mockResolvedValueOnce({ clinicaId: CLINICA } as never);

      await expect(
        alterarStatusAgendamento(AGENDAMENTO, { status: "AGENDADO" }, CLINICA),
      ).rejects.toMatchObject({ statusCode: 400, message: MSG_CONFLITO_CLINICA });
      expect(prismaMock.agendamento.update).not.toHaveBeenCalled();
    });
  });

  describe("excluirAgendamento", () => {
    it("exclui agendamento da própria clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue({ id: AGENDAMENTO } as never);
      prismaMock.agendamento.delete.mockResolvedValue({ paciente: PACIENTE_COM_FICHA } as never);

      await excluirAgendamento(AGENDAMENTO, CLINICA);

      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO, clinicaId: CLINICA },
      });
      expect(prismaMock.agendamento.delete).toHaveBeenCalledWith({
        where: { id: AGENDAMENTO },
        include: { paciente: pacienteNaClinica({ nome: true }) },
      });
    });

    it("responde 404 para agendamento de outra clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue(null);

      await expect(excluirAgendamento(AGENDAMENTO, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.agendamento.delete).not.toHaveBeenCalled();
    });
  });

  describe("obterDadosGuiaTiss", () => {
    it("resolve convênio do paciente e perfis dos profissionais pelos vínculos desta clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue({
        id: AGENDAMENTO,
        pacienteId: PACIENTE,
        nutricionistaId: NUTRI,
        criadoPorUsuarioId: USUARIO,
        paciente: { id: PACIENTE, cpf: "12345678909", sexo: "FEMININO", dataNascimento: null },
        nutricionista: { id: NUTRI, nome: "Dra. Nutri", crn: "CRN-1 4567" },
        criadoPor: { id: USUARIO, nome: "Secretária", crn: null },
      } as never);
      prismaMock.clinicaPaciente.findUnique.mockResolvedValue({
        nome: "Maria (ficha da clínica)",
        numeroCarteira: "123",
        convenio: { id: CONVENIO, nome: "Unimed" },
      } as never);
      prismaMock.clinicaUsuario.findMany.mockResolvedValue([
        { usuarioId: NUTRI, perfil: "NUTRICIONISTA" },
        { usuarioId: USUARIO, perfil: "SECRETARIA" },
      ] as never);

      const res = await obterDadosGuiaTiss(AGENDAMENTO, CLINICA);

      expect(prismaMock.agendamento.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: AGENDAMENTO, clinicaId: CLINICA },
          include: expect.objectContaining({
            nutricionista: { select: { id: true, nome: true, crn: true } },
            criadoPor: { select: { id: true, nome: true, crn: true } },
          }),
        }),
      );
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith({
        where: { clinicaId_pacienteId: { clinicaId: CLINICA, pacienteId: PACIENTE } },
        select: expect.objectContaining({ nome: true, numeroCarteira: true, validadeCarteira: true, convenio: true }),
      });
      // Identidade global (CPF) + ficha cadastral DESTA clínica.
      expect(res.paciente).toMatchObject({ id: PACIENTE, cpf: "12345678909", nome: "Maria (ficha da clínica)", numeroCarteira: "123" });
      expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, usuarioId: { in: [NUTRI, USUARIO] } },
        select: { usuarioId: true, perfil: true },
      });
      expect(res.paciente.convenio).toEqual({ id: CONVENIO, nome: "Unimed" });
      expect(res.nutricionista).toEqual({
        id: NUTRI,
        nome: "Dra. Nutri",
        crn: "CRN-1 4567",
        perfil: "NUTRICIONISTA",
      });
      expect(res.criadoPor.perfil).toBe("SECRETARIA");
      expect(res.usuario.crn).toBe("CRN-1 4567");
    });

    it("responde 404 para agendamento de outra clínica", async () => {
      prismaMock.agendamento.findFirst.mockResolvedValue(null);

      await expect(obterDadosGuiaTiss(AGENDAMENTO, CLINICA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
    });
  });
});
