import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockDeep, mockReset, type DeepMockProxy } from "vitest-mock-extended";
import { CHAVES_COTA, CODIGOS_ERRO } from "@nutricao/shared";

vi.mock("@/shared/providers/prisma", async () => {
  const { mockDeep } = await import("vitest-mock-extended");
  return {
    prisma: mockDeep(),
  };
});

// A cota em si (limite, uso, null = ilimitado) é testada em assert-quota.spec.ts; aqui importa
// onde e com o que o service a chama (SAASN-222).
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import type { PrismaClient } from "../../../../prisma/generated/client";

import * as service from "./questionarios.service";

const prismaMockStr = prisma as unknown as DeepMockProxy<PrismaClient>;
// Transação separada do prisma global: prova que a trava, a cota e a escrita vão pelo `tx` do
// comTravaDaClinica, e não pelo prisma global.
const txMock = mockDeep<PrismaClient>();

const erroDeCota = () =>
  new AppError("O plano da clínica permite até 2 questionário(s) ativo(s).", 402, CODIGOS_ERRO.QUOTA_EXCEEDED);

type ComOrdem = { mock: { invocationCallOrder: number[] } };

/** Cada função foi chamada, e a primeira chamada de cada uma veio depois da anterior. */
function esperarOrdem(...fns: ComOrdem[]) {
  const ordens = fns.map((fn) => fn.mock.invocationCallOrder[0]);
  ordens.forEach((ordem) => expect(ordem).toBeDefined());
  for (let i = 1; i < ordens.length; i++) {
    expect(ordens[i - 1]).toBeLessThan(ordens[i]);
  }
}

