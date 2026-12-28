import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mockDeep, mockReset } from "vitest-mock-extended";
import { CHAVES_COTA, CODIGOS_ERRO, type AlimentoInput } from "@nutricao/shared";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import {
  pegarAlimentos,
  criarAlimento,
  pegarAlimentoPorId,
  atualizar,
  excluir,
  listarVagasPresas,
  liberarVaga,
} from "./alimentos.service";
import { AppError } from "@/shared/middlewares/errorHandler.js";

// A trava de cota em si (limites lidos pelo tx, contagem e 402) é testada em
// assert-quota.spec.ts; aqui importa onde e com o que o service a chama (SAASN-221).
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

/** `tx` próprio, separado do `prisma` global mockado: gravar fora da transação não passa despercebido. */
const txMock = mockDeep<PrismaClient>();
const ordem = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0];

describe("alimentos.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReset(txMock);
    txMock.$queryRaw.mockResolvedValue([{ id: "clinica-travada" }] as never); // a trava acha a clínica (SAASN-225)
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof txMock) => unknown) => fn(txMock)) as never);
    // Por padrão a cota tem saldo; os testes de limite trocam pela rejeição 402.
    vi.mocked(assertQuota).mockReset().mockResolvedValue(undefined);
  });

  const mockClinicaId = "clinica-1";
  const mockAlimentoId = "alimento-1";

  describe("pegarAlimentos", () => {
    it("deve retornar uma lista de alimentos globais e da clinica", async () => {
      prismaMock.alimento.count.mockResolvedValue(1);
      prismaMock.alimento.findMany.mockResolvedValue([
        { id: mockAlimentoId, nome: "Arroz", clinicaId: null }
      ] as any);

      const result = await pegarAlimentos(mockClinicaId);

      expect(prismaMock.alimento.count).toHaveBeenCalledWith({
        where: {
          ativo: true,
          OR: [{ clinicaId: null }, { clinicaId: mockClinicaId }],
        },
      });
      expect(result.data).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.page).toBe(1);
      expect(result.totalPages).toBe(1);
    });

    it("deve buscar alimentos com filtro 'q'", async () => {
      prismaMock.alimento.count.mockResolvedValue(1);
      prismaMock.alimento.findMany.mockResolvedValue([
        { id: mockAlimentoId, nome: "Feijão" }
      ] as any);

      await pegarAlimentos(mockClinicaId, "feijão");

      expect(prismaMock.alimento.count).toHaveBeenCalledWith({
        where: {
          ativo: true,
          OR: [{ clinicaId: null }, { clinicaId: mockClinicaId }],
          nome: { contains: "feijão", mode: "insensitive" },
        },
      });
    });
  });

  describe("criarAlimento", () => {
    const payload: AlimentoInput = {
      nome: "Whey Protein",
      calorias: 120,
      medidasCaseiras: [{ nome: "Scoop", quantidadeEmGramas: 30 }],
    };
    const quotaExcedida = () =>
      new AppError("O plano da clínica permite até 10 alimento(s) personalizado(s).", 402, CODIGOS_ERRO.QUOTA_EXCEEDED);

    it("deve chamar assertQuota(tx, clinicaId, 'max_alimentos_custom') e criar o alimento pelo tx com o clinicaId da sessão", async () => {
      txMock.alimento.create.mockResolvedValue({ id: "novo-alimento", ...payload, clinicaId: mockClinicaId } as never);

      // Um clinicaId no payload (fora do contrato) nunca vence o da sessão.
      const result = await criarAlimento(mockClinicaId, { ...payload, clinicaId: "clinica-2" } as AlimentoInput);

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledWith(txMock, mockClinicaId, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);
      // Clínica travada como primeira instrução, cota checada antes de gravar.
      expect(txMock.$queryRaw).toHaveBeenCalledOnce();
      expect(ordem(txMock.$queryRaw)).toBeLessThan(ordem(vi.mocked(assertQuota)));
      expect(ordem(vi.mocked(assertQuota))).toBeLessThan(ordem(txMock.alimento.create));
      expect(txMock.alimento.create).toHaveBeenCalledWith({
        data: {
          nome: "Whey Protein",
          calorias: 120,
          clinicaId: mockClinicaId,
          medidasCaseiras: { create: [{ nome: "Scoop", quantidadeEmGramas: 30 }] },
        },
        include: { medidasCaseiras: true },
      });
      expect(prismaMock.alimento.create).not.toHaveBeenCalled();
      expect(result.id).toBe("novo-alimento");
    });

    it("deve retornar 402 ao criar alimento no limite sem criar", async () => {
      vi.mocked(assertQuota).mockRejectedValue(quotaExcedida());

      await expect(criarAlimento(mockClinicaId, payload)).rejects.toMatchObject({
        statusCode: 402,
        codigo: "QUOTA_EXCEEDED",
      });
      expect(txMock.alimento.create).not.toHaveBeenCalled();
      expect(prismaMock.alimento.create).not.toHaveBeenCalled();
    });

    it("não deve chamar assertQuota ao atualizar ou excluir alimento", async () => {
      vi.mocked(assertQuota).mockRejectedValue(quotaExcedida());
      prismaMock.alimento.findFirst.mockResolvedValue({ id: mockAlimentoId, clinicaId: mockClinicaId } as never);
      txMock.alimento.update.mockResolvedValue({ id: mockAlimentoId } as never);
      prismaMock.alimento.delete.mockResolvedValue({ id: mockAlimentoId } as never);

      await atualizar(mockAlimentoId, mockClinicaId, { nome: "Whey Isolado" });
      await excluir(mockAlimentoId, mockClinicaId);

      expect(txMock.alimento.update).toHaveBeenCalledOnce();
      expect(prismaMock.alimento.delete).toHaveBeenCalledWith({ where: { id: mockAlimentoId } });
      expect(assertQuota).not.toHaveBeenCalled();
    });
  });

  describe("pegarAlimentoPorId", () => {
    it("deve retornar um erro 404 se o alimento não existir ou não pertencer à clínica/global", async () => {
      prismaMock.alimento.findFirst.mockResolvedValue(null);

      await expect(
        pegarAlimentoPorId(mockAlimentoId, mockClinicaId)
      ).rejects.toThrow(new AppError("Alimento não encontrado", 404));
    });

    it("deve buscar um alimento com sucesso", async () => {
      prismaMock.alimento.findFirst.mockResolvedValue({
        id: mockAlimentoId,
        nome: "Arroz"
      } as any);

      const result = await pegarAlimentoPorId(mockAlimentoId, mockClinicaId);

      expect(prismaMock.alimento.findFirst).toHaveBeenCalledWith({
        where: {
          id: mockAlimentoId,
          OR: [
            { clinicaId: null },
            { clinicaId: mockClinicaId }
          ]
        },
        include: { medidasCaseiras: { where: { ativo: true } } }
      });
      expect(result.id).toBe(mockAlimentoId);
    });
  });

  // SAASN-241: alimento excluído que só continua ocupando vaga por causa de plano de paciente inativo.
  describe("vagas presas em planos de pacientes inativos", () => {
    const DIA = 24 * 60 * 60 * 1000;
    const AGORA = new Date("2027-01-10T15:00:00.000Z");
    const haDias = (dias: number) => new Date(AGORA.getTime() - dias * DIA);

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(AGORA);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    type Vinculo = { nome: string; status: "ATIVO" | "INATIVO"; inativadoEm: Date | null; anonimizadoEm: Date | null };
    const inativoHa = (dias: number, extra: Partial<Vinculo> = {}): Vinculo => ({
      nome: "Maria Silva",
      status: "INATIVO",
      inativadoEm: haDias(dias),
      anonimizadoEm: null,
      ...extra,
    });

    /** Item de plano como o Prisma devolve no select do service. */
    function item(
      id: string,
      plano: { clinicaId?: string; isTemplate?: boolean; pacienteId?: string | null; vinculo?: Vinculo | null },
      campos: Record<string, unknown> = {},
    ) {
      const { clinicaId = mockClinicaId, isTemplate = false, pacienteId = "paciente-1", vinculo = inativoHa(40) } = plano;
      return {
        id,
        quantidade: 100,
        calorias: 10,
        proteinas: 1,
        carboidratos: 2,
        gorduras: 3,
        unidade: "g",
        medidaCaseira: null,
        ...campos,
        opcaoRefeicao: {
          planoRefeicao: {
            planoAlimentar: {
              clinicaId,
              isTemplate,
              paciente: pacienteId ? { id: pacienteId, vinculos: vinculo ? [vinculo] : [] } : null,
            },
          },
        },
      };
    }

    function alimentoOculto(planosAlimentos: unknown[], campos: Record<string, unknown> = {}) {
      return {
        id: mockAlimentoId,
        nome: "Pão da casa",
        ativo: false,
        calorias: 250,
        proteinas: 8.04,
        carboidratos: 50,
        gorduras: null,
        planosAlimentos,
        ...campos,
      };
    }

    describe("listarVagasPresas", () => {
      it("deve listar o alimento oculto usado só em planos de pacientes inativos, com os nomes sem repetir", async () => {
        prismaMock.alimento.findMany.mockResolvedValue([
          alimentoOculto([
            item("i1", { pacienteId: "p1", vinculo: inativoHa(40, { nome: "Maria Silva" }) }),
            item("i2", { pacienteId: "p1", vinculo: inativoHa(40, { nome: "Maria Silva" }) }),
            item("i3", { pacienteId: "p2", vinculo: inativoHa(35, { nome: "João Souza" }) }),
          ]),
        ] as never);

        await expect(listarVagasPresas(mockClinicaId)).resolves.toEqual([
          {
            alimentoId: mockAlimentoId,
            nome: "Pão da casa",
            pacientes: ["João Souza", "Maria Silva"],
            podeLiberar: true,
            liberavelEm: null,
          },
        ]);
        expect(prismaMock.alimento.findMany.mock.calls[0][0]?.where).toEqual({
          clinicaId: mockClinicaId,
          ativo: false,
          planosAlimentos: { some: {} },
        });
      });

      it("deve informar a data do paciente que termina a carência por último", async () => {
        prismaMock.alimento.findMany.mockResolvedValue([
          alimentoOculto([
            item("i1", { pacienteId: "p1", vinculo: inativoHa(29) }),
            item("i2", { pacienteId: "p2", vinculo: inativoHa(10) }),
            item("i3", { pacienteId: "p3", vinculo: inativoHa(90) }),
          ]),
        ] as never);

        const [vaga] = await listarVagasPresas(mockClinicaId);

        expect(vaga).toMatchObject({
          podeLiberar: false,
          // Meia-noite de Brasília do 30º dia, e não a hora em que o paciente foi inativado.
          liberavelEm: "2027-01-30T03:00:00.000Z",
        });
      });

      it("deve ler o nome e a situação do paciente só na ficha da clínica da sessão", async () => {
        prismaMock.alimento.findMany.mockResolvedValue([] as never);

        await listarVagasPresas(mockClinicaId);

        const select = prismaMock.alimento.findMany.mock.calls[0][0]?.select as any;
        const plano = select.planosAlimentos.select.opcaoRefeicao.select.planoRefeicao.select.planoAlimentar;
        expect(plano.select.paciente.select.vinculos.where).toEqual({ clinicaId: mockClinicaId });
      });

      it.each([
        ["plano de paciente ativo", item("x", { vinculo: { ...inativoHa(40), status: "ATIVO", inativadoEm: null } })],
        ["modelo da clínica", item("x", { isTemplate: true, pacienteId: null })],
        ["plano de paciente sem vínculo com a clínica", item("x", { vinculo: null })],
        ["plano de outra clínica", item("x", { clinicaId: "clinica-2" })],
      ])("não deve listar o alimento também usado em %s", async (_caso, bloqueio) => {
        prismaMock.alimento.findMany.mockResolvedValue([alimentoOculto([item("i1", {}), bloqueio])] as never);

        await expect(listarVagasPresas(mockClinicaId)).resolves.toEqual([]);
      });
    });

    describe("liberarVaga", () => {
      const preparar = (alimento: unknown) => txMock.alimento.findFirst.mockResolvedValue(alimento as never);
      function esperarNadaGravado() {
        expect(txMock.planoAlimento.updateMany).not.toHaveBeenCalled();
        expect(txMock.alimento.delete).not.toHaveBeenCalled();
      }

      it("deve transformar os itens em livres e apagar o alimento, tudo pelo tx travado", async () => {
        preparar(alimentoOculto([item("i1", { vinculo: inativoHa(30) }), item("i2", { vinculo: inativoHa(30) })]));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        expect(txMock.alimento.findFirst.mock.calls[0][0]?.where).toEqual({ id: mockAlimentoId, clinicaId: mockClinicaId });
        expect(ordem(txMock.$queryRaw)).toBeLessThan(ordem(txMock.alimento.findFirst));
        expect(txMock.planoAlimento.updateMany).toHaveBeenCalledOnce();
        expect(txMock.planoAlimento.updateMany).toHaveBeenCalledWith({
          where: { id: { in: ["i1", "i2"] } },
          data: { alimentoId: null, medidaCaseiraId: null },
        });
        expect(ordem(txMock.planoAlimento.updateMany)).toBeLessThan(ordem(txMock.alimento.delete));
        expect(txMock.alimento.delete).toHaveBeenCalledWith({ where: { id: mockAlimentoId } });
        expect(prismaMock.alimento.delete).not.toHaveBeenCalled();
        expect(assertQuota).not.toHaveBeenCalled();
      });

      it("deve completar só os macros nulos, pelos gramas do item", async () => {
        preparar(alimentoOculto([item("i1", {}, { quantidade: 50, calorias: null, proteinas: null, carboidratos: 0, gorduras: null })]));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        // carboidratos 0 já está gravado; gorduras do alimento é desconhecida e continua nula.
        expect(txMock.planoAlimento.updateMany).toHaveBeenCalledWith({
          where: { id: "i1" },
          data: { calorias: 125, proteinas: 4 },
        });
      });

      it("deve considerar os gramas da medida caseira ao completar os macros", async () => {
        preparar(
          alimentoOculto([item("i1", {}, { quantidade: 2, calorias: null, unidade: "Fatia", medidaCaseira: { quantidadeEmGramas: 30 } })]),
        );

        await liberarVaga(mockAlimentoId, mockClinicaId);

        expect(txMock.planoAlimento.updateMany).toHaveBeenCalledWith({
          where: { id: "i1" },
          data: { calorias: 150, unidade: "Fatia (30g)" },
        });
      });

      it("deve arredondar o macro que falta como o montador de plano (calcMacrosPorGramas no web)", async () => {
        preparar(alimentoOculto([item("i1", {}, { quantidade: 35, calorias: null })], { calorias: 101 }));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        expect(txMock.planoAlimento.updateMany).toHaveBeenCalledWith({ where: { id: "i1" }, data: { calorias: 35.3 } });
      });

      it.each([
        ["Fatia", 30, "Fatia (30g)"],
        ["Fatia (média)", 30, "Fatia (média) (30g)"],
        ["Colher", 12.5, "Colher (12.5g)"],
        ["Copo 200ml", 206, "Copo 200ml (206g)"],
        ["Pedaço (30 g)", 30, undefined],
        ["g", 1, undefined],
        ["ml", 1, undefined],
      ])("deve guardar na unidade o peso da medida caseira: %s de %s g", async (unidade, quantidadeEmGramas, esperada) => {
        preparar(alimentoOculto([item("i1", {}, { quantidade: 2, unidade, medidaCaseira: { quantidadeEmGramas } })]));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        const gravadas = txMock.planoAlimento.updateMany.mock.calls.map(([args]) => args?.data).filter((data) => data && "unidade" in data);
        expect(gravadas).toEqual(esperada ? [{ unidade: esperada }] : []);
      });

      it("deve recusar com 409 e a data quando o paciente está inativo há 29 dias", async () => {
        preparar(alimentoOculto([item("i1", { vinculo: inativoHa(29) })]));

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({
          statusCode: 409,
          message: expect.stringContaining("11/01/2027"),
        });
        esperarNadaGravado();
      });

      it.each([
        ["no fim da tarde", "2026-12-11T20:00:00.000Z"],
        // 23h de 11/12 em Brasília, já 12/12 em UTC.
        ["tarde da noite", "2026-12-12T02:00:00.000Z"],
      ])("deve liberar no dia informado mesmo que a inativação tenha sido %s", async (_caso, inativadoEm) => {
        preparar(alimentoOculto([item("i1", { vinculo: inativoHa(0, { inativadoEm: new Date(inativadoEm) }) })]));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        expect(txMock.alimento.delete).toHaveBeenCalledOnce();
      });

      it("deve recusar com 409 quando um dos pacientes ainda está na carência", async () => {
        preparar(
          alimentoOculto([
            item("i1", { pacienteId: "p1", vinculo: inativoHa(60) }),
            item("i2", { pacienteId: "p2", vinculo: inativoHa(5) }),
          ]),
        );

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 409 });
        esperarNadaGravado();
      });

      it("deve liberar na hora quando o paciente foi anonimizado", async () => {
        preparar(alimentoOculto([item("i1", { vinculo: inativoHa(0, { anonimizadoEm: AGORA }) })]));

        await liberarVaga(mockAlimentoId, mockClinicaId);

        expect(txMock.alimento.delete).toHaveBeenCalledOnce();
      });

      it.each([
        ["um plano de paciente ativo", item("x", { vinculo: { ...inativoHa(40), status: "ATIVO", inativadoEm: null } })],
        ["um modelo", item("x", { isTemplate: true, pacienteId: null })],
        ["um plano de outra clínica", item("x", { clinicaId: "clinica-2" })],
      ])("deve recusar com 409 quando %s usa o alimento", async (_caso, bloqueio) => {
        preparar(alimentoOculto([item("i1", {}), bloqueio]));

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 409 });
        esperarNadaGravado();
      });

      it("deve recusar com 409 quando o alimento ainda está ativo", async () => {
        preparar(alimentoOculto([item("i1", {})], { ativo: true }));

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 409 });
        esperarNadaGravado();
      });

      it("deve recusar com 409 o alimento oculto sem uso, que não ocupa vaga", async () => {
        preparar(alimentoOculto([]));

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 409 });
        esperarNadaGravado();
      });

      it("deve retornar 404 para alimento de outra clínica ou da TACO", async () => {
        preparar(null);

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 404 });
        esperarNadaGravado();
      });

      it("deve responder 409 quando uma referência nova impede apagar o alimento (P2003)", async () => {
        preparar(alimentoOculto([item("i1", {})]));
        txMock.alimento.delete.mockRejectedValue(Object.assign(new Error("FK"), { code: "P2003" }));

        await expect(liberarVaga(mockAlimentoId, mockClinicaId)).rejects.toMatchObject({ statusCode: 409 });
      });
    });
  });
});
