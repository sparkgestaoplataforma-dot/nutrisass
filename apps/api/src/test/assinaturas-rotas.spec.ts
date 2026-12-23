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
 * Rotas de `/api/assinaturas` por HTTP. `meus-limites` (SAASN-209): exige sessão com clínica,
 * vale para todos os perfis e responde só com os dados da clínica da sessão.
 * `catalogo` (SAASN-236): vitrine para todos os perfis. `minha-assinatura` (SAASN-236):
 * preços contratados, só para o PROPRIETARIO, também no modo AUTONOMO.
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

  it.each<Perfil>(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "não deve mostrar o status de cobrança a %s no modo AUTONOMO, só ao PROPRIETARIO",
    async (perfil) => {
      vi.mocked(obterEntitlements).mockResolvedValue({
        ...LIMITES_GRATUITO,
        status: "EM_TOLERANCIA",
        planoCodigo: "PLUS",
        toleranciaAte: "2026-12-20T00:00:00.000Z",
      });

      const outro = await get("/api/assinaturas/meus-limites", tokenAutonomo(perfil));
      expect(outro.status).toBe(200);
      expect(outro.body.data).toMatchObject({ status: "ATIVA", toleranciaAte: null });
      expect(outro.texto).not.toMatch(/EM_TOLERANCIA|2026-12-20/);

      const proprietario = await get("/api/assinaturas/meus-limites", tokenAutonomo("PROPRIETARIO"));
      expect(proprietario.body.data).toMatchObject({ status: "EM_TOLERANCIA", toleranciaAte: "2026-12-20T00:00:00.000Z" });
    },
  );

  it("não deve conter campos de preço ou gateway na resposta", async () => {
    const res = await get("/api/assinaturas/meus-limites", tokenDaClinica("SECRETARIA"));

    expect(res.status).toBe(200);
    expect(res.texto).not.toMatch(/preco|price|gateway|centavos|plano-gratuito/i);
  });
});

function tokenAutonomo(perfil: Perfil) {
  prismaMock.clinicaUsuario.findUnique.mockResolvedValue({
    perfil,
    status: "ATIVO",
    usuario: { email: "u@nutri.com" },
    clinica: { tipo: "AUTONOMO", ativa: true },
  } as never);
  const sid = randomUUID();
  const ctx = randomUUID();
  sessoes.set(`refresh:${USER_ID}:${sid}`, jwt.sign({ typ: "refresh", userId: USER_ID, clinicaId: CLINICA, sid, ctx }, env.JWT_SECRET));
  return jwt.sign({ typ: "access", userId: USER_ID, clinicaId: CLINICA, sid, ctx }, env.JWT_SECRET);
}

describe("GET /api/assinaturas/catalogo (SAASN-236)", () => {
  beforeEach(() => {
    prismaMock.plano.findMany.mockResolvedValue([
      {
        codigo: "PLUS",
        nome: "Plus",
        descricao: "Para clínicas",
        precoCentavos: 9900,
        ordemExibicao: 1,
        destaqueAncora: true,
        cotasJson: LIMITES_GRATUITO.cotas,
        recursosJson: { relatorios_completos: true },
      },
    ] as never);
    prismaMock.adicional.findMany.mockResolvedValue([
      {
        codigo: "PACOTE_SECRETARIAS",
        nome: "Pacote de secretárias",
        descricao: "+5 secretárias por pacote.",
        precoCentavos: 0,
        multiplicavel: true,
        efeitoJson: { tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 },
        ativo: false,
      },
    ] as never);
  });

  it("deve exigir autenticação (401)", async () => {
    const res = await get("/api/assinaturas/catalogo");

    expect(res.status).toBe(401);
    expect(prismaMock.plano.findMany).not.toHaveBeenCalled();
  });

  it.each<Perfil>(["PROPRIETARIO", "ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve devolver os planos e os adicionais da vitrine para %s (200)",
    async (perfil) => {
      const res = await get("/api/assinaturas/catalogo", tokenDaClinica(perfil));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        data: {
          planos: [
            {
              codigo: "PLUS",
              nome: "Plus",
              descricao: "Para clínicas",
              precoCentavos: 9900,
              ordemExibicao: 1,
              destaqueAncora: true,
              cotas: LIMITES_GRATUITO.cotas,
              recursos: { relatorios_completos: true },
            },
          ],
          adicionais: [
            {
              codigo: "PACOTE_SECRETARIAS",
              nome: "Pacote de secretárias",
              descricao: "+5 secretárias por pacote.",
              multiplicavel: true,
              efeito: { tipo: "PACOTE_COTA", cota: "max_secretarias", incremento: 5 },
              disponivel: false,
              precoCentavos: null,
            },
          ],
        },
      });
    },
  );
});

describe("GET /api/assinaturas/minha-assinatura (SAASN-236)", () => {
  beforeEach(() => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue({
      status: "ATIVA",
      precoContratadoCentavos: 7900,
      diaVencimento: 10,
      fimCicloAtual: new Date("2027-01-10T03:00:00.000Z"),
      toleranciaAte: null,
      plano: { codigo: "PLUS", nome: "Plus" },
      adicionais: [],
    } as never);
  });

  it("deve exigir autenticação (401)", async () => {
    const res = await get("/api/assinaturas/minha-assinatura");

    expect(res.status).toBe(401);
    expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
  });

  it("deve devolver a assinatura da clínica da sessão ao PROPRIETARIO (200), ignorando clinicaId na query", async () => {
    const res = await get(`/api/assinaturas/minha-assinatura?clinicaId=${OUTRA_CLINICA}`, tokenDaClinica("PROPRIETARIO"));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        status: "ATIVA",
        plano: { codigo: "PLUS", nome: "Plus", precoContratadoCentavos: 7900 },
        adicionais: [],
        totalMensalCentavos: 7900,
        diaVencimento: 10,
        proximoVencimento: "2027-01-10T03:00:00.000Z",
        toleranciaAte: null,
      },
    });
    expect(prismaMock.assinaturaClinica.findUnique).toHaveBeenCalledTimes(1);
    expect(prismaMock.assinaturaClinica.findUnique.mock.calls[0]![0].where).toEqual({ clinicaId: CLINICA });
  });

  it("deve devolver a assinatura ao PROPRIETARIO no modo AUTONOMO (200)", async () => {
    const res = await get("/api/assinaturas/minha-assinatura", tokenAutonomo("PROPRIETARIO"));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ totalMensalCentavos: 7900 });
  });

  it.each<Perfil>(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve recusar %s no modo AUTONOMO (403), sem ler a assinatura",
    async (perfil) => {
      const res = await get("/api/assinaturas/minha-assinatura", tokenAutonomo(perfil));

      expect(res.status).toBe(403);
      expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
      expect(res.texto).not.toMatch(/7900|PLUS/);
    },
  );

  it.each<Perfil>(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve recusar %s em clínica (403), sem ler a assinatura",
    async (perfil) => {
      const res = await get("/api/assinaturas/minha-assinatura", tokenDaClinica(perfil));

      expect(res.status).toBe(403);
      expect(prismaMock.assinaturaClinica.findUnique).not.toHaveBeenCalled();
      expect(res.texto).not.toMatch(/7900|PLUS/);
    },
  );
});
