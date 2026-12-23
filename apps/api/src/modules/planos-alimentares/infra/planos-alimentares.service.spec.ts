import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockDeep, mockReset } from "vitest-mock-extended";
import {
  CHAVES_COTA,
  CODIGOS_ERRO,
  type CreatePlanoAlimentarInput,
  type UpdatePlanoAlimentarInput,
} from "@nutricao/shared";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import {
  criarPlanoAlimentar,
  pegarPlanosAlimentares,
  pegarPlanoAlimentarPorId,
  editarPlanoAlimentar,
  excluirPlanoAlimentar,
} from "./planos-alimentares.service";
import { AppError } from "@/shared/middlewares/errorHandler.js";

// A trava de cota em si (limites lidos pelo tx, contagem e 402) é testada em
// assert-quota.spec.ts; aqui importa onde e com o que o service a chama (SAASN-221).
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

const CLINICA = "clinica-1";
const PACIENTE = "paciente-1";

const consultaVinculo = {
  where: { clinicaId_pacienteId: { clinicaId: CLINICA, pacienteId: PACIENTE } },
  select: { status: true },
};

function vinculoPaciente(status: "ATIVO" | "INATIVO" | null) {
  prismaMock.clinicaPaciente.findUnique.mockResolvedValue(status ? ({ status } as never) : null);
  prismaMock.aceiteTermo.findFirst.mockResolvedValue(null); // sem aceite do termo de compartilhamento
}

type ItemPlano = CreatePlanoAlimentarInput["refeicoes"][number]["opcoes"][number]["alimentos"][number];

function refeicoesCom(alimentos: ItemPlano[]): CreatePlanoAlimentarInput["refeicoes"] {
  return [
    {
      nome: "Café da Manhã",
      horario: "08:00",
      ordem: 1,
      opcoes: [{ nome: "Opção 1", ordem: 1, alimentos }],
    },
  ];
}

const itemLivre: ItemPlano = {
  alimento: "Pão",
  quantidade: 2,
  unidade: "fatias",
  calorias: 150,
  proteinas: null,
  carboidratos: null,
  gorduras: null,
  observacao: "Sem casca",
};

const itemTaco: ItemPlano = {
  alimentoId: "alimento-1",
  medidaCaseiraId: "medida-1",
  alimento: "Arroz",
  quantidade: 1,
  unidade: "colher",
};

const mockPayload: CreatePlanoAlimentarInput = {
  pacienteId: PACIENTE,
  titulo: "Plano Teste",
  observacoes: "Obs teste",
  refeicoes: refeicoesCom([itemLivre]),
};

const refeicoesCreateEsperado = {
  create: [
    {
      nome: "Café da Manhã",
      horario: "08:00",
      ordem: 1,
      opcoes: {
        create: [
          {
            nome: "Opção 1",
            ordem: 1,
            alimentos: {
              create: [
                {
                  alimentoId: undefined,
                  medidaCaseiraId: undefined,
                  alimento: "Pão",
                  quantidade: 2,
                  unidade: "fatias",
                  calorias: 150,
                  proteinas: null,
                  carboidratos: null,
                  gorduras: null,
                  observacao: "Sem casca",
                },
              ],
            },
          },
        ],
      },
    },
  ],
};

