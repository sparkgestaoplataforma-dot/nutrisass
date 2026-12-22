import { describe, it, expect, vi, beforeEach } from "vitest";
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
});
