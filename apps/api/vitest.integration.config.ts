import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Suíte de integração (SAASN-226): roda contra um Postgres real, com as migrations
 * aplicadas, e prova com transações de verdade o que a suíte unitária só prova pela ordem
 * das chamadas no mock (trava da clínica, cotas). Separada do `npm test`:
 * `npm run test:integration` (raiz ou `--workspace=@nutricao/api`).
 *
 * Sem o `setup.ts` da unitária, que troca o Prisma pelo mock. O `globalSetup` recusa
 * bancos cujo nome não termine em `_test`, para nunca gravar no banco de desenvolvimento.
 */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    environment: "node",
    include: ["src/**/*.int.spec.ts"],
    globalSetup: ["./src/test/integracao/global-setup.ts"],
    // Um arquivo por vez: as provas de concorrência medem espera de trava e não devem
    // disputar conexões com outro arquivo rodando ao mesmo tempo.
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
