import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import { obterAssinatura, trocarAssinatura } from "@/modules/backoffice/infra/assinaturas-backoffice.service";

/** Rotas de `/api/backoffice/clinicas/:clinicaId/assinatura` por HTTP (SAASN-247). */
vi.mock("@/modules/backoffice/infra/assinaturas-backoffice.service", () => ({
  obterAssinatura: vi.fn(),
  trocarAssinatura: vi.fn(),
}));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };
const PEDIDO = {
  atualizadoEm: "2026-12-01T12:00:00.000Z",
  planoCodigo: "PRO",
  diaVencimento: 10,
  adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 2, precoUnitarioContratadoCentavos: 1990 }],
  motivo: "CONTRATACAO",
};

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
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
  vi.mocked(obterAssinatura).mockReset();
  vi.mocked(trocarAssinatura).mockReset();
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue(OPERADOR as never);
});

async function chamar(method: "GET" | "PUT", clinicaId: string, corpo?: unknown) {
  const token = emitirTokenOperador({ id: OPERADOR.id, versaoSessao: 0 });
  const resposta = await fetch(`${baseUrl}/${clinicaId}/assinatura`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: resposta.status, body: (await resposta.json()) as any };
}

it("GET deve devolver a assinatura da clínica da URL", async () => {
  vi.mocked(obterAssinatura).mockResolvedValue({ status: "GRATUITO" } as never);

  expect(await chamar("GET", CLINICA)).toEqual({ status: 200, body: { success: true, data: { status: "GRATUITO" } } });
  expect(obterAssinatura).toHaveBeenCalledWith(CLINICA);
});

it("deve responder 422 para id que não é UUID", async () => {
  expect((await chamar("GET", "abc")).status).toBe(422);
  expect((await chamar("PUT", "abc", PEDIDO)).status).toBe(422);
  expect(obterAssinatura).not.toHaveBeenCalled();
  expect(trocarAssinatura).not.toHaveBeenCalled();
});

describe("PUT /api/backoffice/clinicas/:clinicaId/assinatura", () => {
  it("deve passar o pedido e o operador da sessão ao service", async () => {
    vi.mocked(trocarAssinatura).mockResolvedValue({ adicionaisRemovidos: [] } as never);

    expect((await chamar("PUT", CLINICA, PEDIDO)).status).toBe(200);
    expect(trocarAssinatura).toHaveBeenCalledWith(CLINICA, PEDIDO, { operadorId: "op-1", ip: "127.0.0.1" });
  });

  it("deve aceitar emoji na observação", async () => {
    vi.mocked(trocarAssinatura).mockResolvedValue({} as never);
    expect((await chamar("PUT", CLINICA, { ...PEDIDO, observacao: "fechado 👍" })).status).toBe(200);
  });

  const adicional = (extra: object) => ({ adicionais: [{ ...PEDIDO.adicionais[0], ...extra }] });
  it.each([
    ["sem atualizadoEm", { atualizadoEm: undefined }],
    ["atualizadoEm que não é data", { atualizadoEm: "ontem" }],
    ["sem motivo", { motivo: undefined }],
    ["motivo desconhecido", { motivo: "OUTRO" }],
    ["sem a lista de adicionais", { adicionais: undefined }],
    ["dia 29", { diaVencimento: 29 }],
    ["dia 0", { diaVencimento: 0 }],
    ["preço negativo", { precoContratadoCentavos: -1 }],
    ["preço que não cabe no banco", { precoContratadoCentavos: 3_000_000_000 }],
    ["adicional repetido", { adicionais: [PEDIDO.adicionais[0], PEDIDO.adicionais[0]] }],
    ["quantidade 0", adicional({ quantidade: 0 })],
    ["adicional de graça", adicional({ precoUnitarioContratadoCentavos: 0 })],
    // O Postgres recusa o byte nulo: sem a validação, a resposta seria 500.
    ["byte nulo no plano", { planoCodigo: "PRO\0" }],
    ["byte nulo na observação", { observacao: "a\0b" }],
    ["surrogate solto na observação", { observacao: "a\ud800b" }],
    ["campo desconhecido", { status: "ATIVA" }],
  ])("deve responder 422 para %s", async (_caso, extra) => {
    expect((await chamar("PUT", CLINICA, { ...PEDIDO, ...extra })).status).toBe(422);
    expect(trocarAssinatura).not.toHaveBeenCalled();
  });
});
