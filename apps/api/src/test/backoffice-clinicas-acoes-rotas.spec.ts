import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { AppError, errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { getIO } from "@/shared/providers/socket";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import * as service from "@/modules/backoffice/infra/clinicas-backoffice.service";

/** Ações do operador por HTTP (SAASN-251): validação, autor da auditoria e queda dos sockets. */
vi.mock("@/modules/backoffice/infra/clinicas-backoffice.service", () => ({
  alterarSituacaoClinica: vi.fn(),
  alterarSituacaoVinculo: vi.fn(),
  transferirPropriedade: vi.fn(),
}));
vi.mock("@/shared/providers/socket", () => ({ getIO: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const USUARIO = "22222222-2222-4222-8222-222222222222";
const OPERADOR = { id: "op-1", nome: "Ana", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 0 };
const AUTOR = { operadorId: "op-1", ip: "127.0.0.1" };
const motivo = "Pedido do suporte";

const SITUACAO = `/${CLINICA}/situacao`;
const VINCULO = `/${CLINICA}/usuarios/${USUARIO}/situacao`;
const TRANSFERIR = `/${CLINICA}/transferir-propriedade`;

const disconnectSockets = vi.fn();
const sala = vi.fn(() => ({ disconnectSockets }));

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
  vi.resetAllMocks();
  sala.mockReturnValue({ disconnectSockets });
  vi.mocked(getIO).mockReturnValue({ in: sala } as never);
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue(OPERADOR as never);
});

async function enviar(method: "PATCH" | "POST", caminho: string, corpo: unknown) {
  const token = emitirTokenOperador({ id: OPERADOR.id, versaoSessao: 0 });
  const resposta = await fetch(`${baseUrl}${caminho}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return { status: resposta.status, body: (await resposta.json()) as any };
}

describe("PATCH /clinicas/:clinicaId/situacao", () => {
  it("deve suspender e só depois derrubar os sockets da clínica", async () => {
    vi.mocked(service.alterarSituacaoClinica).mockResolvedValue({ clinicaId: CLINICA, ativa: false });

    const resposta = await enviar("PATCH", SITUACAO, { ativa: false, motivo: `  ${motivo}  ` });

    expect(resposta).toEqual({ status: 200, body: { success: true, data: { clinicaId: CLINICA, ativa: false } } });
    expect(service.alterarSituacaoClinica).toHaveBeenCalledWith(CLINICA, { ativa: false, motivo }, AUTOR);
    expect(sala).toHaveBeenCalledExactlyOnceWith(`clinica:${CLINICA}`);
    expect(disconnectSockets).toHaveBeenCalledExactlyOnceWith(true);
    expect(vi.mocked(service.alterarSituacaoClinica).mock.invocationCallOrder[0]).toBeLessThan(
      disconnectSockets.mock.invocationCallOrder[0]!,
    );
  });

  it("não deve mexer nos sockets ao reativar", async () => {
    vi.mocked(service.alterarSituacaoClinica).mockResolvedValue({ clinicaId: CLINICA, ativa: true });

    expect((await enviar("PATCH", SITUACAO, { ativa: true, motivo })).status).toBe(200);
    expect(disconnectSockets).not.toHaveBeenCalled();
  });

  it("deve responder 200 e logar quando o socket falhar", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(service.alterarSituacaoClinica).mockResolvedValue({ clinicaId: CLINICA, ativa: false });
    vi.mocked(getIO).mockImplementation(() => {
      throw new Error("Socket.io not initialized");
    });

    expect((await enviar("PATCH", SITUACAO, { ativa: false, motivo })).status).toBe(200);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("não deve derrubar sockets quando a suspensão for recusada", async () => {
    vi.mocked(service.alterarSituacaoClinica).mockRejectedValue(new AppError("A clínica já está suspensa", 409));

    expect((await enviar("PATCH", SITUACAO, { ativa: false, motivo })).status).toBe(409);
    expect(disconnectSockets).not.toHaveBeenCalled();
  });
});

describe("PATCH /clinicas/:clinicaId/usuarios/:usuarioId/situacao", () => {
  it("deve inativar e derrubar só os sockets da pessoa nesta clínica", async () => {
    vi.mocked(service.alterarSituacaoVinculo).mockResolvedValue({ usuarioId: USUARIO, status: "INATIVO" } as never);

    expect((await enviar("PATCH", VINCULO, { status: "INATIVO", motivo })).status).toBe(200);
    expect(service.alterarSituacaoVinculo).toHaveBeenCalledWith(CLINICA, USUARIO, { status: "INATIVO", motivo }, AUTOR);
    expect(sala).toHaveBeenCalledExactlyOnceWith(caixaNotificacoes(USUARIO, CLINICA));
    expect(disconnectSockets).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("não deve mexer nos sockets ao reativar", async () => {
    vi.mocked(service.alterarSituacaoVinculo).mockResolvedValue({ usuarioId: USUARIO, status: "ATIVO" } as never);

    expect((await enviar("PATCH", VINCULO, { status: "ATIVO", motivo })).status).toBe(200);
    expect(disconnectSockets).not.toHaveBeenCalled();
  });
});

describe("POST /clinicas/:clinicaId/transferir-propriedade", () => {
  it("deve transferir para o destino do corpo", async () => {
    vi.mocked(service.transferirPropriedade).mockResolvedValue({ proprietarioId: USUARIO, proprietarioAnteriorId: "dono" });

    const resposta = await enviar("POST", TRANSFERIR, { destinoUsuarioId: USUARIO, motivo });

    expect(resposta).toEqual({
      status: 200,
      body: { success: true, data: { proprietarioId: USUARIO, proprietarioAnteriorId: "dono" } },
    });
    expect(service.transferirPropriedade).toHaveBeenCalledWith(CLINICA, { destinoUsuarioId: USUARIO, motivo }, AUTOR);
  });
});

describe("payload inválido", () => {
  const rotas = [
    { method: "PATCH", caminho: SITUACAO, corpo: { ativa: false } },
    { method: "PATCH", caminho: VINCULO, corpo: { status: "INATIVO" } },
    { method: "POST", caminho: TRANSFERIR, corpo: { destinoUsuarioId: USUARIO } },
  ] as const;

  const motivosInvalidos: [string, unknown][] = [
    ["ausente", undefined],
    ["curto", "abcd"],
    ["só de espaços", "        "],
    ["longo", "a".repeat(501)],
    // O Postgres recusa os dois: sem a validação, a resposta seria 500.
    ["com byte nulo", "motivo\0nulo"],
    ["com surrogate solto", "motivo \uD83D"],
  ];

  it.each(rotas.flatMap((rota) => motivosInvalidos.map(([caso, valor]) => ({ ...rota, caso, valor }))))(
    "deve responder 422 em $method $caminho com motivo $caso",
    async ({ method, caminho, corpo, valor }) => {
      expect((await enviar(method, caminho, { ...corpo, motivo: valor })).status).toBe(422);
    },
  );

  it.each([
    ["PATCH", SITUACAO, { ativa: "false", motivo }],
    ["PATCH", SITUACAO, { ativa: false, motivo, clinicaId: USUARIO }],
    ["PATCH", "/abc/situacao", { ativa: false, motivo }],
    ["PATCH", VINCULO, { status: "SUSPENSO", motivo }],
    ["PATCH", VINCULO, { status: "ATIVO", motivo, perfil: "ADMIN" }],
    ["PATCH", `/${CLINICA}/usuarios/abc/situacao`, { status: "ATIVO", motivo }],
    ["POST", TRANSFERIR, { destinoUsuarioId: "abc", motivo }],
    ["POST", TRANSFERIR, { motivo }],
  ] as const)("deve responder 422 em %s %s com %j", async (method, caminho, corpo) => {
    expect((await enviar(method, caminho, corpo)).status).toBe(422);
    for (const acao of Object.values(service)) expect(acao).not.toHaveBeenCalled();
  });

  it("deve aceitar o motivo nos limites de 5 e 500 caracteres, com emoji", async () => {
    vi.mocked(service.alterarSituacaoClinica).mockResolvedValue({ clinicaId: CLINICA, ativa: true });
    for (const valor of ["abcde", "a".repeat(500), "ajuste 😀"]) {
      expect((await enviar("PATCH", SITUACAO, { ativa: true, motivo: valor })).status).toBe(200);
    }
  });
});
