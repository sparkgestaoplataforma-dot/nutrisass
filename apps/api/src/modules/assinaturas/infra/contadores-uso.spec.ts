import { describe, it, expect } from "vitest";
import { CHAVES_COTA } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { contarUso } from "./contadores-uso";

const CLINICA = "clinica-1";
const tx = prismaMock as never;

describe("contarUso (SAASN-208)", () => {
  it("contarUso deve contar o PROPRIETARIO como profissional clínico", async () => {
    prismaMock.clinicaUsuario.count.mockResolvedValue(3);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS)).resolves.toBe(3);
    expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, status: "ATIVO", perfil: { in: ["PROPRIETARIO", "ADMIN", "NUTRICIONISTA"] } },
    });
  });

  it("deve contar só os vínculos ATIVOS de SECRETARIA da clínica", async () => {
    prismaMock.clinicaUsuario.count.mockResolvedValue(1);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_SECRETARIAS)).resolves.toBe(1);
    expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, status: "ATIVO", perfil: "SECRETARIA" },
    });
  });

  it("deve contar só os planos alimentares template da clínica", async () => {
    prismaMock.planoAlimentar.count.mockResolvedValue(2);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_TEMPLATES_PLANO)).resolves.toBe(2);
    expect(prismaMock.planoAlimentar.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, isTemplate: true } });
  });

  it("deve contar só os questionários ativos da clínica", async () => {
    prismaMock.questionario.count.mockResolvedValue(4);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_QUESTIONARIOS)).resolves.toBe(4);
    expect(prismaMock.questionario.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, ativo: true } });
  });

  it("deve contar só os alimentos ativos da própria clínica (a TACO, sem clinicaId, fica de fora)", async () => {
    prismaMock.alimento.count.mockResolvedValue(7);

    await expect(contarUso(tx, CLINICA, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM)).resolves.toBe(7);
    expect(prismaMock.alimento.count).toHaveBeenCalledWith({ where: { clinicaId: CLINICA, ativo: true } });
  });

  it("deve ter um contador para cada chave de cota", async () => {
    prismaMock.clinicaUsuario.count.mockResolvedValue(0);
    prismaMock.planoAlimentar.count.mockResolvedValue(0);
    prismaMock.questionario.count.mockResolvedValue(0);
    prismaMock.alimento.count.mockResolvedValue(0);

    for (const chave of Object.values(CHAVES_COTA)) {
      await expect(contarUso(tx, CLINICA, chave)).resolves.toBe(0);
    }
  });

  it("deve recusar uma chave que não seja de cota", async () => {
    await expect(contarUso(tx, CLINICA, "relatorios_completos" as never)).rejects.toThrow(/chave de cota/i);
  });
});
