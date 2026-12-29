import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import * as service from "@/modules/backoffice/infra/cortesias-backoffice.service";

/** Rotas de cortesia do operador por HTTP (SAASN-248): validação, status e autor da auditoria. */
vi.mock("@/modules/backoffice/infra/cortesias-backoffice.service", () => ({
  listarCortesias: vi.fn(),
  concederCortesia: vi.fn(),
  alterarCortesia: vi.fn(),
  encerrarCortesia: vi.fn(),
}));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const CORTESIA = "22222222-2222-4222-8222-222222222222";
const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };
const AUTOR = { operadorId: "op-1", ip: "127.0.0.1" };
const motivo = "Parceria de lançamento";
const LISTA = `/${CLINICA}/cortesias`;
const ITEM = `${LISTA}/${CORTESIA}`;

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
  for (const fn of Object.values(service)) vi.mocked(fn as () => unknown).mockReset().mockResolvedValue({});
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue(OPERADOR as never);
});

async function chamar(method: string, caminho: string, corpo?: unknown) {
  const resposta = await fetch(`${baseUrl}${caminho}`, {
    method,
    headers: {
      Authorization: `Bearer ${emitirTokenOperador({ id: OPERADOR.id, versaoSessao: 0 })}`,
      "Content-Type": "application/json",
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return resposta.status;
}

/** Dia em Brasília, contado a partir de hoje. */
const dia = (deslocamento: number) =>
  new Date(Date.now() + deslocamento * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

describe("payload válido", () => {
  it("deve passar o corpo e o operador ao service", async () => {
    const nova = { cotas: { max_secretarias: null }, recursos: { relatorios_completos: true }, motivo, validoAte: dia(1) };

    expect(await chamar("GET", LISTA)).toBe(200);
    expect(await chamar("POST", LISTA, nova)).toBe(201);
    expect(service.concederCortesia).toHaveBeenCalledWith(CLINICA, nova, AUTOR);
    expect(await chamar("PATCH", ITEM, { validoAte: null })).toBe(200);
    expect(service.alterarCortesia).toHaveBeenCalledWith(CLINICA, CORTESIA, { validoAte: null }, AUTOR);
    expect(await chamar("POST", `${ITEM}/encerrar`, { motivo })).toBe(200);
    expect(service.encerrarCortesia).toHaveBeenCalledWith(CLINICA, CORTESIA, { motivo }, AUTOR);
  });

  it("deve aceitar o último dia permitido", async () => {
    expect(await chamar("POST", LISTA, { cotas: { max_secretarias: 3 }, motivo, validoAte: "2099-12-31" })).toBe(201);
  });

  it("deve aceitar o dia de hoje: a cortesia vale até o fim dele", async () => {
    expect(await chamar("POST", LISTA, { cotas: { max_secretarias: 3 }, motivo, validoAte: dia(0) })).toBe(201);
  });
});

describe("payload inválido responde 422", () => {
  it.each([
    ["sem cota nem recurso", { cotas: undefined }],
    ["com cotas e recursos vazios", { cotas: {}, recursos: {} }],
    ["com cota desconhecida", { cotas: { max_inventada: 1 } }],
    ["com recurso desconhecido", { recursos: { inventado: true } }],
    ["com cota negativa", { cotas: { max_secretarias: -1 } }],
    ["com data passada", { validoAte: dia(-1) }],
    ["com data depois de 2099", { validoAte: "2100-01-01" }],
    ["com data que não cabe em ISO 8601", { validoAte: "9999-12-31" }],
    ["com data que não existe", { validoAte: "2027-02-30" }],
    ["com data e hora", { validoAte: "2099-01-01T10:00:00.000Z" }],
    ["sem motivo", { motivo: undefined }],
    ["com byte nulo no motivo", { motivo: "Parceria\0 nova" }],
    ["com surrogate solto no motivo", { motivo: "Parceria \ud83d" }],
    ["com campo desconhecido", { clinicaId: CLINICA }],
  ])("conceder %s", async (_caso, mudanca) => {
    expect(await chamar("POST", LISTA, { cotas: { max_secretarias: 4 }, motivo, ...mudanca })).toBe(422);
    expect(service.concederCortesia).not.toHaveBeenCalled();
  });

  it("alterar vazio, com data passada ou mudando valores, e encerrar sem motivo", async () => {
    expect(await chamar("PATCH", ITEM, {})).toBe(422);
    expect(await chamar("PATCH", ITEM, { validoAte: dia(-1) })).toBe(422);
    expect(await chamar("PATCH", ITEM, { validoAte: "9999-12-31" })).toBe(422);
    expect(await chamar("PATCH", ITEM, { cotas: { max_secretarias: 9 } })).toBe(422);
    expect(await chamar("POST", `${ITEM}/encerrar`, {})).toBe(422);
    expect(service.alterarCortesia).not.toHaveBeenCalled();
  });

  it("ids que não são UUID", async () => {
    expect(await chamar("GET", "/abc/cortesias")).toBe(422);
    expect(await chamar("POST", `${LISTA}/abc/encerrar`, { motivo })).toBe(422);
  });
});
