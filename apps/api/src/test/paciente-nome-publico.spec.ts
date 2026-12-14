import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";

/**
 * SAASN-190 (SEC-08): o nome do paciente na tela pública de responder questionário
 * (`GET /api/pacientes/:id/questionarios/:questionarioId/nome`, SAASN-195) não exige
 * login. Sem rate limit, servia para varrer ids.
 */
vi.mock("@/shared/providers/redis", () => ({
  redis: null,
  redisGet: vi.fn().mockResolvedValue(null),
  redisSet: vi.fn(),
  redisDel: vi.fn(),
}));

const { pacientesRoutes } = await import("@/modules/pacientes/infra/pacientes.routes");

const PACIENTE_ID = "44444444-4444-4444-8444-444444444444";
const QUESTIONARIO_ID = "55555555-5555-4555-8555-555555555555";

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

describe("GET /api/pacientes/:id/questionarios/:questionarioId/nome (público)", () => {
  it("aplica o rate limit público: 30 req/min por IP, a 31ª recebe 429", async () => {
    prismaMock.questionario.findUnique.mockResolvedValue({ clinicaId: "clinica-1" } as never);
    prismaMock.clinicaPaciente.findFirst.mockResolvedValue({ nome: "Maria" } as never);

    const status: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await fetch(`${baseUrl}/api/pacientes/${PACIENTE_ID}/questionarios/${QUESTIONARIO_ID}/nome`);
      status.push(res.status);
    }

    expect(status.slice(0, 30).every((s) => s === 200)).toBe(true);
    expect(status[30]).toBe(429);
    expect(prismaMock.clinicaPaciente.findFirst).toHaveBeenCalledTimes(30);
  });
});
