import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";

/**
 * SAASN-190 (SEC-08): `GET /api/pacientes/:id/nome` é público (tela de responder
 * questionário) e devolve o nome do paciente. Sem rate limit, servia para varrer ids.
 */
vi.mock("@/shared/providers/redis", () => ({
  redis: null,
  redisGet: vi.fn().mockResolvedValue(null),
  redisSet: vi.fn(),
  redisDel: vi.fn(),
}));

const { pacientesRoutes } = await import("@/modules/pacientes/infra/pacientes.routes");

const PACIENTE_ID = "44444444-4444-4444-8444-444444444444";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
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

describe("GET /api/pacientes/:id/nome (público)", () => {
  it("aplica o rate limit público: 30 req/min por IP, a 31ª recebe 429", async () => {
    prismaMock.paciente.findUnique.mockResolvedValue({ nome: "Maria" } as never);

    const status: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await fetch(`${baseUrl}/api/pacientes/${PACIENTE_ID}/nome`);
      status.push(res.status);
    }

    expect(status.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(status[30]).toBe(429);
    expect(prismaMock.paciente.findUnique).toHaveBeenCalledTimes(30);
  });
});
