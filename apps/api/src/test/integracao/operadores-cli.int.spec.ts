import { spawn, spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { emailUnico } from "./fixtures";

/**
 * CLI de operadores (SAASN-238) rodando de verdade, como processo à parte: o que ele mostra na
 * tela sobre o banco e sobre o cancelamento. As regras estão no `operadores.service.spec.ts`.
 */

const SENHA = "senha-de-integracao";

function rodarSemTerminal(args: string[], DATABASE_URL: string): string {
  const { stdout, stderr } = spawnSync("npx", ["tsx", "scripts/operadores.ts", ...args], {
    env: { ...process.env, DATABASE_URL },
    encoding: "utf8",
  });
  return stdout + stderr;
}

async function esperar(condicao: () => boolean | Promise<boolean>) {
  const prazo = Date.now() + 10_000;
  while (!(await condicao())) {
    if (Date.now() > prazo) throw new Error("A condição esperada não aconteceu em 10 s");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("CLI de operadores: banco de destino", () => {
  it.each([
    ["de socket", "postgresql://app:SenhaDoBanco@/banco_x?host=/socket/inexistente", "Banco: /socket/inexistente:5432/banco_x"],
    ["com o servidor em ?host=", "postgresql://app:SenhaDoBanco@localhost:1/banco_x?host=127.0.0.1", "Banco: 127.0.0.1:1/banco_x"],
    ["com a senha sem escape", "postgresql://app:SenhaDo/Banco@localhost:1/banco_x", "DATABASE_URL ausente ou inválida"],
    ["vazia", "", "DATABASE_URL ausente ou inválida"],
  ])("deve mostrar o destino real, sem a senha do banco, com a URL %s", (_caso, url, esperado) => {
    const saida = rodarSemTerminal(["desativar", "ninguem@nutrisaas.test"], url);

    expect(saida).toContain(esperado);
    expect(saida).not.toMatch(/SenhaDo/);
  });
});

// O `script` do Linux dá ao CLI um terminal de verdade, exigido para digitar a senha.
describe.skipIf(process.platform !== "linux")("CLI de operadores: Ctrl+C", () => {
  const trava = new Client({ connectionString: process.env.DATABASE_URL });
  const leitura = new Client({ connectionString: process.env.DATABASE_URL });
  beforeAll(async () => {
    await Promise.all([trava.connect(), leitura.connect()]);
  });
  afterAll(async () => {
    await Promise.all([trava.end(), leitura.end()]);
  });

  function abrirCriar() {
    const cli = spawn("script", ["-qec", "npx tsx scripts/operadores.ts criar", "/dev/null"], { env: process.env });
    let saida = "";
    cli.stdout.on("data", (pedaco) => (saida += pedaco));
    const fim = new Promise<number | null>((resolve) => cli.on("close", resolve));
    const responder = async (pergunta: string, resposta: string) => {
      await esperar(() => saida.includes(pergunta));
      cli.stdin.write(resposta);
    };
    return { cli, fim, responder, tela: () => saida };
  }
  const cadastrados = async (email: string) =>
    (await leitura.query("SELECT 1 FROM operadores_plataforma WHERE email = $1", [email])).rowCount;

  it("antes da gravação, deve dizer que nada foi gravado", async () => {
    const email = emailUnico("cancelado");
    const { fim, responder, tela } = abrirCriar();
    await responder("Nome: ", "Ana\r");
    await responder("E-mail: ", `${email}\r`);
    await responder("Senha (", `${SENHA}\r`);
    await responder("Repita", "\x03");

    await expect(fim).resolves.toBe(130);
    expect(tela()).toContain("Nada foi gravado");
    await expect(cadastrados(email)).resolves.toBe(0);
  });

  it("com a gravação em andamento, não deve dizer que nada foi gravado", async () => {
    const email = emailUnico("interrompido");
    // Segura só o INSERT (a leitura do e-mail passa), para o Ctrl+C cair no meio da gravação.
    await trava.query("BEGIN");
    await trava.query("LOCK TABLE operadores_plataforma IN SHARE ROW EXCLUSIVE MODE");
    try {
      const { cli, fim, responder, tela } = abrirCriar();
      await responder("Nome: ", "Ana\r");
      await responder("E-mail: ", `${email}\r`);
      await responder("Senha (", `${SENHA}\r`);
      await responder("Repita", `${SENHA}\r`);
      await esperar(async () => {
        const { rowCount } = await leitura.query(
          "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE 'INSERT%operadores_plataforma%'",
        );
        return rowCount === 1;
      });
      cli.stdin.write("\x03");

      await expect(fim).resolves.toBe(130);
      expect(tela()).not.toContain("Nada foi gravado");
      expect(tela()).toContain("pode ter sido concluída");
    } finally {
      await trava.query("COMMIT");
    }
    // O Postgres termina o comando mesmo sem o CLI: por isso a mensagem não pode negar a gravação.
    await esperar(async () => (await cadastrados(email)) === 1);
  });
});
