import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request } from "express";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { CODIGOS_ERRO } from "@nutricao/shared";
import {
  authMiddleware,
  authSessaoMiddleware,
  roleGuard,
  type RequestUser,
} from "@/shared/middlewares/auth";
import { AppError } from "@/shared/middlewares/errorHandler";
import { emitirSessao } from "@/modules/auth/application/sessao";

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redisGet: vi.fn(async (key: string) => store.get(key) ?? null),
  redisSet: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  redisDel: vi.fn(async (key: string) => {
    store.delete(key);
  }),
}));

const USER = "user-1";
const CLINICA_A = "clinica-a";
const CLINICA_B = "clinica-b";

type PerfilT = "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";

/** Mesmo usuário com perfis diferentes em clínicas diferentes. */
const vinculos: Record<string, { perfil: PerfilT; status: "ATIVO" | "INATIVO"; clinicaAtiva?: boolean }> = {};

beforeEach(() => {
  store.clear();
  vinculos[CLINICA_A] = { perfil: "ADMIN", status: "ATIVO" };
  vinculos[CLINICA_B] = { perfil: "SECRETARIA", status: "ATIVO" };
  prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
    where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } };
  }) => {
    const { clinicaId, usuarioId } = args.where.clinicaId_usuarioId;
    const v = usuarioId === USER ? vinculos[clinicaId] : undefined;
    return v
      ? {
          perfil: v.perfil,
          status: v.status,
          usuario: { email: "u@nutri.com" },
          clinica: { tipo: "CLINICA", ativa: v.clinicaAtiva ?? true },
        }
      : null;
  }) as never);
});

type Middleware = typeof authMiddleware;

async function executarMiddleware(middleware: Middleware, token?: string) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as Request;
  const next = vi.fn();
  let error: unknown;
  try {
    await middleware(req, {} as never, next);
  } catch (err) {
    error = err;
  }
  return { req, next, error: error as AppError | undefined };
}

const autenticar = (token?: string) => executarMiddleware(authMiddleware, token);

describe("authMiddleware", () => {
  it("401 sem token", async () => {
    const { error, next } = await autenticar();
    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("resolve perfil e tipo da clínica a partir do vínculo da clínica da sessão", async () => {
    const emA = await emitirSessao(USER, CLINICA_A);
    const emB = await emitirSessao(USER, CLINICA_B);

    const a = await autenticar(emA.accessToken);
    const b = await autenticar(emB.accessToken);

    expect(a.req.user).toMatchObject<Partial<RequestUser>>({
      userId: USER,
      clinicaId: CLINICA_A,
      perfil: "ADMIN",
      tipoClinica: "CLINICA",
      email: "u@nutri.com",
    });
    expect(b.req.user).toMatchObject<Partial<RequestUser>>({
      userId: USER,
      clinicaId: CLINICA_B,
      perfil: "SECRETARIA",
    });
  });

  it("reflete imediatamente a alteração de perfil do vínculo, sem novo token", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    vinculos[CLINICA_A].perfil = "NUTRICIONISTA";

    const { req } = await autenticar(accessToken);

    expect(req.user?.perfil).toBe("NUTRICIONISTA");
  });

  it("401 quando o vínculo foi inativado, mesmo com token ainda válido", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    vinculos[CLINICA_A].status = "INATIVO";

    const { error, next } = await autenticar(accessToken);

    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("401 quando a clínica foi desativada, mesmo com vínculo ATIVO e token válido", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    vinculos[CLINICA_A].clinicaAtiva = false;

    const { error, next } = await autenticar(accessToken);

    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("403 CLINICA_NAO_SELECIONADA para sessão autenticada sem clínica ativa (nenhum dado é acessível)", async () => {
    const { accessToken } = await emitirSessao(USER, null);

    const { error, next, req } = await autenticar(accessToken);

    expect(error?.statusCode).toBe(403);
    expect(error?.codigo).toBe(CODIGOS_ERRO.CLINICA_NAO_SELECIONADA);
    expect(next).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();
    expect(prismaMock.clinicaUsuario.findUnique).not.toHaveBeenCalled();
  });

  it("401 quando o usuário não tem vínculo com a clínica do token", async () => {
    const { accessToken } = await emitirSessao(USER, "clinica-sem-vinculo");
    const { error } = await autenticar(accessToken);
    expect(error?.statusCode).toBe(401);
  });

  it("401 para token revogado (logout/troca de clínica)", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    store.set(`bl:${accessToken}`, "1");
    const { error } = await autenticar(accessToken);
    expect(error?.statusCode).toBe(401);
  });

  it("401 para refresh token usado como access token", async () => {
    const { refreshToken } = await emitirSessao(USER, CLINICA_A);
    expect((await autenticar(refreshToken)).error?.statusCode).toBe(401);
  });

  it("401 para token no formato antigo com perfil embutido (perfil do cliente é ignorado)", async () => {
    const antigo = jwt.sign(
      { userId: USER, clinicaId: CLINICA_B, email: "u@nutri.com", perfil: "ADMIN", tipoClinica: "CLINICA" },
      env.JWT_SECRET,
    );
    const { error } = await autenticar(antigo);
    expect(error?.statusCode).toBe(401);
  });
});

describe("authSessaoMiddleware (rotas da própria sessão: listar/selecionar/sair da clínica, logout)", () => {
  const autenticarSessao = (token?: string) => executarMiddleware(authSessaoMiddleware, token);

  it("aceita a sessão sem clínica ativa, sem resolver contexto de clínica", async () => {
    const { accessToken } = await emitirSessao(USER, null);

    const { req, next } = await autenticarSessao(accessToken);

    expect(next).toHaveBeenCalledOnce();
    expect(req.sessao).toMatchObject({ userId: USER, clinicaId: null });
    expect(req.user).toBeUndefined();
  });

  it("aceita a sessão com clínica ativa", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    const { req, next } = await autenticarSessao(accessToken);
    expect(next).toHaveBeenCalledOnce();
    expect(req.sessao).toMatchObject({ userId: USER, clinicaId: CLINICA_A });
  });

  it("401 sem token, com token revogado ou com refresh token", async () => {
    const { accessToken, refreshToken } = await emitirSessao(USER, null);
    store.set(`bl:${accessToken}`, "1");

    expect((await autenticarSessao()).error?.statusCode).toBe(401);
    expect((await autenticarSessao(accessToken)).error?.statusCode).toBe(401);
    expect((await autenticarSessao(refreshToken)).error?.statusCode).toBe(401);
  });
});

describe("roleGuard com perfis por vínculo", () => {
  function executar(user: RequestUser) {
    const next = vi.fn();
    let error: AppError | undefined;
    try {
      roleGuard("ADMIN")({ user } as Request, {} as never, next);
    } catch (err) {
      error = err as AppError;
    }
    return { next, error };
  }

  it("o mesmo usuário é ADMIN na clínica A e SECRETARIA na clínica B", async () => {
    const emA = await autenticar((await emitirSessao(USER, CLINICA_A)).accessToken);
    const emB = await autenticar((await emitirSessao(USER, CLINICA_B)).accessToken);

    expect(executar(emA.req.user!).next).toHaveBeenCalledOnce();
    expect(executar(emB.req.user!).error?.statusCode).toBe(403);
  });
});
