import { describe, it, expect, beforeEach } from "vitest";
import { CHAVES_COTA, Perfil } from "@nutricao/shared";
import { mockDeep, mockReset } from "vitest-mock-extended";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { chaveCotaDoPerfil, contarUso } from "./contadores-uso";

const CLINICA = "clinica-1";
/** `tx` próprio, separado do `prisma` global mockado: um acesso fora da transação não passa despercebido. */
const txMock = mockDeep<PrismaClient>();
const tx = txMock as never;

describe("contarUso (SAASN-208)", () => {
  beforeEach(() => mockReset(txMock));

  it("contarUso deve contar o PROPRIETARIO como profissional clínico", async () => {
    txMock.clinicaUsuario.count.mockResolvedValue(3);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS)).resolves.toBe(3);
    expect(txMock.clinicaUsuario.count).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, status: "ATIVO", perfil: { in: ["PROPRIETARIO", "ADMIN", "NUTRICIONISTA"] } },
    });
  });

  it("deve contar só os vínculos ATIVOS de SECRETARIA da clínica", async () => {
    txMock.clinicaUsuario.count.mockResolvedValue(1);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS)).resolves.toBe(1);
    expect(txMock.clinicaUsuario.count).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, status: "ATIVO", perfil: "SECRETARIA" },
    });
  });

  it("deve contar só os planos alimentares template da clínica", async () => {
    txMock.planoAlimentar.count.mockResolvedValue(2);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_TEMPLATES_PLANO)).resolves.toBe(2);
    expect(txMock.planoAlimentar.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, isTemplate: true } });
  });

  it("deve contar só os questionários ativos da clínica", async () => {
    txMock.questionario.count.mockResolvedValue(4);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).resolves.toBe(4);
    expect(txMock.questionario.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, ativo: true } });
  });

  it("deve contar os alimentos da própria clínica ativos ou ainda em uso em plano ou modelo (a TACO, sem clinicaId, fica de fora)", async () => {
    txMock.alimento.count.mockResolvedValue(7);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM)).resolves.toBe(7);
    expect(txMock.alimento.count).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, OR: [{ ativo: true }, { planosAlimentos: { some: {} } }] },
    });
  });

  it("deve ter um contador para cada chave de cota", async () => {
    txMock.clinicaUsuario.count.mockResolvedValue(0);
    txMock.planoAlimentar.count.mockResolvedValue(0);
    txMock.questionario.count.mockResolvedValue(0);
    txMock.alimento.count.mockResolvedValue(0);

    for (const chave of Object.values(CHAVES_COTA)) {
      await expect(contarUso(tx, CLINICA, chave)).resolves.toBe(0);
    }
  });

  it("deve recusar uma chave que não seja de cota", async () => {
    await expect(contarUso(tx, CLINICA, "relatorios_completos" as never)).rejects.toThrow(/chave de cota/i);
  });
});

describe("chaveCotaDoPerfil (SAASN-220)", () => {
  it.each([
    [Perfil.PROPRIETARIO, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS],
    [Perfil.ADMIN, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS],
    [Perfil.NUTRICIONISTA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS],
    [Perfil.SECRETARIA, CHAVES_COTA.MAX_SECRETARIAS],
  ])(
    "chaveCotaDoPerfil deve mapear PROPRIETARIO, ADMIN e NUTRICIONISTA para max_profissionais_clinicos e SECRETARIA para max_secretarias (%s)",
    (perfil, chave) => {
      expect(chaveCotaDoPerfil(perfil)).toBe(chave);
    },
  );

  it("deve recusar um perfil sem cota de assento, em vez de contá-lo como secretária", () => {
    expect(() => chaveCotaDoPerfil("PACIENTE" as never)).toThrow(/sem cota de assento/i);
  });
});
