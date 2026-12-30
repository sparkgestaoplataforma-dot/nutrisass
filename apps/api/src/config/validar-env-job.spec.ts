import { describe, expect, it } from "vitest";
import { variaveisAusentesDoJob } from "./validar-env-job";

/** SAASN-256: sem configuração, o job contaria como entregue um aviso que ninguém recebeu. */

const producao = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://x",
  REDIS_URL: "redis://x",
  RESEND_API_KEY: "re_x",
  EMAIL_REMETENTE: "NutriSaaS <x@x.test>",
  APP_WEB_URL: "https://app.test",
};

describe("variaveisAusentesDoJob", () => {
  it("em produção, deve aceitar tudo definido", () => {
    expect(variaveisAusentesDoJob(producao)).toEqual([]);
  });

  it.each(Object.keys(producao))("deve acusar %s ausente ou em branco, só pelo nome", (nome) => {
    expect(variaveisAusentesDoJob({ ...producao, [nome]: undefined })).toEqual([nome]);
    expect(variaveisAusentesDoJob({ ...producao, [nome]: "  " })).toEqual([nome]);
  });

  it("em desenvolvimento, deve exigir só o banco: o e-mail vai para arquivo", () => {
    expect(variaveisAusentesDoJob({ NODE_ENV: "development", DATABASE_URL: "postgresql://x" })).toEqual([]);
    expect(variaveisAusentesDoJob({ NODE_ENV: "development" })).toEqual(["DATABASE_URL"]);
  });
});
