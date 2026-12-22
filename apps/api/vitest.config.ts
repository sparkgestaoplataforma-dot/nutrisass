import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    // A suíte de integração (*.int.spec.ts, SAASN-226) precisa de Postgres: roda só em
    // `npm run test:integration`, com o vitest.integration.config.ts.
    exclude: ["node_modules", "dist", "**/*.int.spec.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
    },
  },
});
