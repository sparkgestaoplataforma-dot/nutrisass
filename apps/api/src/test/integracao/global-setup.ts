import "dotenv/config";

/**
 * Trava de segurança da suíte de integração (SAASN-226): ela grava clínicas e usuários de
 * verdade. Só roda num banco cujo nome termine em `_test` (o da CI é `nutrisass_test`).
 * O `dotenv` não sobrescreve variável já definida: sem `DATABASE_URL` no shell, o valor
 * viria do `apps/api/.env` (banco de desenvolvimento) e é recusado aqui.
 */
export default function setup(): void {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("Suíte de integração: defina DATABASE_URL apontando para um banco *_test.");
  }

  let banco: string;
  try {
    banco = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  } catch {
    throw new Error("Suíte de integração: DATABASE_URL inválida.");
  }

  if (!banco.endsWith("_test")) {
    throw new Error(
      `Suíte de integração recusada: o banco "${banco}" não termina em "_test". ` +
        "Ela grava dados reais; use um Postgres descartável (veja a regra 03, seção de integração).",
    );
  }
}
