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
import { refreshUseCase } from "@/modules/auth/application/refresh.usecase";
import { logoutUseCase } from "@/modules/auth/application/logout.usecase";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import {
  sairDaClinicaUseCase,
  selecionarClinicaUseCase,
} from "@/modules/auth/application/clinica-sessao.usecase";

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

  it("403 VINCULO_INATIVO quando o vínculo foi inativado, mesmo com token ainda válido (a sessão não cai)", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    vinculos[CLINICA_A].status = "INATIVO";

    const { error, next } = await autenticar(accessToken);

    expect(error?.statusCode).toBe(403);
    expect(error?.codigo).toBe(CODIGOS_ERRO.VINCULO_INATIVO);
    expect(next).not.toHaveBeenCalled();
    // A autenticação continua válida para as rotas da própria sessão (seleção de clínica).
    const sessao = await executarMiddleware(authSessaoMiddleware, accessToken);
    expect(sessao.next).toHaveBeenCalledOnce();
  });

  it("403 VINCULO_INATIVO quando a clínica foi desativada, mesmo com vínculo ATIVO e token válido", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    vinculos[CLINICA_A].clinicaAtiva = false;

    const { error, next } = await autenticar(accessToken);

    expect(error?.statusCode).toBe(403);
    expect(error?.codigo).toBe(CODIGOS_ERRO.VINCULO_INATIVO);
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

  it("403 VINCULO_INATIVO quando o usuário não tem vínculo com a clínica do token", async () => {
    const { accessToken } = await emitirSessao(USER, "clinica-sem-vinculo");
    const { error } = await autenticar(accessToken);
    expect(error?.statusCode).toBe(403);
    expect(error?.codigo).toBe(CODIGOS_ERRO.VINCULO_INATIVO);
  });

  it("access token válido com sessão (sid) registrada no Redis é aceito", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    const { req, next } = await autenticar(accessToken);
    expect(next).toHaveBeenCalledOnce();
    expect(req.user?.clinicaId).toBe(CLINICA_A);
  });

  it("401 para access token cuja sessão não existe (ou expirou) no Redis", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    store.clear();
    const { error, next } = await autenticar(accessToken);
    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("401 para access token na blacklist (bl:), mesmo com a sessão ativa", async () => {
    const { accessToken } = await emitirSessao(USER, CLINICA_A);
    store.set(`bl:${accessToken}`, "1");
    expect((await autenticar(accessToken)).error?.statusCode).toBe(401);
  });

  it("após refresh, o access token anterior deixa de autenticar e o novo continua válido", async () => {
    const inicial = await emitirSessao(USER, CLINICA_A);
    const renovado = await refreshUseCase(inicial.refreshToken);

    expect((await autenticar(inicial.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(renovado.accessToken)).next).toHaveBeenCalledOnce();
  });

  it("401 após o logout para qualquer token da sessão (o apresentado vai para a blacklist)", async () => {
    const inicial = await emitirSessao(USER, CLINICA_A);
    const renovado = await refreshUseCase(inicial.refreshToken);
    const { sid } = jwt.decode(renovado.accessToken) as { sid: string };

    await logoutUseCase(USER, sid, renovado.accessToken);

    expect((await autenticar(inicial.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(renovado.accessToken)).error?.statusCode).toBe(401);
    expect(store.get(`bl:${renovado.accessToken}`)).toBe("1");
  });

  it("logout de uma sessão não derruba outra sessão do mesmo usuário", async () => {
    const celular = await emitirSessao(USER, CLINICA_A);
    const notebook = await emitirSessao(USER, CLINICA_B);
    const { sid } = jwt.decode(celular.accessToken) as { sid: string };

    await logoutUseCase(USER, sid, celular.accessToken);

    expect((await autenticar(celular.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(notebook.accessToken)).next).toHaveBeenCalledOnce();
  });

  it("401 para tokens da clínica anterior após trocar de clínica (inclusive os anteriores ao refresh)", async () => {
    const inicial = await emitirSessao(USER, CLINICA_A);
    const renovado = await refreshUseCase(inicial.refreshToken);
    const { sid } = jwt.decode(renovado.accessToken) as { sid: string };

    const emB = await selecionarClinicaUseCase({ userId: USER, sid }, CLINICA_B);

    expect((await autenticar(inicial.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(renovado.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(emB.accessToken)).req.user?.clinicaId).toBe(CLINICA_B);

    // Sair e voltar para a clínica A não ressuscita os tokens antigos de A.
    const semClinica = await sairDaClinicaUseCase({ userId: USER, sid });
    const deNovoEmA = await selecionarClinicaUseCase({ userId: USER, sid }, CLINICA_A);
    expect((await autenticar(emB.accessToken)).error?.statusCode).toBe(401);
    expect((await executarMiddleware(authSessaoMiddleware, semClinica.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(inicial.accessToken)).error?.statusCode).toBe(401);
    expect((await autenticar(deNovoEmA.accessToken)).next).toHaveBeenCalledOnce();
  });

  it("401 para refresh token usado como access token", async () => {
    const { refreshToken } = await emitirSessao(USER, CLINICA_A);
    expect((await autenticar(refreshToken)).error?.statusCode).toBe(401);
  });

  it("401 para token do operador da plataforma, mesmo se os dois segredos forem iguais (SAASN-239)", async () => {
    const doOperador = emitirTokenOperador({ id: "op-1", versaoSessao: 0 });
    const { iat: _iat, exp: _exp, ...claims } = jwt.decode(doOperador) as jwt.JwtPayload;
    const mesmoSegredo = jwt.sign(claims, env.JWT_SECRET, { expiresIn: "8h" });

    for (const token of [doOperador, mesmoSegredo]) {
      for (const middleware of [authMiddleware, authSessaoMiddleware]) {
        const { error, next } = await executarMiddleware(middleware, token);
        expect(error?.statusCode).toBe(401);
        expect(next).not.toHaveBeenCalled();
      }
    }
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

  it("401 sem token, com token de sessão encerrada ou com refresh token", async () => {
    const { accessToken, refreshToken } = await emitirSessao(USER, null);
    const { sid } = jwt.decode(accessToken) as { sid: string };

    expect((await autenticarSessao(refreshToken)).error?.statusCode).toBe(401);
    expect((await autenticarSessao()).error?.statusCode).toBe(401);

    await logoutUseCase(USER, sid, accessToken);
    expect((await autenticarSessao(accessToken)).error?.statusCode).toBe(401);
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

  it("deixa o PROPRIETARIO passar mesmo sem estar na lista de perfis da rota (modo CLINICA)", () => {
    const proprietario = {
      userId: USER,
      clinicaId: CLINICA_A,
      sid: "sid",
      email: "dono@x.com",
      perfil: "PROPRIETARIO",
      tipoClinica: "CLINICA",
    } as RequestUser;
    const next = vi.fn();

    roleGuard("SECRETARIA")({ user: proprietario } as Request, {} as never, next);

    expect(next).toHaveBeenCalledOnce();
  });
});
