import { describe, it, expect } from "vitest";
import {
  createPacienteSchema,
  updateIdentidadePacienteSchema,
  updatePacienteSchema,
  vincularPacienteSchema,
  createPacienteQuestionarioAvaliacaoSchema,
  verificarIdentidadeConsentimentoSchema,
} from "@nutricao/shared";

/**
 * Contratos de paciente (`@nutricao/shared`): dados globais (CPF, sexo, nascimento)
 * não fazem parte das operações cadastrais comuns de uma clínica.
 */
describe("paciente.schema", () => {
  const ficha = { nome: "Maria", whatsapp: "11999998888" };

  describe("createPacienteSchema (paciente novo)", () => {
    it("não aceita CPF inválido em cadastro novo (validação não foi enfraquecida)", () => {
      expect(createPacienteSchema.safeParse({ ...ficha, cpf: "111.111.111-11" }).success).toBe(false);
      expect(createPacienteSchema.safeParse({ ...ficha, cpf: "123.456.789-01" }).success).toBe(false);
      expect(createPacienteSchema.safeParse({ ...ficha, cpf: "529.982.247-25" }).success).toBe(true);
    });

    it("exige data de nascimento no formato AAAA-MM-DD quando informada", () => {
      const base = { ...ficha, cpf: "52998224725" };
      expect(createPacienteSchema.safeParse({ ...base, dataNascimento: "20/05/1990" }).success).toBe(false);
      expect(createPacienteSchema.safeParse({ ...base, dataNascimento: "1990-05-20" }).success).toBe(true);
      expect(createPacienteSchema.parse({ ...base, dataNascimento: "" }).dataNascimento).toBeUndefined();
    });
  });

  describe("updatePacienteSchema (edição da ficha da clínica)", () => {
    it("CPF legado inválido não impede a edição dos demais campos: CPF/sexo/nascimento são descartados", () => {
      const resultado = updatePacienteSchema.safeParse({
        nome: "Maria S.",
        cpf: "111.111.111-11",
        sexo: "MASCULINO",
        dataNascimento: "2000-01-01",
      });
      expect(resultado.success).toBe(true);
      expect(resultado.success && resultado.data).toEqual({ nome: "Maria S." });
    });

    it("atualização parcial: campo ausente fica ausente; vazio vira null (limpar)", () => {
      expect(updatePacienteSchema.parse({ cep: "" })).toEqual({ cep: null });
      expect(updatePacienteSchema.parse({})).toEqual({});
    });
  });

  describe("vincularPacienteSchema (paciente existente)", () => {
    it("valida o CPF e descarta sexo e data de nascimento enviados no payload", () => {
      const dados = vincularPacienteSchema.parse({
        ...ficha,
        cpf: "529.982.247-25",
        sexo: "MASCULINO",
        dataNascimento: "2000-01-01",
      });
      expect(dados).not.toHaveProperty("sexo");
      expect(dados).not.toHaveProperty("dataNascimento");
      expect(vincularPacienteSchema.safeParse({ ...ficha, cpf: "111.111.111-11" }).success).toBe(false);
    });
  });

  describe("updateIdentidadePacienteSchema (correção controlada)", () => {
    it("CPF, quando informado, é sempre validado", () => {
      expect(updateIdentidadePacienteSchema.safeParse({ cpf: "111.111.111-11" }).success).toBe(false);
      expect(updateIdentidadePacienteSchema.safeParse({ cpf: "529.982.247-25" }).success).toBe(true);
    });

    it("exige ao menos um dado", () => {
      expect(updateIdentidadePacienteSchema.safeParse({}).success).toBe(false);
    });
  });

  describe("questionário público", () => {
    it("não possui campo de consentimento: o valor enviado é descartado", () => {
      const dados = createPacienteQuestionarioAvaliacaoSchema.parse({
        respostas: [],
        consentimentoCompartilhamento: true,
      });
      expect(dados).toEqual({ respostas: [] });
    });
  });

  describe("verificação de identidade do consentimento", () => {
    const token = "a".repeat(43);

    it("exige token no formato do link, CPF válido e data AAAA-MM-DD", () => {
      expect(
        verificarIdentidadeConsentimentoSchema.safeParse({ token, cpf: "52998224725", dataNascimento: "1990-05-20" })
          .success,
      ).toBe(true);
      expect(
        verificarIdentidadeConsentimentoSchema.safeParse({ token: "curto", cpf: "52998224725", dataNascimento: "1990-05-20" })
          .success,
      ).toBe(false);
      expect(
        verificarIdentidadeConsentimentoSchema.safeParse({ token: `${token}/../x`, cpf: "52998224725", dataNascimento: "1990-05-20" })
          .success,
      ).toBe(false);
    });
  });
});