describe("planos-alimentares.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
    // Por padrão a cota tem saldo; os testes de limite trocam pela rejeição 402.
    vi.mocked(assertQuota).mockReset().mockResolvedValue(undefined);
    // Edição: por padrão o plano ainda não referencia nenhum alimento (SAASN-227).
    prismaMock.planoAlimento.findMany.mockResolvedValue([]);
  });

  describe("criarPlanoAlimentar", () => {
    it("responde 404 se o paciente não tiver vínculo com a clínica", async () => {
      vinculoPaciente(null);

      await expect(criarPlanoAlimentar(CLINICA, "usuario-1", mockPayload)).rejects.toThrow(
        new AppError("Paciente não encontrado", 404),
      );
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("responde 404 se o vínculo do paciente estiver INATIVO", async () => {
      vinculoPaciente("INATIVO");

      await expect(criarPlanoAlimentar(CLINICA, "usuario-1", mockPayload)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("cria o plano gravando clinicaId e usuarioId da sessão", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-1" } as never);

      const result = await criarPlanoAlimentar(CLINICA, "usuario-1", mockPayload);

      expect(prismaMock.planoAlimentar.create).toHaveBeenCalledWith({
        data: {
          clinicaId: CLINICA,
          usuarioId: "usuario-1",
          pacienteId: PACIENTE,
          titulo: "Plano Teste",
          objetivo: undefined,
          metaCalorias: undefined,
          metaProteinas: undefined,
          metaCarboidratos: undefined,
          metaGorduras: undefined,
          recomendacaoAguaMl: undefined,
          observacoes: "Obs teste",
          refeicoes: refeicoesCreateEsperado,
        },
        include: expect.any(Object),
      });
      expect(prismaMock.alimento.findMany).not.toHaveBeenCalled();
      expect(result).toEqual({ id: "plano-1" });
    });

    it("cria um modelo da clínica (isTemplate=true) sem exigir paciente", async () => {
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "tpl-1" } as never);

      const result = await criarPlanoAlimentar(CLINICA, "usuario-1", {
        ...mockPayload,
        pacienteId: null,
        isTemplate: true,
        titulo: "Modelo Cutting 1600 kcal",
      });

      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          clinicaId: CLINICA,
          usuarioId: "usuario-1",
          pacienteId: null,
          isTemplate: true,
          titulo: "Modelo Cutting 1600 kcal",
        }),
        include: expect.any(Object),
      });
      expect(result.id).toBe("tpl-1");
    });

    it("valida alimentos (globais ou da clínica) e medidas caseiras do próprio alimento", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([{ id: "alimento-1", ativo: true }] as never);
      prismaMock.medidaCaseira.findMany.mockResolvedValue([
        { id: "medida-1", alimentoId: "alimento-1" },
      ] as never);
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-2" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", {
        ...mockPayload,
        refeicoes: refeicoesCom([itemTaco, { ...itemTaco, quantidade: 2 }]),
      });

      expect(prismaMock.alimento.findMany).toHaveBeenCalledWith({
        where: { id: { in: ["alimento-1"] }, OR: [{ clinicaId: null }, { clinicaId: CLINICA }] },
        select: { id: true, ativo: true },
      });
      expect(prismaMock.medidaCaseira.findMany).toHaveBeenCalledWith({
        where: { id: { in: ["medida-1"] } },
        select: { id: true, alimentoId: true },
      });
      expect(prismaMock.planoAlimentar.create).toHaveBeenCalledTimes(1);
    });

    it("responde 400 para alimento personalizado de outra clínica", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([]);

      await expect(
        criarPlanoAlimentar(CLINICA, "usuario-1", { ...mockPayload, refeicoes: refeicoesCom([itemTaco]) }),
      ).rejects.toThrow(new AppError("Alimento não encontrado", 400));
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("responde 400 para medida caseira de outro alimento", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([{ id: "alimento-1", ativo: true }] as never);
      prismaMock.medidaCaseira.findMany.mockResolvedValue([
        { id: "medida-1", alimentoId: "outro-alimento" },
      ] as never);

      await expect(
        criarPlanoAlimentar(CLINICA, "usuario-1", { ...mockPayload, refeicoes: refeicoesCom([itemTaco]) }),
      ).rejects.toThrow(new AppError("Medida caseira não pertence ao alimento informado", 400));
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("responde 400 para medida caseira inexistente", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([{ id: "alimento-1", ativo: true }] as never);
      prismaMock.medidaCaseira.findMany.mockResolvedValue([]);

      await expect(
        criarPlanoAlimentar(CLINICA, "usuario-1", { ...mockPayload, refeicoes: refeicoesCom([itemTaco]) }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });
  });

  describe("cota de modelos de plano (SAASN-221)", () => {
    /** `tx` próprio, separado do `prisma` global mockado: gravar fora da transação não passa despercebido. */
    const txMock = mockDeep<PrismaClient>();
    const payloadModelo: CreatePlanoAlimentarInput = {
      ...mockPayload,
      pacienteId: null,
      isTemplate: true,
      titulo: "Modelo Cutting 1600 kcal",
    };
    const quotaExcedida = () =>
      new AppError("O plano da clínica permite até 2 modelo(s) de plano alimentar.", 402, CODIGOS_ERRO.QUOTA_EXCEEDED);
    const ordem = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];

    beforeEach(() => {
      mockReset(txMock);
      txMock.$queryRaw.mockResolvedValue([{ id: "clinica-travada" }] as never); // a trava acha a clínica (SAASN-225)
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof txMock) => unknown) => fn(txMock)) as never);
    });

    it("deve chamar assertQuota(tx, clinicaId, 'max_templates_plano') e criar o modelo pelo tx", async () => {
      txMock.planoAlimentar.create.mockResolvedValue({ id: "tpl-1" } as never);

      const result = await criarPlanoAlimentar(CLINICA, "usuario-1", payloadModelo);

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledWith(txMock, CLINICA, CHAVES_COTA.MAX_TEMPLATES_PLANO);
      // Clínica travada como primeira instrução, cota checada antes de gravar.
      expect(txMock.$queryRaw).toHaveBeenCalledOnce();
      expect(ordem(txMock.$queryRaw)).toBeLessThan(ordem(vi.mocked(assertQuota)));
      expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(txMock.planoAlimentar.create));
      expect(txMock.planoAlimentar.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ clinicaId: CLINICA, usuarioId: "usuario-1", pacienteId: null, isTemplate: true }),
        include: expect.any(Object),
      });
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
      expect(result).toEqual({ id: "tpl-1" });
    });

    it("deve retornar 402 ao criar modelo no limite sem criar o plano", async () => {
      vi.mocked(assertQuota).mockRejectedValue(quotaExcedida());

      await expect(criarPlanoAlimentar(CLINICA, "usuario-1", payloadModelo)).rejects.toMatchObject({
        statusCode: 402,
        codigo: "QUOTA_EXCEEDED",
      });
      expect(txMock.planoAlimentar.create).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("deve responder 400 para alimento de outra clínica no modelo antes da cota", async () => {
      prismaMock.alimento.findMany.mockResolvedValue([]);
      vi.mocked(assertQuota).mockRejectedValue(quotaExcedida());

      await expect(
        criarPlanoAlimentar(CLINICA, "usuario-1", { ...payloadModelo, refeicoes: refeicoesCom([itemTaco]) }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(assertQuota).not.toHaveBeenCalled();
      expect(txMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("não deve abrir transação nem chamar assertQuota ao criar plano de paciente", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-1" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", mockPayload);

      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.$queryRaw).not.toHaveBeenCalled();
      expect(assertQuota).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.create).toHaveBeenCalledOnce();
    });

    it("não deve chamar assertQuota ao editar ou excluir modelo", async () => {
      vi.mocked(assertQuota).mockRejectedValue(quotaExcedida());
      const modelo = { id: "tpl-1", isTemplate: true, usuarioId: "usuario-1", pacienteId: null } as never;
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(modelo);
      txMock.planoAlimentar.update.mockResolvedValue({ id: "tpl-1" } as never);
      prismaMock.planoAlimentar.delete.mockResolvedValue({ id: "tpl-1" } as never);

      await editarPlanoAlimentar("tpl-1", CLINICA, { titulo: "Modelo acima da cota" });
      await excluirPlanoAlimentar("tpl-1", CLINICA, {
        usuarioId: "usuario-1",
        perfil: "NUTRICIONISTA",
        tipoClinica: "CLINICA",
      });

      expect(txMock.planoAlimentar.update).toHaveBeenCalledOnce();
      expect(prismaMock.planoAlimentar.delete).toHaveBeenCalledWith({ where: { id: "tpl-1" } });
      expect(assertQuota).not.toHaveBeenCalled();
    });
  });

  describe("alimento excluído (oculto) vira item livre em referência nova (SAASN-227)", () => {
    const OCULTO = "alimento-oculto";
    const itemOculto: ItemPlano = {
      alimentoId: OCULTO,
      medidaCaseiraId: "medida-oculta",
      alimento: "Granola da casa",
      quantidade: 3,
      unidade: "colher",
      calorias: 120,
      proteinas: 3,
      carboidratos: 20,
      gorduras: 4,
      observacao: null,
    };
    const txMock = mockDeep<PrismaClient>();

    /** Itens gravados no create/update (primeira refeição, primeira opção). */
    function itensGravados(fn: { mock: { calls: unknown[][] } }) {
      const args = fn.mock.calls[0][0] as {
        data: { refeicoes: { create: { opcoes: { create: { alimentos: { create: Record<string, unknown>[] } }[] } }[] } };
      };
      return args.data.refeicoes.create[0].opcoes.create[0].alimentos.create;
    }

    beforeEach(() => {
      mockReset(txMock);
      // O SAASN-225 (#69) faz a trava da clínica recusar quando o SELECT não devolve linha.
      txMock.$queryRaw.mockResolvedValue([{ id: "clinica-travada" }] as never);
      prismaMock.alimento.findMany.mockResolvedValue([
        { id: "alimento-1", ativo: true },
        { id: OCULTO, ativo: false },
      ] as never);
      prismaMock.medidaCaseira.findMany.mockResolvedValue([
        { id: "medida-1", alimentoId: "alimento-1" },
        { id: "medida-oculta", alimentoId: OCULTO },
      ] as never);
    });

    it("deve gravar como item livre o alimento oculto ao criar plano de paciente (sem alimentoId/medidaCaseiraId, com nome, quantidade e macros do payload)", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-1" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", { ...mockPayload, refeicoes: refeicoesCom([itemOculto]) });

      const [gravado] = itensGravados(prismaMock.planoAlimentar.create);
      expect(gravado).toMatchObject({
        alimento: "Granola da casa",
        quantidade: 3,
        unidade: "colher",
        calorias: 120,
        proteinas: 3,
        carboidratos: 20,
        gorduras: 4,
      });
      expect(gravado.alimentoId ?? null).toBeNull();
      expect(gravado.medidaCaseiraId ?? null).toBeNull();
    });

    it("deve gravar como item livre o alimento oculto ao criar modelo", async () => {
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof txMock) => unknown) => fn(txMock)) as never);
      txMock.planoAlimentar.create.mockResolvedValue({ id: "tpl-1" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", {
        ...mockPayload,
        pacienteId: null,
        isTemplate: true,
        refeicoes: refeicoesCom([itemOculto]),
      });

      const [gravado] = itensGravados(txMock.planoAlimentar.create);
      expect(gravado.alimentoId ?? null).toBeNull();
      expect(gravado.medidaCaseiraId ?? null).toBeNull();
      expect(gravado.alimento).toBe("Granola da casa");
    });

    it("deve manter o vínculo do alimento ativo ao criar", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-1" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", {
        ...mockPayload,
        refeicoes: refeicoesCom([itemTaco, itemOculto]),
      });

      const [ativo, oculto] = itensGravados(prismaMock.planoAlimentar.create);
      expect(ativo).toMatchObject({ alimentoId: "alimento-1", medidaCaseiraId: "medida-1" });
      expect(oculto.alimentoId ?? null).toBeNull();
    });

    it("deve manter o vínculo do alimento oculto que já estava no plano ao editar", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1", pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimento.findMany.mockResolvedValue([{ alimentoId: OCULTO }] as never);
      prismaMock.planoAlimentar.update.mockResolvedValue({ id: "plano-1" } as never);

      await editarPlanoAlimentar("plano-1", CLINICA, { refeicoes: refeicoesCom([itemOculto]) });

      expect(prismaMock.planoAlimento.findMany).toHaveBeenCalledWith({
        where: { opcaoRefeicao: { planoRefeicao: { planoAlimentarId: "plano-1" } }, alimentoId: { not: null } },
        select: { alimentoId: true },
      });
      const [gravado] = itensGravados(prismaMock.planoAlimentar.update);
      expect(gravado).toMatchObject({ alimentoId: OCULTO, medidaCaseiraId: "medida-oculta" });
    });

    it("deve gravar como item livre o alimento oculto adicionado na edição", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1", pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimento.findMany.mockResolvedValue([{ alimentoId: "alimento-1" }] as never);
      prismaMock.planoAlimentar.update.mockResolvedValue({ id: "plano-1" } as never);

      await editarPlanoAlimentar("plano-1", CLINICA, { refeicoes: refeicoesCom([itemTaco, itemOculto]) });

      const [ativo, oculto] = itensGravados(prismaMock.planoAlimentar.update);
      expect(ativo).toMatchObject({ alimentoId: "alimento-1", medidaCaseiraId: "medida-1" });
      expect(oculto.alimentoId ?? null).toBeNull();
      expect(oculto.medidaCaseiraId ?? null).toBeNull();
      expect(oculto.alimento).toBe("Granola da casa");
    });

    it("não deve ler os itens atuais do plano quando a edição não troca as refeições", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "tpl-1", pacienteId: null } as never);
      prismaMock.planoAlimentar.update.mockResolvedValue({ id: "tpl-1" } as never);

      await editarPlanoAlimentar("tpl-1", CLINICA, { titulo: "Modelo" });

      expect(prismaMock.planoAlimento.findMany).not.toHaveBeenCalled();
      expect(prismaMock.alimento.findMany).not.toHaveBeenCalled();
    });

    it("deve responder 400 para alimento de outra clínica (inalterado)", async () => {
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([{ id: OCULTO, ativo: false }] as never);

      await expect(
        criarPlanoAlimentar(CLINICA, "usuario-1", { ...mockPayload, refeicoes: refeicoesCom([itemTaco, itemOculto]) }),
      ).rejects.toThrow(new AppError("Alimento não encontrado", 400));
      expect(prismaMock.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("não deve acusar medida inválida quando o item virou livre", async () => {
      vinculoPaciente("ATIVO");
      // Medida que não pertence ao alimento oculto: o item vira livre e a medida sai junto.
      prismaMock.medidaCaseira.findMany.mockResolvedValue([] as never);
      prismaMock.planoAlimentar.create.mockResolvedValue({ id: "plano-1" } as never);

      await criarPlanoAlimentar(CLINICA, "usuario-1", {
        ...mockPayload,
        refeicoes: refeicoesCom([{ ...itemOculto, medidaCaseiraId: "medida-de-outro" }]),
      });

      expect(prismaMock.planoAlimentar.create).toHaveBeenCalledOnce();
      expect(prismaMock.medidaCaseira.findMany).not.toHaveBeenCalled();
    });
  });

  describe("pegarPlanosAlimentares", () => {
    it("lista apenas planos de pacientes (isTemplate=false) quando isTemplate não for informado", async () => {
      prismaMock.planoAlimentar.findMany.mockResolvedValue([{ id: "plano-1" }] as never);

      const result = await pegarPlanosAlimentares(CLINICA);

      expect(prismaMock.planoAlimentar.findMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, isTemplate: false },
        orderBy: { criadoEm: "desc" },
        include: expect.any(Object),
      });
      expect(result).toHaveLength(1);
    });

    it("filtra apenas modelos da clínica quando isTemplate=true", async () => {
      prismaMock.planoAlimentar.findMany.mockResolvedValue([{ id: "tpl-1" }] as never);

      await pegarPlanosAlimentares(CLINICA, undefined, true);

      expect(prismaMock.planoAlimentar.findMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, isTemplate: true },
        orderBy: { criadoEm: "desc" },
        include: expect.any(Object),
      });
    });

    it("filtra por { clinicaId, pacienteId } e permite leitura com vínculo INATIVO", async () => {
      vinculoPaciente("INATIVO");
      prismaMock.planoAlimentar.findMany.mockResolvedValue([{ id: "plano-1" }] as never);

      await pegarPlanosAlimentares(CLINICA, PACIENTE);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.planoAlimentar.findMany).toHaveBeenCalledWith({
        where: { clinicaId: CLINICA, pacienteId: PACIENTE, isTemplate: false },
        orderBy: { criadoEm: "desc" },
        include: expect.any(Object),
      });
    });

    it("responde 404 para paciente sem vínculo e não consulta planos", async () => {
      vinculoPaciente(null);

      await expect(pegarPlanosAlimentares(CLINICA, PACIENTE)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.planoAlimentar.findMany).not.toHaveBeenCalled();
    });

    it("rejeita pacienteId combinado com isTemplate=true", async () => {
      await expect(pegarPlanosAlimentares(CLINICA, PACIENTE, true)).rejects.toThrow(
        new AppError("Não é permitido filtrar por pacienteId ao listar modelos de cardápio", 400),
      );
      expect(prismaMock.planoAlimentar.findMany).not.toHaveBeenCalled();
    });
  });

  describe("pegarPlanoAlimentarPorId", () => {
    it("responde 404 se o plano não existir na clínica informada", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(null);

      await expect(pegarPlanoAlimentarPorId("plano-1", CLINICA)).rejects.toThrow(
        new AppError("Plano alimentar não encontrado", 404),
      );
    });

    it("busca o plano pelo clinicaId do próprio registro", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1" } as never);

      const result = await pegarPlanoAlimentarPorId("plano-1", CLINICA);

      expect(prismaMock.planoAlimentar.findFirst).toHaveBeenCalledWith({
        where: { id: "plano-1", clinicaId: CLINICA },
        include: expect.objectContaining({
          usuario: { select: { nome: true, email: true, crn: true } },
        }),
      });
      expect(result.id).toBe("plano-1");
    });
  });

  describe("editarPlanoAlimentar", () => {
    const updatePayload: UpdatePlanoAlimentarInput = {
      titulo: "Novo Titulo",
      refeicoes: refeicoesCom([itemLivre]),
    };

    it("responde 404 se o plano não existir na clínica", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(null);

      await expect(editarPlanoAlimentar("plano-1", CLINICA, updatePayload)).rejects.toThrow(
        new AppError("Plano alimentar não encontrado", 404),
      );
      expect(prismaMock.planoAlimentar.findFirst).toHaveBeenCalledWith({
        where: { id: "plano-1", clinicaId: CLINICA },
      });
      expect(prismaMock.planoAlimentar.update).not.toHaveBeenCalled();
    });

    it("substitui as refeições e atualiza plano de paciente com vínculo ATIVO", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1", pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.planoRefeicao.deleteMany.mockResolvedValue({ count: 1 });
      prismaMock.planoAlimentar.update.mockResolvedValue({ id: "plano-1", titulo: "Novo Titulo" } as never);

      const result = await editarPlanoAlimentar("plano-1", CLINICA, updatePayload);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.planoRefeicao.deleteMany).toHaveBeenCalledWith({
        where: { planoAlimentarId: "plano-1" },
      });
      expect(prismaMock.planoAlimentar.update).toHaveBeenCalledWith({
        where: { id: "plano-1" },
        data: { titulo: "Novo Titulo", refeicoes: refeicoesCreateEsperado },
        include: expect.any(Object),
      });
      expect(result.titulo).toBe("Novo Titulo");
    });

    it("plano de paciente com vínculo INATIVO responde 404 e não altera", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1", pacienteId: PACIENTE } as never);
      vinculoPaciente("INATIVO");

      await expect(editarPlanoAlimentar("plano-1", CLINICA, updatePayload)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.planoRefeicao.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.update).not.toHaveBeenCalled();
    });

    it("modelo da clínica (sem paciente) é editado sem checar vínculo", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "tpl-1", pacienteId: null } as never);
      prismaMock.planoAlimentar.update.mockResolvedValue({ id: "tpl-1" } as never);

      await editarPlanoAlimentar("tpl-1", CLINICA, { titulo: "Modelo" });

      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.planoRefeicao.deleteMany).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.update).toHaveBeenCalledWith({
        where: { id: "tpl-1" },
        data: { titulo: "Modelo" },
        include: expect.any(Object),
      });
    });

    it("responde 400 para alimento de outra clínica na edição", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({ id: "plano-1", pacienteId: PACIENTE } as never);
      vinculoPaciente("ATIVO");
      prismaMock.alimento.findMany.mockResolvedValue([]);

      await expect(
        editarPlanoAlimentar("plano-1", CLINICA, { refeicoes: refeicoesCom([itemTaco]) }),
      ).rejects.toThrow(new AppError("Alimento não encontrado", 400));
      expect(prismaMock.planoAlimentar.update).not.toHaveBeenCalled();
    });
  });

  describe("excluirPlanoAlimentar", () => {
    const atorNutri = { usuarioId: "usuario-1", perfil: "NUTRICIONISTA", tipoClinica: "CLINICA" as const };
    const outroNutri = { usuarioId: "usuario-2", perfil: "NUTRICIONISTA", tipoClinica: "CLINICA" as const };
    const atorAdmin = { usuarioId: "admin-1", perfil: "ADMIN", tipoClinica: "CLINICA" as const };
    const atorProprietario = { usuarioId: "dono-1", perfil: "PROPRIETARIO", tipoClinica: "CLINICA" as const };
    const atorAutonomo = { usuarioId: "usuario-2", perfil: "NUTRICIONISTA", tipoClinica: "AUTONOMO" as const };

    function modelo() {
      return { id: "tpl-1", isTemplate: true, usuarioId: "usuario-1", pacienteId: null } as never;
    }

    it("responde 404 se o plano não existir ao deletar", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(null);

      await expect(excluirPlanoAlimentar("plano-1", CLINICA, atorNutri)).rejects.toThrow(
        new AppError("Plano alimentar não encontrado", 404),
      );
      expect(prismaMock.planoAlimentar.delete).not.toHaveBeenCalled();
    });

    it("exclui plano de paciente com vínculo ATIVO, mesmo por outro nutricionista", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({
        id: "plano-1",
        isTemplate: false,
        usuarioId: "usuario-1",
        pacienteId: PACIENTE,
      } as never);
      vinculoPaciente("ATIVO");
      prismaMock.planoAlimentar.delete.mockResolvedValue({ id: "plano-1" } as never);

      const result = await excluirPlanoAlimentar("plano-1", CLINICA, outroNutri);

      expect(prismaMock.planoAlimentar.findFirst).toHaveBeenCalledWith({
        where: { id: "plano-1", clinicaId: CLINICA },
      });
      expect(prismaMock.planoAlimentar.delete).toHaveBeenCalledWith({ where: { id: "plano-1" } });
      expect(result.success).toBe(true);
    });

    it("plano de paciente com vínculo INATIVO responde 404 e não exclui", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue({
        id: "plano-1",
        isTemplate: false,
        usuarioId: "usuario-1",
        pacienteId: PACIENTE,
      } as never);
      vinculoPaciente("INATIVO");

      await expect(excluirPlanoAlimentar("plano-1", CLINICA, atorNutri)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(prismaMock.planoAlimentar.delete).not.toHaveBeenCalled();
    });

    it("permite que o autor exclua seu próprio modelo compartilhado", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(modelo());
      prismaMock.planoAlimentar.delete.mockResolvedValue({ id: "tpl-1" } as never);

      const result = await excluirPlanoAlimentar("tpl-1", CLINICA, atorNutri);

      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.planoAlimentar.delete).toHaveBeenCalledWith({ where: { id: "tpl-1" } });
      expect(result.success).toBe(true);
    });

    it.each([
      ["ADMIN", atorAdmin],
      ["PROPRIETARIO", atorProprietario],
    ])("permite que %s exclua modelo compartilhado de outro profissional em CLINICA", async (_perfil, ator) => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(modelo());
      prismaMock.planoAlimentar.delete.mockResolvedValue({ id: "tpl-1" } as never);

      const result = await excluirPlanoAlimentar("tpl-1", CLINICA, ator);

      expect(prismaMock.planoAlimentar.delete).toHaveBeenCalledWith({ where: { id: "tpl-1" } });
      expect(result.success).toBe(true);
    });

    it("bloqueia exclusão de modelo compartilhado por outro nutricionista em CLINICA (403)", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(modelo());

      await expect(excluirPlanoAlimentar("tpl-1", CLINICA, outroNutri)).rejects.toThrow(
        new AppError("Apenas o autor ou um administrador pode excluir modelos compartilhados da clínica", 403),
      );
      expect(prismaMock.planoAlimentar.delete).not.toHaveBeenCalled();
    });

    it("permite exclusão de modelo em clínica AUTONOMO", async () => {
      prismaMock.planoAlimentar.findFirst.mockResolvedValue(modelo());
      prismaMock.planoAlimentar.delete.mockResolvedValue({ id: "tpl-1" } as never);

      const result = await excluirPlanoAlimentar("tpl-1", CLINICA, atorAutonomo);

      expect(prismaMock.planoAlimentar.delete).toHaveBeenCalledWith({ where: { id: "tpl-1" } });
      expect(result.success).toBe(true);
    });
  });
});
