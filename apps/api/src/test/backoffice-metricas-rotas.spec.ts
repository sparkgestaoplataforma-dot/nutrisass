import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import { obterMetricas } from "@/modules/backoffice/infra/metricas-backoffice.service";

/** `GET /api/backoffice/metricas` por HTTP (SAASN-249). */
vi.mock("@/modules/backoffice/infra/metricas-backoffice.service", () => ({ obterMetricas: vi.fn() }));

const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };
let server: Server;
let url: string;

beforeAll(async () => {
  const app = express();
  app.use("/api/backoffice", backofficeRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/backoffice/metricas`;
});
afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  vi.mocked(obterMetricas).mockReset().mockResolvedValue({ mrrCentavos: 100 } as never);
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue(OPERADOR as never);
});

describe("GET /api/backoffice/metricas", () => {
  it("deve responder 200 ao operador e 401 sem token", async () => {
    const token = emitirTokenOperador({ id: OPERADOR.id, versaoSessao: 0 });

    const resposta = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ success: true, data: { mrrCentavos: 100 } });

    vi.mocked(obterMetricas).mockClear();
    expect((await fetch(url)).status).toBe(401);
    expect(obterMetricas).not.toHaveBeenCalled();
  });
});
