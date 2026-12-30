import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { AppError, errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import { detalharClinica, listarClinicas } from "@/modules/backoffice/infra/clinicas-backoffice.service";

/** Rotas de `/api/backoffice/clinicas` por HTTP (SAASN-245): validação e status das respostas. */
vi.mock("@/modules/backoffice/infra/clinicas-backoffice.service", () => ({
  listarClinicas: vi.fn(),
  detalharClinica: vi.fn(),
}));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use("/api/backoffice", backofficeRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/backoffice/clinicas`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(listarClinicas).mockReset();
  vi.mocked(detalharClinica).mockReset();
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue(OPERADOR as never);
});

async function get(caminho: string) {
  const token = emitirTokenOperador({ id: OPERADOR.id, versaoSessao: 0 });
  const resposta = await fetch(`${baseUrl}${caminho}`, { headers: { Authorization: `Bearer ${token}` } });
  return { status: resposta.status, body: (await resposta.json()) as any };
}

describe("GET /api/backoffice/clinicas", () => {
  const pagina = { data: [], total: 0, page: 1, limit: 20, totalPages: 0 };

  it("deve aplicar os padrões da paginação e ignorar a busca vazia", async () => {
    vi.mocked(listarClinicas).mockResolvedValue(pagina);

    const resposta = await get("?busca=%20");

    expect(resposta).toEqual({ status: 200, body: { success: true, data: pagina } });
    expect(vi.mocked(listarClinicas).mock.calls[0]![0]).toEqual({ page: 1, limit: 20 });
  });

  it("deve converter os filtros da query", async () => {
    vi.mocked(listarClinicas).mockResolvedValue(pagina);

    await get("?busca=vida&planoCodigo=PLUS&status=ATIVA&ativa=false&page=2&limit=100");

    expect(listarClinicas).toHaveBeenCalledWith({
      busca: "vida",
      planoCodigo: "PLUS",
      status: "ATIVA",
      ativa: false,
      page: 2,
      limit: 100,
    });
  });

  it.each([
    "limit=101",
    "limit=0",
    "page=0",
    "page=1.5",
    "page=99999999999999",
    "status=PAGA",
    "ativa=sim",
    "planoCodigo=",
    "busca=a&busca=b",
    // O Postgres recusa o byte nulo: sem a validação, a resposta seria 500.
    "busca=vida%00",
    "planoCodigo=PLUS%00",
    "ativo=false",
  ])("deve responder 422 para a query inválida %s", async (query) => {
    const resposta = await get(`?${query}`);

    expect(resposta.status).toBe(422);
    expect(listarClinicas).not.toHaveBeenCalled();
  });
});

describe("GET /api/backoffice/clinicas/:clinicaId", () => {
  it("deve devolver o detalhe da clínica da URL", async () => {
    vi.mocked(detalharClinica).mockResolvedValue({ id: CLINICA } as never);

    const resposta = await get(`/${CLINICA}`);

    expect(resposta).toEqual({ status: 200, body: { success: true, data: { id: CLINICA } } });
    expect(detalharClinica).toHaveBeenCalledWith(CLINICA);
  });

  it("deve responder 422 para id que não é UUID", async () => {
    expect((await get("/abc")).status).toBe(422);
    expect(detalharClinica).not.toHaveBeenCalled();
  });

  it("deve responder 404 para clínica inexistente", async () => {
    vi.mocked(detalharClinica).mockRejectedValue(new AppError("Clínica não encontrada", 404));
    expect((await get(`/${CLINICA}`)).status).toBe(404);
  });
});
