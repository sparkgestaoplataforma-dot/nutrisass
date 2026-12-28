import { describe, it, expect } from "vitest";
import { SEGREDO_BACKOFFICE_PADRAO, validarSegredosBackoffice } from "./validar-env-backoffice";

const producao = { NODE_ENV: "production", JWT_SECRET: "segredo-das-clinicas", JWT_BACKOFFICE_SECRET: "segredo-do-painel" };

describe("validarSegredosBackoffice (SAASN-238)", () => {
  it("em produção, aceita um segredo próprio", () => {
    expect(() => validarSegredosBackoffice(producao)).not.toThrow();
  });

  it.each([
    ["ausente", undefined],
    ["vazio", ""],
    ["só com espaços", "   "],
    ["igual ao padrão de desenvolvimento", SEGREDO_BACKOFFICE_PADRAO],
    ["igual ao JWT_SECRET", producao.JWT_SECRET],
  ])("em produção, lança erro com o segredo %s", (_caso, segredo) => {
    expect(() => validarSegredosBackoffice({ ...producao, JWT_BACKOFFICE_SECRET: segredo })).toThrow(
      /JWT_BACKOFFICE_SECRET/,
    );
  });

  it("não mostra o valor do segredo na mensagem de erro", () => {
    expect(() => validarSegredosBackoffice({ ...producao, JWT_BACKOFFICE_SECRET: producao.JWT_SECRET })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(producao.JWT_SECRET) }),
    );
  });

  it.each(["development", "test"])("em %s, aceita o padrão", (NODE_ENV) => {
    expect(() =>
      validarSegredosBackoffice({ ...producao, NODE_ENV, JWT_BACKOFFICE_SECRET: SEGREDO_BACKOFFICE_PADRAO }),
    ).not.toThrow();
  });
});
