import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { enviarEmail } from "@/shared/providers/email";
import { usuariosRoutes } from "@/modules/usuarios/infra/usuarios.routes";

/** Rotas públicas de recuperação de senha (HTTP), com Redis em memória e e-mail mockado. */
const { memoria } = vi.hoisted(() => ({ memoria: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redis: null,
  redisGet: vi.fn(async (k: string) => memoria.get(k) ?? null),
  redisSet: vi.fn(),
  redisDel: vi.fn(async (k: string) => {
    memoria.delete(k);
  }),
  redisGetDel: vi.fn(async (k: string) => {
    const v = memoria.get(k) ?? null;
    memoria.delete(k);
    return v;
  }),
  redisSetComValidade: vi.fn(async (k: string, v: string, _s: number, nx = false) => {
    if (nx && memoria.has(k)) return false;
    memoria.set(k, v);
    return true;
  }),
}));
vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn().mockResolvedValue(true) }));

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/usuarios", usuariosRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  memoria.clear();
});

async function post(path: string, body: unknown) {
  const res = await fetch(`${baseUrl}/api/usuarios${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

describe("POST /usuarios/esqueci-senha", () => {
  it("responde igual para e-mail cadastrado e não cadastrado (não revela quais e-mails existem)", async () => {
    prismaMock.usuario.findUnique.mockResolvedValueOnce({ id: "u1", nome: "Ana", email: "ana@nutri.com" } as never);
    const existente = await post("/esqueci-senha", { email: "ana@nutri.com" });

    prismaMock.usuario.findUnique.mockResolvedValueOnce(null);
    const inexistente = await post("/esqueci-senha", { email: "ninguem@nutri.com" });

    expect(existente.status).toBe(200);
    expect(inexistente).toEqual(existente);
    expect(JSON.stringify(existente.body)).not.toContain("found");
    expect(enviarEmail).toHaveBeenCalledOnce();
  });

  it("e-mail inválido: 422 sem consultar o banco", async () => {
    const res = await post("/esqueci-senha", { email: "nao-e-email" });
    expect(res.status).toBe(422);
    expect(prismaMock.usuario.findUnique).not.toHaveBeenCalled();
  });
});

describe("POST /usuarios/redefinir-senha", () => {
  it("não altera mais a senha só com o e-mail: exige o token do link (422 sem gravar)", async () => {
    const res = await post("/redefinir-senha", { email: "ana@nutri.com", novaSenha: "senha-do-atacante" });

    expect(res.status).toBe(422);
    expect(prismaMock.usuario.update).not.toHaveBeenCalled();
  });

  it("token desconhecido: 400 genérico sem alterar nenhuma senha", async () => {
    const res = await post("/redefinir-senha", { token: "A".repeat(43), novaSenha: "nova-senha" });

    expect(res.status).toBe(400);
    expect(prismaMock.usuario.update).not.toHaveBeenCalled();
  });

  it("senha curta: 422", async () => {
    const res = await post("/redefinir-senha", { token: "A".repeat(43), novaSenha: "123" });
    expect(res.status).toBe(422);
  });
});
