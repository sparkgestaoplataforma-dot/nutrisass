import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CHAVES_COTA,
  CHAVES_FEATURE,
  COTAS_GRATUITAS,
  quotasJsonSchema,
  featuresJsonSchema,
  efeitoAddonSchema,
} from "@nutricao/shared";

/**
 * SAASN-205: catálogo comercial (planos e add-ons) e contratos dos JSONs de
 * entitlements. O catálogo inicial é inserido pela própria migration; o fixture
 * destes testes é lido do `migration.sql`, para que o schema Zod e a migration
 * não possam divergir sem que um teste falhe.
 */
const PASTA_MIGRATIONS = join(__dirname, "../../prisma/migrations");
const pastaCatalogo = readdirSync(PASTA_MIGRATIONS).find((p) => p.endsWith("_planos_e_assinaturas"));
const SQL = pastaCatalogo ? readFileSync(join(PASTA_MIGRATIONS, pastaCatalogo, "migration.sql"), "utf8") : "";

/** JSONs literais (`'{...}'`) da linha do INSERT do catálogo que contém o código informado. */
function jsonsDaLinha(codigo: string): unknown[] {
  const linha = SQL.split("\n").find((l) => l.includes("gen_random_uuid()") && l.includes(`'${codigo}'`));
  if (!linha) throw new Error(`código ${codigo} não encontrado no migration.sql do catálogo`);
  return [...linha.matchAll(/'(\{.*?\})'/g)].map((m) => JSON.parse(m[1]));
}

const PLANOS = ["GRATUITO", "PLUS", "PRO"] as const;
const ADDONS = [
  "PACOTE_PROFISSIONAIS",
  "PACOTE_SECRETARIAS",
  "TEMPLATES_ILIMITADOS",
  "QUESTIONARIOS_ILIMITADOS",
  "ALIMENTOS_ILIMITADOS",
  "RELATORIOS_COMPLETOS",
] as const;

describe("catálogo de entitlements (SAASN-205)", () => {
  it("deve declarar uma cota gratuita para cada chave de CHAVES_COTA", () => {
    expect(Object.keys(COTAS_GRATUITAS).sort()).toEqual(Object.values(CHAVES_COTA).sort());
    expect(COTAS_GRATUITAS).toEqual({
      max_profissionais_clinicos: 1,
      max_secretarias: 1,
      max_templates_plano: 2,
      max_questionarios: 1,
      max_alimentos_custom: 10,
    });
  });

  it("deve aceitar no quotasJsonSchema os valores dos planos GRATUITO, PLUS e PRO da migration", () => {
    expect(pastaCatalogo).toBeDefined();
    const [quotasGratuito] = jsonsDaLinha("GRATUITO");
    expect(quotasJsonSchema.parse(quotasGratuito)).toEqual(COTAS_GRATUITAS);

    for (const codigo of PLANOS) {
      const [quotas, features] = jsonsDaLinha(codigo);
      expect(quotasJsonSchema.safeParse(quotas).success, `quotas de ${codigo}`).toBe(true);
      expect(featuresJsonSchema.safeParse(features).success, `features de ${codigo}`).toBe(true);
    }

    expect(jsonsDaLinha("PLUS")[0]).toMatchObject({ max_profissionais_clinicos: 1, max_secretarias: 1, max_templates_plano: null });
    expect(jsonsDaLinha("PRO")[0]).toMatchObject({ max_profissionais_clinicos: 5, max_secretarias: 3, max_alimentos_custom: null });
    expect(jsonsDaLinha("GRATUITO")[1]).toEqual({ [CHAVES_FEATURE.RELATORIOS_COMPLETOS]: false });
    expect(jsonsDaLinha("PLUS")[1]).toEqual({ [CHAVES_FEATURE.RELATORIOS_COMPLETOS]: true });
  });

  it("deve aceitar no efeitoAddonSchema o efeito de cada add-on da migration", () => {
    for (const codigo of ADDONS) {
      const [efeito] = jsonsDaLinha(codigo);
      expect(efeitoAddonSchema.safeParse(efeito).success, `efeito de ${codigo}`).toBe(true);
    }
    expect(jsonsDaLinha("PACOTE_PROFISSIONAIS")[0]).toEqual({
      tipo: "QUOTA_PACK",
      cota: CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS,
      incremento: 5,
    });
  });

  it("deve recusar no efeitoAddonSchema chave de cota desconhecida", () => {
    expect(efeitoAddonSchema.safeParse({ tipo: "QUOTA_PACK", cota: "max_pacientes", incremento: 5 }).success).toBe(false);
    expect(efeitoAddonSchema.safeParse({ tipo: "QUOTA_UNLIMITED", cota: "max_pacientes" }).success).toBe(false);
    expect(efeitoAddonSchema.safeParse({ tipo: "FEATURE_FLAG", feature: "chatbot" }).success).toBe(false);
  });

  it("deve aceitar null como cota ilimitada", () => {
    const quotas = { ...COTAS_GRATUITAS, max_questionarios: null };
    expect(quotasJsonSchema.parse(quotas).max_questionarios).toBeNull();
  });

  it("deve recusar cota negativa, fracionária, ausente ou desconhecida", () => {
    expect(quotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_secretarias: -1 }).success).toBe(false);
    expect(quotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_secretarias: 1.5 }).success).toBe(false);
    const { max_secretarias: _omitida, ...semSecretarias } = COTAS_GRATUITAS;
    expect(quotasJsonSchema.safeParse(semSecretarias).success).toBe(false);
    expect(quotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_pacientes: 10 }).success).toBe(false);
  });
});
