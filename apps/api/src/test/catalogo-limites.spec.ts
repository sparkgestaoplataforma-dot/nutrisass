import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  COTAS_GRATUITAS,
  cotasJsonSchema,
  recursosJsonSchema,
  cotasCortesiaJsonSchema,
  recursosCortesiaJsonSchema,
  efeitoAdicionalSchema,
} from "@nutricao/shared";

/**
 * SAASN-205: catálogo comercial (planos e adicionais) e contratos dos JSONs de
 * limites. O catálogo inicial é inserido pela própria migration; o fixture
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

/**
 * Cotas do plano como ficam depois de todas as migrations: as do INSERT do catálogo com
 * os `jsonb_set` das migrations posteriores aplicados (ex.: SAASN-208, Gratuito com 2
 * questionários). A migration aplicada nunca é editada; o ajuste vem numa nova.
 */
function cotasAposMigrations(codigo: string): Record<string, unknown> {
  const cotas = { ...(jsonsDaLinha(codigo)[0] as Record<string, unknown>) };
  const posteriores = readdirSync(PASTA_MIGRATIONS)
    .filter((p) => pastaCatalogo && p > pastaCatalogo && !p.endsWith(".toml"))
    .sort();
  const ajuste =
    /UPDATE "planos"\s+SET "cotas_json" = jsonb_set\("cotas_json", '\{(\w+)\}', '([^']+)'::jsonb\)[^;]*?WHERE "codigo" = '(\w+)'/g;
  for (const pasta of posteriores) {
    const sql = readFileSync(join(PASTA_MIGRATIONS, pasta, "migration.sql"), "utf8");
    for (const [, chave, valor, alvo] of sql.matchAll(ajuste)) {
      if (alvo === codigo) cotas[chave] = JSON.parse(valor);
    }
  }
  return cotas;
}

const PLANOS = ["GRATUITO", "PLUS", "PRO"] as const;
const ADICIONAIS = [
  "PACOTE_PROFISSIONAIS",
  "PACOTE_SECRETARIAS",
  "TEMPLATES_ILIMITADOS",
  "QUESTIONARIOS_ILIMITADOS",
  "ALIMENTOS_ILIMITADOS",
  "RELATORIOS_COMPLETOS",
] as const;

describe("catálogo de limites (SAASN-205)", () => {
  it("deve declarar uma cota gratuita para cada chave de CHAVES_COTA", () => {
    expect(Object.keys(COTAS_GRATUITAS).sort()).toEqual(Object.values(CHAVES_COTA).sort());
    expect(COTAS_GRATUITAS).toEqual({
      max_profissionais_clinicos: 1,
      max_secretarias: 1,
      max_templates_plano: 2,
      // O questionário padrão do onboarding ocupa a cota: o padrão + 1 próprio (SAASN-208).
      max_questionarios: 2,
      max_alimentos_custom: 10,
    });
  });

  it("deve aceitar no cotasJsonSchema os valores dos planos GRATUITO, PLUS e PRO da migration", () => {
    expect(pastaCatalogo).toBeDefined();
    expect(cotasJsonSchema.parse(cotasAposMigrations("GRATUITO"))).toEqual(COTAS_GRATUITAS);

    for (const codigo of PLANOS) {
      const [cotas, recursos] = jsonsDaLinha(codigo);
      expect(cotasJsonSchema.safeParse(cotas).success, `cotas de ${codigo}`).toBe(true);
      expect(recursosJsonSchema.safeParse(recursos).success, `recursos de ${codigo}`).toBe(true);
    }

    expect(jsonsDaLinha("PLUS")[0]).toMatchObject({ max_profissionais_clinicos: 1, max_secretarias: 1, max_templates_plano: null });
    expect(jsonsDaLinha("PRO")[0]).toMatchObject({ max_profissionais_clinicos: 5, max_secretarias: 3, max_alimentos_custom: null });
    expect(jsonsDaLinha("GRATUITO")[1]).toEqual({ [CHAVES_RECURSO.RELATORIOS_COMPLETOS]: false });
    expect(jsonsDaLinha("PLUS")[1]).toEqual({ [CHAVES_RECURSO.RELATORIOS_COMPLETOS]: true });
    expect(Object.values(jsonsDaLinha("PRO")[1] as Record<string, boolean>).every(Boolean), "PRO libera todos os recursos").toBe(true);
  });

  it("deve tratar recurso ausente no JSON como desligado (chave nova não invalida planos já gravados)", () => {
    expect(recursosJsonSchema.parse({})).toEqual({ [CHAVES_RECURSO.RELATORIOS_COMPLETOS]: false });
    expect(recursosJsonSchema.safeParse({ chatbot: true }).success, "chave desconhecida continua recusada").toBe(false);
  });

  it("deve manter na cortesia só os recursos informados (ausente não vira false)", () => {
    expect(recursosCortesiaJsonSchema.parse({})).toEqual({});
    expect(cotasCortesiaJsonSchema.parse({ max_secretarias: 10 })).toEqual({ max_secretarias: 10 });
  });

  it("deve impedir alteração de COTAS_GRATUITAS em tempo de execução", () => {
    expect(Object.isFrozen(COTAS_GRATUITAS)).toBe(true);
  });

  it("deve aceitar no efeitoAdicionalSchema o efeito de cada adicional da migration", () => {
    for (const codigo of ADICIONAIS) {
      const [efeito] = jsonsDaLinha(codigo);
      expect(efeitoAdicionalSchema.safeParse(efeito).success, `efeito de ${codigo}`).toBe(true);
    }
    expect(jsonsDaLinha("PACOTE_PROFISSIONAIS")[0]).toEqual({
      tipo: "PACOTE_COTA",
      cota: CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS,
      incremento: 5,
    });
  });

  it("deve recusar no efeitoAdicionalSchema chave de cota desconhecida", () => {
    expect(efeitoAdicionalSchema.safeParse({ tipo: "PACOTE_COTA", cota: "max_pacientes", incremento: 5 }).success).toBe(false);
    expect(efeitoAdicionalSchema.safeParse({ tipo: "COTA_ILIMITADA", cota: "max_pacientes" }).success).toBe(false);
    expect(efeitoAdicionalSchema.safeParse({ tipo: "LIBERA_RECURSO", recurso: "chatbot" }).success).toBe(false);
  });

  it("deve aceitar null como cota ilimitada", () => {
    const cotas = { ...COTAS_GRATUITAS, max_questionarios: null };
    expect(cotasJsonSchema.parse(cotas).max_questionarios).toBeNull();
  });

  it("deve recusar cota negativa, fracionária, ausente ou desconhecida", () => {
    expect(cotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_secretarias: -1 }).success).toBe(false);
    expect(cotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_secretarias: 1.5 }).success).toBe(false);
    const { max_secretarias: _omitida, ...semSecretarias } = COTAS_GRATUITAS;
    expect(cotasJsonSchema.safeParse(semSecretarias).success).toBe(false);
    expect(cotasJsonSchema.safeParse({ ...COTAS_GRATUITAS, max_pacientes: 10 }).success).toBe(false);
  });
});
