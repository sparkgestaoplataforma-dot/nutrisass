import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * SAASN-208 (revisão do PR #49): `assertQuota` só vale dentro de `prisma.$transaction`.
 * O tipo `Prisma.TransactionClient` aceita o `PrismaClient` global; chamado com ele, o
 * `SELECT ... FOR UPDATE` da trava roda em autocommit, a trava é solta na hora e duas
 * criações simultâneas passam juntas. Este teste barra a chamada com o client global.
 */
const RAIZ = join(__dirname, "..");
const CHAMADA_FORA_DA_TRANSACAO = /assertQuota\(\s*prisma\b/;

function arquivosDeCodigo(pasta: string): string[] {
  return readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    if (statSync(caminho).isDirectory()) return nome === "__mocks__" ? [] : arquivosDeCodigo(caminho);
    return nome.endsWith(".ts") && !nome.endsWith(".spec.ts") ? [caminho] : [];
  });
}

describe("assertQuota dentro da transação (SAASN-208)", () => {
  it("o detector deve reconhecer a chamada com o client global", () => {
    expect(CHAMADA_FORA_DA_TRANSACAO.test("await assertQuota(prisma, clinicaId, chave);")).toBe(true);
    expect(CHAMADA_FORA_DA_TRANSACAO.test("await assertQuota(\n  prisma,\n  clinicaId,\n  chave,\n);")).toBe(true);
    expect(CHAMADA_FORA_DA_TRANSACAO.test("await assertQuota(tx, clinicaId, chave);")).toBe(false);
  });

  it("nenhum arquivo da API deve chamar assertQuota com o prisma global", () => {
    const arquivos = arquivosDeCodigo(RAIZ);
    expect(arquivos.length).toBeGreaterThan(0);

    const infratores = arquivos
      .filter((arquivo) => CHAMADA_FORA_DA_TRANSACAO.test(readFileSync(arquivo, "utf8")))
      .map((arquivo) => relative(RAIZ, arquivo));

    expect(infratores, "use o `tx` de prisma.$transaction como primeiro argumento").toEqual([]);
  });
});
