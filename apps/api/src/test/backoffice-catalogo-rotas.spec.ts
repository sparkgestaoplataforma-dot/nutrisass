import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { COTAS_GRATUITAS } from "@nutricao/shared";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import * as service from "@/modules/backoffice/infra/catalogo-backoffice.service";

/** Rotas de `/api/backoffice/catalogo` por HTTP (SAASN-246): validação, status e autor da auditoria. */
vi.mock("@/modules/backoffice/infra/catalogo-backoffice.service", () => ({
  obterCatalogoBackoffice: vi.fn(),
  criarPlano: vi.fn(),
  editarPlano: vi.fn(),
  criarAdicional: vi.fn(),
  editarAdicional: vi.fn(),
}));

const ID = "11111111-1111-4111-8111-111111111111";
const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };
const atualizadoEm = "2026-12-28T12:00:00.000Z";

const plano = {
  nome: "Premium",
  descricao: "",
  precoCentavos: 1000,
  ordemExibicao: 4,
  destaqueAncora: false,
  cotas: { ...COTAS_GRATUITAS, max_secretarias: null },
  recursos: { relatorios_completos: true },
  ativo: true,
};
const adicional = {
  nome: "Pacote",
  descricao: "+5",
  precoCentavos: 1500,
  multiplicavel: true,
  efeito: { tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 },
  ativo: true,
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
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/backoffice/catalogo`;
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
  return { status: resposta.status, body: (await resposta.json()) as any };
}

describe("payload válido", () => {
  it("deve criar com 201 e editar com 200, passando o operador à auditoria", async () => {
    const autor = { operadorId: "op-1", ip: "127.0.0.1" };

    expect((await chamar("POST", "/planos", { codigo: "PREMIUM", ...plano })).status).toBe(201);
    expect(service.criarPlano).toHaveBeenCalledWith({ codigo: "PREMIUM", ...plano }, autor);
    expect((await chamar("PUT", `/planos/${ID}`, { atualizadoEm, ...plano })).status).toBe(200);
    expect(service.editarPlano).toHaveBeenCalledWith(ID, { atualizadoEm, ...plano }, autor);
    expect((await chamar("POST", "/adicionais", { codigo: "PACOTE_5", ...adicional })).status).toBe(201);
    expect((await chamar("PUT", `/adicionais/${ID}`, { atualizadoEm, ...adicional })).status).toBe(200);
    expect(service.editarAdicional).toHaveBeenCalledWith(ID, { atualizadoEm, ...adicional }, autor);
    expect((await chamar("GET", "")).status).toBe(200);
  });

  it("deve aceitar adicional inativo sem preço", async () => {
    expect((await chamar("PUT", `/adicionais/${ID}`, { atualizadoEm, ...adicional, precoCentavos: 0, ativo: false })).status).toBe(200);
  });
});

describe("payload inválido responde 422", () => {
  it.each([
    ["código minúsculo", { codigo: "premium" }],
    ["código curto", { codigo: "AB" }],
    ["código com quebra de linha", { codigo: "PREMIUM\n" }],
    ["preço negativo", { precoCentavos: -1 }],
    ["preço fracionado", { precoCentavos: 10.5 }],
    ["preço que não cabe no banco", { precoCentavos: 3_000_000_000 }],
    ["cota desconhecida", { cotas: { ...COTAS_GRATUITAS, max_inventada: 1 } }],
    ["cota faltando", { cotas: { max_secretarias: 1 } }],
    ["recurso desconhecido", { recursos: { relatorios_completos: true, inventado: true } }],
    ["recurso faltando", { recursos: {} }],
    ["nome com byte nulo", { nome: "Pre\0mium" }],
    ["descrição com surrogate solto", { descricao: "oi \ud83d" }],
    ["campo desconhecido", { id: ID }],
  ])("plano com %s", async (_caso, mudanca) => {
    expect((await chamar("POST", "/planos", { codigo: "PREMIUM", ...plano, ...mudanca })).status).toBe(422);
    expect(service.criarPlano).not.toHaveBeenCalled();
  });

  it.each([
    ["ativo sem preço", { precoCentavos: 0 }],
    ["efeito desconhecido", { efeito: { tipo: "OUTRO" } }],
    ["cota desconhecida no efeito", { efeito: { tipo: "COTA_ILIMITADA", cota: "max_inventada" } }],
  ])("adicional %s, ao criar e ao editar", async (_caso, mudanca) => {
    expect((await chamar("POST", "/adicionais", { codigo: "PACOTE_5", ...adicional, ...mudanca })).status).toBe(422);
    expect((await chamar("PUT", `/adicionais/${ID}`, { atualizadoEm, ...adicional, ...mudanca })).status).toBe(422);
  });

  it("edição de plano que omite um recurso: não pode desligá-lo em silêncio", async () => {
    expect((await chamar("PUT", `/planos/${ID}`, { atualizadoEm, ...plano, recursos: {} })).status).toBe(422);
    expect(service.editarPlano).not.toHaveBeenCalled();
  });

  it("troca de código, edição sem atualizadoEm e id que não é UUID", async () => {
    expect((await chamar("PUT", `/planos/${ID}`, { atualizadoEm, ...plano, codigo: "OUTRO" })).status).toBe(422);
    expect((await chamar("PUT", `/adicionais/${ID}`, { atualizadoEm, ...adicional, codigo: "OUTRO" })).status).toBe(422);
    expect((await chamar("PUT", `/planos/${ID}`, plano)).status).toBe(422);
    expect((await chamar("PUT", `/adicionais/${ID}`, adicional)).status).toBe(422);
    expect((await chamar("PUT", "/planos/abc", { atualizadoEm, ...plano })).status).toBe(422);
    expect(service.editarPlano).not.toHaveBeenCalled();
  });
});
