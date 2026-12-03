import { describe, it, expect } from "vitest";
import { cpfSchema, cpfValido, normalizarCpf } from "@nutricao/shared";

/**
 * Contrato compartilhado de CPF (`@nutricao/shared`), usado no cadastro/login de
 * `Usuario` e no cadastro de `Paciente`: aceita com ou sem máscara, valida os
 * dígitos verificadores e rejeita sequências repetidas.
 */
describe("cpf.schema", () => {
  describe("normalizarCpf", () => {
    it("remove a máscara, mantendo somente os dígitos", () => {
      expect(normalizarCpf("529.982.247-25")).toBe("52998224725");
    });
  });

  describe("cpfValido", () => {
    it.each(["52998224725", "529.982.247-25", "123.456.789-09", "11144477735"])(
      "aceita CPF com dígitos verificadores corretos (%s)",
      (cpf) => {
        expect(cpfValido(cpf)).toBe(true);
      },
    );

    it.each(["123.456.789-01", "52998224724", "52998224715"])(
      "rejeita CPF com dígito verificador incorreto (%s)",
      (cpf) => {
        expect(cpfValido(cpf)).toBe(false);
      },
    );

    it.each(["000.000.000-00", "11111111111", "99999999999"])(
      "rejeita sequências de dígitos repetidos (%s)",
      (cpf) => {
        expect(cpfValido(cpf)).toBe(false);
      },
    );

    it.each(["", "5299822472", "529982247250"])("rejeita CPF sem 11 dígitos (%s)", (cpf) => {
      expect(cpfValido(cpf)).toBe(false);
    });
  });

  describe("cpfSchema", () => {
    it("aceita CPF válido com máscara", () => {
      expect(cpfSchema.safeParse("529.982.247-25").success).toBe(true);
    });

    it("exige o CPF", () => {
      const r = cpfSchema.safeParse("");
      expect(r.success).toBe(false);
      expect(r.error?.issues[0].message).toBe("CPF é obrigatório");
    });

    it("informa quando faltam dígitos", () => {
      const r = cpfSchema.safeParse("529.982.247");
      expect(r.success).toBe(false);
      expect(r.error?.issues[0].message).toBe("CPF deve conter 11 dígitos");
    });

    it("rejeita CPF com dígitos verificadores inválidos", () => {
      const r = cpfSchema.safeParse("123.456.789-01");
      expect(r.success).toBe(false);
      expect(r.error?.issues.map((i) => i.message)).toEqual(["CPF inválido"]);
    });
  });
});
