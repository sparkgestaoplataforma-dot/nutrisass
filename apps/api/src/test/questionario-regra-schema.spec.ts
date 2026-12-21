import { describe, it, expect } from "vitest";
import { createQuestionarioRegrasInterpretacaoSchema } from "@nutricao/shared";

/**
 * Contrato de `POST /questionarios/:id/regras`: a faixa invertida para no `validate` da rota,
 * antes do service (que pode clonar o questionário) — SAASN-228. Como toda falha de Zod, o
 * `errorHandler` responde 422 com a mensagem em `errors.pontuacaoMax`; o 400 do service fica
 * como segunda barreira para quem chamar `adicionarRegra` sem passar pela rota.
 */
describe("createQuestionarioRegrasInterpretacaoSchema", () => {
  it("deve aceitar pontuacaoMin igual à pontuacaoMax", () => {
    const resultado = createQuestionarioRegrasInterpretacaoSchema.safeParse({
      pontuacaoMin: 10,
      pontuacaoMax: 10,
      classificacao: "Moderada",
    });

    expect(resultado.success).toBe(true);
  });

  it("deve recusar pontuacaoMin > pontuacaoMax", () => {
    const resultado = createQuestionarioRegrasInterpretacaoSchema.safeParse({
      pontuacaoMin: 20,
      pontuacaoMax: 10,
      classificacao: "Inválida",
    });

    expect(resultado.success).toBe(false);
    expect(resultado.error?.issues).toContainEqual(
      expect.objectContaining({
        path: ["pontuacaoMax"],
        message: "pontuacaoMin deve ser menor ou igual à pontuacaoMax",
      }),
    );
  });
});
