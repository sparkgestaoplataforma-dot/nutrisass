import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import "express-async-errors";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { env } from "@/config/env";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { consentimentosRoutes } from "@/modules/consentimentos/infra/consentimentos.routes";
import { pacientesRoutes } from "@/modules/pacientes/infra/pacientes.routes";

/**
 * Rotas do fluxo de consentimento (HTTP): públicas e restritas ao mínimo no
 * `/consentimentos`; solicitação pela clínica autenticada em `/pacientes`.
 */
const { sessoes } = vi.hoisted(() => ({ sessoes: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redis: null,
  redisGet: vi.fn(async (key: string) => sessoes.get(key) ?? null),
  redisSet: vi.fn(),
  redisDel: vi.fn(),
  redisLPush: vi.fn(),
  redisLRange: vi.fn().mockResolvedValue([]),
  redisSAdd: vi.fn(),
  redisSMembers: vi.fn().mockResolvedValue([]),
  redisSIsMember: vi.fn().mockResolvedValue(0),
}));
vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn().mockResolvedValue(true) }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const PACIENTE_ID = "44444444-4444-4444-8444-444444444444";
const TOKEN_FORMATO_VALIDO = "A".repeat(43);

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/consentimentos", consentimentosRoutes);
  app.use("/api/pacientes", pacientesRoutes);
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
  sessoes.clear();
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock)) as never);
});

function tokenDaClinica(perfil: "ADMIN" | "SECRETARIA" | "NUTRICIONISTA") {
  prismaMock.clinicaUsuario.findUnique.mockResolvedValue({
    perfil,
    status: "ATIVO",
    usuario: { email: "u@nutri.com" },
    clinica: { tipo: "CLINICA", ativa: true },
  } as never);
  const sid = randomUUID();
  const ctx = randomUUID();
  sessoes.set(`refresh:${USER_ID}:${sid}`, jwt.sign({ typ: "refresh", userId: USER_ID, clinicaId: CLINICA, sid, ctx }, env.JWT_SECRET));
  return jwt.sign({ typ: "access", userId: USER_ID, clinicaId: CLINICA, sid, ctx }, env.JWT_SECRET);
}

interface Resposta {
  status: number;
  body: { success?: boolean; message?: string; data?: unknown } | null;
}

async function call(method: string, path: string, body?: unknown, token?: string): Promise<Resposta> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

describe("rotas públicas /consentimentos", () => {
  it("validar: link desconhecido responde 404 genérico, sem exigir login", async () => {
    prismaMock.assinaturaTermo.findUnique.mockResolvedValue(null);

    const res = await call("POST", "/api/consentimentos/validar", { token: TOKEN_FORMATO_VALIDO });

    expect(res.status).toBe(404);
    expect(res.body?.message).toBe("Este link é inválido, expirou ou já foi utilizado.");
    // A consulta é feita pelo HASH do token, nunca pelo token.
    const where = prismaMock.assinaturaTermo.findUnique.mock.calls[0][0].where as { tokenHash?: string };
    expect(where.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(where.tokenHash).not.toBe(TOKEN_FORMATO_VALIDO);
  });

  it("token fora do formato: 422 sem consultar o banco", async () => {
    const res = await call("POST", "/api/consentimentos/validar", { token: "../../etc" });
    expect(res.status).toBe(422);
    expect(prismaMock.assinaturaTermo.findUnique).not.toHaveBeenCalled();
  });

  it("o token não trafega na URL: não há rota GET com token", async () => {
    const res = await call("GET", `/api/consentimentos/${TOKEN_FORMATO_VALIDO}`);
    expect(res.status).toBe(404);
    expect(prismaMock.assinaturaTermo.findUnique).not.toHaveBeenCalled();
  });

  it("identidade: CPF ou data inválidos são recusados antes de consultar (422)", async () => {
    const res = await call("POST", "/api/consentimentos/identidade", {
      token: TOKEN_FORMATO_VALIDO,
      cpf: "123",
      dataNascimento: "20/05/1990",
    });
    expect(res.status).toBe(422);
    expect(prismaMock.assinaturaTermo.findUnique).not.toHaveBeenCalled();
  });

  it("aceitar sem comprovante da verificação de identidade: 422 sem registrar nada", async () => {
    const res = await call("POST", "/api/consentimentos/aceitar", { token: TOKEN_FORMATO_VALIDO });
    expect(res.status).toBe(422);
    expect(prismaMock.assinaturaTermo.updateMany).not.toHaveBeenCalled();
  });
});

describe("solicitação pela clínica (/pacientes/:id/compartilhamento)", () => {
  it("exige autenticação", async () => {
    const res = await call("POST", `/api/pacientes/${PACIENTE_ID}/compartilhamento/solicitar`);
    expect(res.status).toBe(401);
    expect(prismaMock.assinaturaTermo.create).not.toHaveBeenCalled();
  });

  it("solicita para paciente vinculado e não devolve o token à clínica", async () => {
    prismaMock.clinicaPaciente.findUnique.mockResolvedValue({ status: "ATIVO" } as never);
    prismaMock.assinaturaTermo.findFirst.mockResolvedValue(null);
    prismaMock.termo.findFirst.mockResolvedValue({ id: "termo-v1", versao: 1, conteudo: "Texto" } as never);
    prismaMock.assinaturaTermo.create.mockResolvedValue({ id: "a1" } as never);
    prismaMock.paciente.findUnique.mockResolvedValue({ email: "p@x.com" } as never);
    prismaMock.clinica.findUnique.mockResolvedValue({ nome: "Clínica" } as never);

    const res = await call("POST", `/api/pacientes/${PACIENTE_ID}/compartilhamento/solicitar`, undefined, tokenDaClinica("SECRETARIA"));

    expect(res.status).toBe(201);
    expect(res.body?.data).toEqual({ situacao: "SOLICITADO", emailEnviado: true });
    expect(prismaMock.assinaturaTermo.create.mock.calls[0][0].data).toMatchObject({
      pacienteId: PACIENTE_ID,
      clinicaSolicitanteId: CLINICA,
      solicitadoPorUsuarioId: USER_ID,
    });
  });

  it("não existe rota para a clínica revogar o consentimento em nome do paciente", async () => {
    const token = tokenDaClinica("ADMIN");
    for (const path of [
      `/api/pacientes/${PACIENTE_ID}/compartilhamento/revogar`,
      `/api/pacientes/${PACIENTE_ID}/compartilhamento`,
    ]) {
      const res = await call(path.endsWith("revogar") ? "POST" : "DELETE", path, undefined, token);
      expect(res.status).toBe(404);
    }
    expect(prismaMock.assinaturaTermo.updateMany).not.toHaveBeenCalled();
  });
});

describe("limite de tentativas por IP", () => {
  it("bloqueia excesso de requisições ao fluxo público (429)", async () => {
    prismaMock.assinaturaTermo.findUnique.mockResolvedValue(null);
    const respostas: number[] = [];
    for (let i = 0; i < 35; i++) {
      respostas.push((await call("POST", "/api/consentimentos/validar", { token: TOKEN_FORMATO_VALIDO })).status);
    }
    expect(respostas).toContain(429);
  });
});
