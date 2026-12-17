import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import "express-async-errors";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "http";
import type { AddressInfo } from "net";
import type { LimitesClinica, MeusLimites } from "@nutricao/shared";
import { env } from "@/config/env";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { obterEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import { assinaturasRoutes } from "@/modules/assinaturas/infra/assinaturas.routes";

/**
 * `GET /api/assinaturas/meus-limites` por HTTP (SAASN-209): exige sessão com clínica,
 * vale para todos os perfis e responde só com os dados da clínica da sessão.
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
vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({ obterEntitlements: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const OUTRA_CLINICA = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const LIMITES_GRATUITO: LimitesClinica = {
  status: "GRATUITO",
  planoCodigo: "GRATUITO",
  cotas: {
    max_profissionais_clinicos: 1,
    max_secretarias: 1,
    max_templates_plano: 2,
    max_questionarios: 2,
    max_alimentos_custom: 10,
  },
  recursos: { relatorios_completos: false },
  toleranciaAte: null,
};

type Perfil = "PROPRIETARIO" | "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/assinaturas", assinaturasRoutes);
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
  vi.clearAllMocks();
  sessoes.clear();
  vi.mocked(obterEntitlements).mockResolvedValue(LIMITES_GRATUITO);
  prismaMock.plano.findUnique.mockResolvedValue({
    id: "plano-gratuito",
    codigo: "GRATUITO",
    nome: "Gratuito",
    precoCentavos: 0,
  } as never);
  prismaMock.clinicaUsuario.count.mockResolvedValue(1);
  prismaMock.planoAlimentar.count.mockResolvedValue(2);
  prismaMock.questionario.count.mockResolvedValue(1);
  prismaMock.alimento.count.mockResolvedValue(3);
});

function tokenDaClinica(perfil: Perfil) {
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

async function get(path: string, token?: string) {
  const response = await fetch(`${baseUrl}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  const texto = await response.text();
  return { status: response.status, texto, body: JSON.parse(texto) as { success?: boolean; data?: MeusLimites } };
}

describe("GET /api/assinaturas/meus-limites (SAASN-209)", () => {
  it("deve exigir autenticação (401)", async () => {
    const res = await get("/api/assinaturas/meus-limites");

    expect(res.status).toBe(401);
    expect(obterEntitlements).not.toHaveBeenCalled();
  });

  it.each<Perfil>(["PROPRIETARIO", "ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve retornar limites e uso da clínica da sessão para %s (200)",
    async (perfil) => {
      const res = await get("/api/assinaturas/meus-limites", tokenDaClinica(perfil));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          status: "GRATUITO",
          plano: { codigo: "GRATUITO", nome: "Gratuito" },
          toleranciaAte: null,
          quotas: {
            max_profissionais_clinicos: { limite: 1, uso: 1 },
            max_secretarias: { limite: 1, uso: 1 },
            max_templates_plano: { limite: 2, uso: 2 },
            max_questionarios: { limite: 2, uso: 1 },
            max_alimentos_custom: { limite: 10, uso: 3 },
          },
          features: { relatorios_completos: false },
        },
      });
    },
  );

  it("não deve vazar dados de outra clínica (clinicaId da query é ignorado)", async () => {
    const res = await get(`/api/assinaturas/meus-limites?clinicaId=${OUTRA_CLINICA}`, tokenDaClinica("SECRETARIA"));

    expect(res.status).toBe(200);
    expect(obterEntitlements).toHaveBeenCalledTimes(1);
    expect(obterEntitlements).toHaveBeenCalledWith(CLINICA);
    const contagens = [
      ...prismaMock.planoAlimentar.count.mock.calls,
      ...prismaMock.questionario.count.mock.calls,
      ...prismaMock.alimento.count.mock.calls,
      ...prismaMock.clinicaUsuario.count.mock.calls,
    ];
    expect(contagens).toHaveLength(5);
    for (const [args] of contagens) {
      expect(args?.where?.clinicaId).toBe(CLINICA);
    }
    expect(res.texto).not.toContain(OUTRA_CLINICA);
  });

  it("não deve mostrar a fatura vencida à SECRETARIA, só ao PROPRIETARIO", async () => {
    vi.mocked(obterEntitlements).mockResolvedValue({
      ...LIMITES_GRATUITO,
      status: "EM_TOLERANCIA",
      planoCodigo: "PLUS",
      toleranciaAte: "2026-12-20T00:00:00.000Z",
    });

    const secretaria = await get("/api/assinaturas/meus-limites", tokenDaClinica("SECRETARIA"));
    expect(secretaria.status).toBe(200);
    expect(secretaria.body.data).toMatchObject({ status: "ATIVA", toleranciaAte: null });
    expect(secretaria.texto).not.toMatch(/EM_TOLERANCIA|2026-12-20/);

    const proprietario = await get("/api/assinaturas/meus-limites", tokenDaClinica("PROPRIETARIO"));
    expect(proprietario.status).toBe(200);
    expect(proprietario.body.data).toMatchObject({ status: "EM_TOLERANCIA", toleranciaAte: "2026-12-20T00:00:00.000Z" });
  });

  it("não deve conter campos de preço ou gateway na resposta", async () => {
    const res = await get("/api/assinaturas/meus-limites", tokenDaClinica("SECRETARIA"));

    expect(res.status).toBe(200);
    expect(res.texto).not.toMatch(/preco|price|gateway|centavos|plano-gratuito/i);
  });
});
