import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * SAASN-238: garante que o `server.ts` chama a trava dos segredos antes de abrir a porta. Os
 * casos da trava estão no `validar-env-backoffice.spec.ts`; aqui a API sobe como processo.
 */
describe("subida da API em produção", () => {
  it("não deve subir sem o JWT_BACKOFFICE_SECRET", () => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: {
        ...process.env,
        NODE_ENV: "production",
        API_PORT: "39333",
        // Porta sem serviço: o teste não toca em banco nem em Redis de verdade.
        DATABASE_URL: "postgresql://ninguem@127.0.0.1:1/nenhum",
        REDIS_URL: "redis://127.0.0.1:1",
        JWT_SECRET: "segredo-das-clinicas",
        JWT_BACKOFFICE_SECRET: "",
      },
      encoding: "utf8",
      timeout: 20_000,
    });

    expect(stderr).toContain("JWT_BACKOFFICE_SECRET não definido");
    expect(stdout).not.toContain("API running");
    expect(status).toBe(1);
  }, 25_000);
});