describe("Questionarios Service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReset(prismaMockStr);
    mockReset(txMock);
    txMock.$queryRaw.mockResolvedValue([{ id: "clinica-travada" }] as never); // a trava acha a clínica (SAASN-225)
    vi.mocked(assertQuota).mockReset();
    prismaMockStr.$transaction.mockImplementation(async (cb: any) => cb(txMock));
  });

  const clinicaId = "clinica-123";

  describe("Criação de questionário", () => {
    const payload = { nome: "Novo Questionario", versao: 1 };

    function clinicaSemConflito() {
      txMock.clinica.findUnique.mockResolvedValueOnce({ id: clinicaId } as any);
      txMock.questionario.findFirst.mockResolvedValueOnce(null);
      txMock.questionario.create.mockResolvedValueOnce({
        id: "quest-1",
        clinicaId,
        nome: payload.nome,
        versao: 1,
        ativo: true,
      } as any);
    }

    it("deve criar um questionário com sucesso quando não existe conflito de nome e versão", async () => {
      clinicaSemConflito();

      const result = await service.criarQuestionario(clinicaId, payload);

      expect(txMock.questionario.findFirst).toHaveBeenCalledWith({
        where: { clinicaId, nome: payload.nome, versao: 1 },
      });
      expect(result).toHaveProperty("id", "quest-1");
    });

    it("deve chamar assertQuota(tx, clinicaId, 'max_questionarios') e criar o questionário pelo tx", async () => {
      clinicaSemConflito();

      await service.criarQuestionario(clinicaId, payload);

      expect(prismaMockStr.$transaction).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledExactlyOnceWith(txMock, clinicaId, CHAVES_COTA.MAX_QUESTIONARIOS);
      esperarOrdem(
        txMock.$queryRaw,
        txMock.questionario.findFirst,
        vi.mocked(assertQuota),
        txMock.questionario.create,
      );
      expect(txMock.questionario.create).toHaveBeenCalledWith({
        data: { ...payload, versao: 1, clinicaId },
      });
      expect(prismaMockStr.questionario.create).not.toHaveBeenCalled();
    });

    it("deve retornar 402 ao criar questionário no limite sem criar", async () => {
      clinicaSemConflito();
      vi.mocked(assertQuota).mockRejectedValueOnce(erroDeCota());

      await expect(service.criarQuestionario(clinicaId, payload)).rejects.toMatchObject({
        statusCode: 402,
        codigo: CODIGOS_ERRO.QUOTA_EXCEEDED,
      });
      expect(txMock.questionario.create).not.toHaveBeenCalled();
      expect(prismaMockStr.questionario.create).not.toHaveBeenCalled();
    });

    it("não deve chamar assertQuota ao criar questionário com ativo: false", async () => {
      clinicaSemConflito();

      await service.criarQuestionario(clinicaId, { ...payload, ativo: false });

      expect(assertQuota).not.toHaveBeenCalled();
      expect(txMock.questionario.create).toHaveBeenCalledWith({
        data: { ...payload, ativo: false, versao: 1, clinicaId },
      });
    });

    it("deve falhar ao tentar criar se a clínica não existir", async () => {
      txMock.clinica.findUnique.mockResolvedValueOnce(null);

      await expect(service.criarQuestionario(clinicaId, { nome: "Novo Questionario" })).rejects.toThrow(
        "Clínica não encontrada",
      );
      expect(assertQuota).not.toHaveBeenCalled();
    });

    it("deve responder 400 de nome e versão duplicados antes de conferir a cota", async () => {
      txMock.clinica.findUnique.mockResolvedValueOnce({ id: clinicaId } as any);
      txMock.questionario.findFirst.mockResolvedValueOnce({ id: "existente" } as any);

      await expect(service.criarQuestionario(clinicaId, payload)).rejects.toMatchObject({
        message: "Esse questionário já existe",
        statusCode: 400,
      });
      expect(assertQuota).not.toHaveBeenCalled();
      expect(txMock.questionario.create).not.toHaveBeenCalled();
    });
  });

  describe("Soft delete", () => {
    it("deve mudar a flag ativo para false ao excluir questionário existente", async () => {
      const questionarioId = "quest-ref";

      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({
        id: questionarioId,
        ativo: true,
      } as any);

      await service.excluirQuestionario(clinicaId, questionarioId);

      expect(prismaMockStr.questionario.update).toHaveBeenCalledWith({
        where: { id: questionarioId },
        data: { ativo: false },
      });
    });

    it("deve ignorar exclusão de questionário que já está inativo", async () => {
      const questionarioId = "quest-ref";

      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({
        id: questionarioId,
        ativo: false,
      } as any);

      await service.excluirQuestionario(clinicaId, questionarioId);

      expect(prismaMockStr.questionario.update).not.toHaveBeenCalled();
    });
  });

  describe("Validação de overlap de regras de interpretação", () => {
    const questionarioId = "quest-ref";

    /** 1ª leitura: buscarQuestionarioDaClinica (404 de outra clínica vem antes de tudo). */
    function questionarioDaClinica() {
      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({ id: questionarioId } as any);
    }

    it("deve falhar se regra inserida sobrepor outra existente", async () => {
      questionarioDaClinica();
      prismaMockStr.regraInterpretacao.findFirst.mockResolvedValueOnce({
        id: "sobreposta",
      } as any);

      await expect(
        service.adicionarRegra(clinicaId, questionarioId, {
          pontuacaoMin: 10,
          pontuacaoMax: 20,
          classificacao: "Moderada",
        }),
      ).rejects.toThrow("Faixa de pontuação sobreposta com regra existente");
    });

    it("deve falhar se pontuacaoMin > pontuacaoMax", async () => {
      questionarioDaClinica();

      await expect(
        service.adicionarRegra(clinicaId, questionarioId, {
          pontuacaoMin: 20,
          pontuacaoMax: 10,
          classificacao: "Inválida",
        }),
      ).rejects.toThrow("pontuacaoMin deve ser menor ou igual à pontuacaoMax");
    });
  });

  // SAASN-228: um pedido que responde 400 não grava nada — nem clone, nem troca da versão ativa.
  describe("Validação da regra antes de clonar (SAASN-228)", () => {
    const questionarioId = "quest-com-avaliacoes";

    /** buscarQuestionarioDaClinica encontra o questionário (que tem avaliações, então clonaria). */
    function questionarioComAvaliacoes() {
      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({ id: questionarioId } as any);
    }

    function esperarQueNadaFoiGravado() {
      expect(prismaMockStr.$transaction).not.toHaveBeenCalled();
      expect(txMock.questionario.updateMany).not.toHaveBeenCalled();
      expect(txMock.questionario.create).not.toHaveBeenCalled();
      expect(prismaMockStr.questionario.create).not.toHaveBeenCalled();
      expect(prismaMockStr.regraInterpretacao.create).not.toHaveBeenCalled();
      expect(assertQuota).not.toHaveBeenCalled();
    }

    it("não deve clonar quando pontuacaoMin > pontuacaoMax", async () => {
      questionarioComAvaliacoes();

      await expect(
        service.adicionarRegra(clinicaId, questionarioId, {
          pontuacaoMin: 20,
          pontuacaoMax: 10,
          classificacao: "Inválida",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMockStr.questionario.findFirst).toHaveBeenCalledOnce();
      expect(prismaMockStr.regraInterpretacao.findFirst).not.toHaveBeenCalled();
      esperarQueNadaFoiGravado();
    });

    it("não deve clonar quando a faixa sobrepõe regra existente do questionário original", async () => {
      questionarioComAvaliacoes();
      prismaMockStr.regraInterpretacao.findFirst.mockResolvedValueOnce({ id: "sobreposta" } as any);

      await expect(
        service.adicionarRegra(clinicaId, questionarioId, {
          pontuacaoMin: 5,
          pontuacaoMax: 15,
          classificacao: "Moderada",
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMockStr.regraInterpretacao.findFirst).toHaveBeenCalledWith({
        where: {
          questionarioId,
          NOT: [{ pontuacaoMax: { lt: 5 } }, { pontuacaoMin: { gt: 15 } }],
        },
        select: { id: true },
      });
      expect(prismaMockStr.questionario.findFirst).toHaveBeenCalledOnce();
      esperarQueNadaFoiGravado();
    });

    it("deve responder 404 para questionário de outra clínica antes de validar a faixa", async () => {
      prismaMockStr.questionario.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.adicionarRegra(clinicaId, "quest-de-outra-clinica", {
          pontuacaoMin: 20,
          pontuacaoMax: 10,
          classificacao: "Inválida",
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMockStr.questionario.findFirst).toHaveBeenCalledWith({
        where: { id: "quest-de-outra-clinica", clinicaId },
        select: { id: true },
      });
      expect(prismaMockStr.regraInterpretacao.findFirst).not.toHaveBeenCalled();
      esperarQueNadaFoiGravado();
    });

    it("deve clonar e criar a regra na nova versão quando a faixa é válida e há avaliações", async () => {
      questionarioComAvaliacoes();
      prismaMockStr.regraInterpretacao.findFirst.mockResolvedValueOnce(null);
      prismaMockStr.questionario.findFirst
        .mockResolvedValueOnce({ id: questionarioId, _count: { avaliacoes: 3 } } as any)
        .mockResolvedValueOnce({
          id: questionarioId,
          nome: "Questionario Base",
          versao: 1,
          ativo: true,
          labelEscolha: [],
          modulos: [],
          regras: [{ pontuacaoMin: 0, pontuacaoMax: 10, classificacao: "Leve" }],
        } as any);
      prismaMockStr.questionario.aggregate.mockResolvedValueOnce({ _max: { versao: 1 } } as any);
      txMock.questionario.updateMany.mockResolvedValueOnce({ count: 1 });
      txMock.questionario.create.mockResolvedValueOnce({ id: "novo-quest", versao: 2 } as any);
      prismaMockStr.regraInterpretacao.create.mockResolvedValueOnce({ id: "regra-nova" } as any);

      const regra = await service.adicionarRegra(clinicaId, questionarioId, {
        pontuacaoMin: 11,
        pontuacaoMax: 20,
        classificacao: "Moderada",
      });

      expect(regra).toEqual({ id: "regra-nova" });
      expect(prismaMockStr.regraInterpretacao.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ questionarioId }) }),
      );
      esperarOrdem(
        prismaMockStr.regraInterpretacao.findFirst,
        txMock.questionario.create,
        prismaMockStr.regraInterpretacao.create,
      );
      expect(prismaMockStr.regraInterpretacao.create).toHaveBeenCalledWith({
        data: {
          questionarioId: "novo-quest",
          pontuacaoMin: 11,
          pontuacaoMax: 20,
          classificacao: "Moderada",
        },
      });
    });
  });

  describe("Versionamento automático (Clone)", () => {
    const questionarioId = "quest-123";

    /**
     * Questionário com avaliações (força o clone). `desativados` é o retorno do updateMany:
     * 1 quando havia versão ativa com o mesmo nome (saldo zero), 0 quando o original foi
     * excluído e nenhuma versão está ativa (o clone ocupa +1).
     */
    function prepararClone(desativados: number) {
      prismaMockStr.questionario.findFirst
        .mockResolvedValueOnce({
          id: questionarioId,
          nome: "Questionario Base",
          _count: { avaliacoes: 5 },
        } as any)
        .mockResolvedValueOnce({
          id: questionarioId,
          nome: "Questionario Base",
          versao: 1,
          ativo: desativados > 0,
          labelEscolha: [{ label: "A", nota: 1 }],
          modulos: [{ nome: "M1", ordem: 1, perguntas: [] }],
          regras: [{ pontuacaoMin: 0, pontuacaoMax: 10, classificacao: "B" }],
        } as any);
      prismaMockStr.questionario.aggregate.mockResolvedValueOnce({
        _max: { versao: 1 },
      } as any);
      txMock.questionario.updateMany.mockResolvedValueOnce({ count: desativados });
      txMock.questionario.create.mockResolvedValueOnce({
        id: "novo-quest-456",
        versao: 2,
      } as any);
    }

    it("deve identificar a mutação, verificar se há avaliações e não clonar se avaliacoes for 0", async () => {
      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({
        id: questionarioId,
        _count: { avaliacoes: 0 },
      } as any);

      const result = await service.resolverQuestionarioParaMutacaoEstrutural(
        clinicaId,
        questionarioId,
      );

      expect(result).toEqual({ questionarioId, versionado: false });
      expect(prismaMockStr.$transaction).not.toHaveBeenCalled();
      expect(assertQuota).not.toHaveBeenCalled();
    });

    it("não deve chamar assertQuota ao clonar quando o updateMany desativou ao menos uma versão", async () => {
      prepararClone(1);

      const result = await service.resolverQuestionarioParaMutacaoEstrutural(
        clinicaId,
        questionarioId,
      );

      expect(result).toEqual({
        questionarioId: "novo-quest-456",
        versionado: true,
      });
      expect(assertQuota).not.toHaveBeenCalled();
      esperarOrdem(txMock.$queryRaw, txMock.questionario.updateMany, txMock.questionario.create);
      expect(txMock.questionario.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            versao: 2,
            nome: "Questionario Base",
            clinicaId: clinicaId,
            ativo: true,
          }),
        }),
      );
    });

    it("deve retornar 402 ao clonar questionário excluído sem versão ativa no limite, sem criar o clone", async () => {
      prepararClone(0);
      vi.mocked(assertQuota).mockRejectedValueOnce(erroDeCota());

      await expect(
        service.resolverQuestionarioParaMutacaoEstrutural(clinicaId, questionarioId),
      ).rejects.toMatchObject({ statusCode: 402, codigo: CODIGOS_ERRO.QUOTA_EXCEEDED });
      expect(txMock.questionario.create).not.toHaveBeenCalled();
      expect(prismaMockStr.questionario.create).not.toHaveBeenCalled();
    });

    it("deve criar o clone ativo de questionário excluído abaixo do limite", async () => {
      prepararClone(0);

      const result = await service.resolverQuestionarioParaMutacaoEstrutural(
        clinicaId,
        questionarioId,
      );

      expect(result).toEqual({ questionarioId: "novo-quest-456", versionado: true });
      expect(prismaMockStr.$transaction).toHaveBeenCalledOnce();
      expect(assertQuota).toHaveBeenCalledExactlyOnceWith(txMock, clinicaId, CHAVES_COTA.MAX_QUESTIONARIOS);
      esperarOrdem(
        txMock.$queryRaw,
        txMock.questionario.updateMany,
        vi.mocked(assertQuota),
        txMock.questionario.create,
      );
      expect(txMock.questionario.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ clinicaId, ativo: true, versao: 2 }),
        }),
      );
    });

    it("não deve gravar a regra quando o clone do questionário excluído responder 402", async () => {
      // buscarQuestionarioDaClinica vem antes das validações (SAASN-228); depois, o clone.
      prismaMockStr.questionario.findFirst.mockResolvedValueOnce({ id: questionarioId } as any);
      prepararClone(0);
      vi.mocked(assertQuota).mockRejectedValueOnce(erroDeCota());

      await expect(
        service.adicionarRegra(clinicaId, questionarioId, {
          pontuacaoMin: 0,
          pontuacaoMax: 10,
          classificacao: "Leve",
        }),
      ).rejects.toMatchObject({ statusCode: 402 });
      expect(prismaMockStr.regraInterpretacao.create).not.toHaveBeenCalled();
    });
  });
});
