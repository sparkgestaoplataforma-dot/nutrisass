import { describe, it, expect, vi, beforeAll, beforeEach, afterAll, afterEach } from "vitest";
import express, { type Request, type Response } from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { inspect } from "util";
import { errorHandler } from "@/shared/middlewares/errorHandler";

function erroPrisma(code: string, meta?: Record<string, unknown>) {
  return Object.assign(new Error(`Prisma ${code}`), {
    name: "PrismaClientKnownRequestError",
    code,
    clientVersion: "test",
    meta,
  });
}

function executar(err: Error) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  errorHandler(err, {} as Request, res as unknown as Response, vi.fn());
  return { status: res.status.mock.calls[0]?.[0], body: res.json.mock.calls[0]?.[0] };
}

describe("errorHandler — erros conhecidos do Prisma", () => {
  it("P2002 (unicidade) responde 409 sem expor detalhes do banco", () => {
    const { status, body } = executar(erroPrisma("P2002", { target: ["email"] }));
    expect(status).toBe(409);
    expect(body).toEqual({ success: false, message: "Registro já cadastrado" });
  });

  it("P2003 (chave estrangeira) responde 400", () => {
    const { status, body } = executar(erroPrisma("P2003", { field_name: "convenioId" }));
    expect(status).toBe(400);
    expect(body).toEqual({ success: false, message: "Referência inválida a um registro relacionado" });
  });

  it("P2025 (registro não encontrado) responde 404", () => {
    const { status, body } = executar(erroPrisma("P2025"));
    expect(status).toBe(404);
    expect(body).toEqual({ success: false, message: "Registro não encontrado" });
  });

  it("P2028 (transação passou do prazo, ex.: fila na trava da clínica) responde 503 'tente novamente' (SAASN-225)", () => {
    const { status, body } = executar(erroPrisma("P2028"));
    expect(status).toBe(503);
    expect(body).toEqual({
      success: false,
      message: "A operação demorou mais que o esperado. Tente novamente em instantes.",
    });
  });

  it("P2028 vai para o log: também cobre tx usado depois do commit, que é bug e não fila (SAASN-225)", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const erro = erroPrisma("P2028");

    const { status } = executar(erro);

    expect(status).toBe(503);
    expect(log).toHaveBeenCalledWith(expect.any(String), erro);
    log.mockRestore();
  });

  it("erros do Prisma mapeados para 4xx não vão para o log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    executar(erroPrisma("P2002", { target: ["email"] }));

    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("outros códigos do Prisma continuam como 500", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { status } = executar(erroPrisma("P1001"));
    expect(status).toBe(500);
  });

  it("erro comum com propriedade code (não Prisma) continua como 500", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("x"), { code: "P2002" });
    expect(executar(err).status).toBe(500);
  });
});

/**
 * SAASN-260: o erro do `express.json()` traz o corpo recebido em `err.body` (e um trecho dele na
 * mensagem). Passa pelo parser de verdade, para o teste acompanhar o formato real do erro.
 */
describe("errorHandler — erros de leitura do corpo (SAASN-260)", () => {
  const SENHA = "SenhaSecreta123";
  let server: Server;
  let url: string;
  let chamouRota: boolean;
  const consoles = ["error", "warn", "info", "log", "debug"] as const;
  let espioes: ReturnType<typeof vi.spyOn>[];

  beforeAll(async () => {
    const app = express();
    app.use(express.json({ limit: "1kb" }));
    app.post("/login", (_req, res) => {
      chamouRota = true;
      res.json({ success: true });
    });
    app.post("/falha", (_req, _res, next) => next(new Error("falha inesperada")));
    app.use(errorHandler);
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    chamouRota = false;
    // Os testes acima deixam o console.error espionado, com as chamadas deles.
    vi.restoreAllMocks();
    espioes = consoles.map((nome) => vi.spyOn(console, nome).mockImplementation(() => {}));
  });

  afterEach(() => {
    espioes.forEach((espiao) => espiao.mockRestore());
  });

  /** Tudo o que foi para o console, com os objetos abertos como o Node os imprime. */
  function textoDoLog() {
    return espioes
      .flatMap((espiao) => espiao.mock.calls)
      .flat()
      .map((arg) => (typeof arg === "string" ? arg : inspect(arg, { depth: null })))
      .join("\n");
  }

  async function enviar(caminho: string, corpo: string) {
    const res = await fetch(`${url}${caminho}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: corpo,
    });
    return { status: res.status, texto: await res.text() };
  }

  it.each([
    ["vírgula sobrando", `{"email":"ana@x.com","senha":"${SENHA}",}`],
    ["corpo cortado", `{"email":"ana@x.com","senha":"${SENHA}`],
    ["texto solto no lugar do objeto", `"${SENHA}"`],
    ["senha sem aspas", `{"senha":${SENHA}}`],
  ])("JSON malformado (%s) responde 400, sem o corpo na resposta nem no log", async (_caso, corpo) => {
    const { status, texto } = await enviar("/login", corpo);

    expect(status).toBe(400);
    expect(JSON.parse(texto)).toEqual({ success: false, message: "JSON inválido" });
    expect(textoDoLog()).toBe("");
    expect(chamouRota).toBe(false);
  });

  it("corpo acima do limite responde 413, sem o corpo na resposta nem no log", async () => {
    const { status, texto } = await enviar("/login", JSON.stringify({ senha: SENHA, foto: "x".repeat(2048) }));

    expect(status).toBe(413);
    expect(JSON.parse(texto)).toEqual({ success: false, message: "Requisição grande demais" });
    expect(textoDoLog()).toBe("");
    expect(chamouRota).toBe(false);
  });

  it("erro inesperado continua como 500 e vai para o log", async () => {
    const { status, texto } = await enviar("/falha", JSON.stringify({ senha: SENHA }));

    expect(status).toBe(500);
    expect(JSON.parse(texto)).toEqual({ success: false, message: "Erro interno do servidor" });
    expect(textoDoLog()).toContain("falha inesperada");
    expect(textoDoLog()).not.toContain(SENHA);
  });
});
