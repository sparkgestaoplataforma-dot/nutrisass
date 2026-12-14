import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";

/**
 * SAASN-186: rotas públicas de autenticação e onboarding com rate limit por IP.
 * Controllers e validação são mockados: o teste cobre só a camada de rotas.
 */
vi.mock("@/shared/middlewares/validate", () => ({
  validate: () => (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock("@/modules/auth/infra/auth.controller", () => {
  const falha = (_req: unknown, res: express.Response) => res.status(401).json({ success: false });
  const ok = (_req: unknown, res: express.Response) => res.status(200).json({ success: true });
  return { login: falha, refresh: falha, logout: ok, listarClinicas: ok, selecionarClinica: ok, sairDaClinica: ok, me: ok };
});
vi.mock("@/modules/clinica/infra/clinica.controller", () => {
  const ok = (_req: unknown, res: express.Response) => res.status(201).json({ success: true });
  return { onboarding: ok, getClinica: ok, atualizarClinica: ok, alterarTipoClinica: ok, transferirPropriedade: ok };
});

const { authRoutes } = await import("@/modules/auth/infra/auth.routes");
const { clinicaRoutes } = await import("@/modules/clinica/infra/clinica.routes");

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/clinica", clinicaRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function statusApos(path: string, tentativas: number): Promise<number[]> {
  const status: number[] = [];
  for (let i = 0; i < tentativas; i++) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    status.push(res.status);
  }
  return status;
}

describe("Rate limit das rotas públicas de autenticação (SAASN-186)", () => {
  it("POST /auth/login bloqueia com 429 após 10 tentativas falhas", async () => {
    const status = await statusApos("/api/auth/login", 11);
    expect(status.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(status[10]).toBe(429);
  });

  it("POST /auth/refresh bloqueia com 429 após 30 tentativas", async () => {
    const status = await statusApos("/api/auth/refresh", 31);
    expect(status[29]).toBe(401);
    expect(status[30]).toBe(429);
  });

  it("POST /clinica/onboarding bloqueia com 429 após 5 cadastros", async () => {
    const status = await statusApos("/api/clinica/onboarding", 6);
    expect(status.slice(0, 5).every((s) => s === 201)).toBe(true);
    expect(status[5]).toBe(429);
  });
});
