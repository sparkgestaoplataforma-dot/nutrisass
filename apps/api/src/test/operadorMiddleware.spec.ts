import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request } from "express";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import type { AppError } from "@/shared/middlewares/errorHandler";
import { getOperador, operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { emitirSessao } from "@/modules/auth/application/sessao";

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redisGet: vi.fn(async (key: string) => store.get(key) ?? null),
  redisSet: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  redisDel: vi.fn(),
}));

const operador = { id: "op-1", nome: "Ana Operadora", email: "ana@nutrisaas.test", ativo: true, versaoSessao: 3 };

async function autenticar(token?: string) {
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {} } as Request;
  const next = vi.fn();
  const error = await operadorMiddleware(req, {} as never, next).then(
    () => undefined,
    (err: AppError) => err,
  );
  return { req, next, error };
}

describe("operadorMiddleware (SAASN-239)", () => {
  beforeEach(() => {
    store.clear();
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(operador as never);
  });

  it("deve preencher req.operador só com id, nome e e-mail, sem ler o hash", async () => {
    const { req, next, error } = await autenticar(emitirTokenOperador(operador));

    expect(error).toBeUndefined();
    expect(next).toHaveBeenCalledOnce();
    expect(req.operador).toEqual({ id: "op-1", nome: "Ana Operadora", email: "ana@nutrisaas.test" });
    expect(req.user).toBeUndefined();
    expect(prismaMock.operadorPlataforma.findUnique).toHaveBeenCalledWith({
      where: { id: "op-1" },
      select: { id: true, nome: true, email: true, ativo: true, versaoSessao: true },
    });
  });

  it("deve responder 401 sem token", async () => {
    const { error, next } = await autenticar();
    expect(error).toMatchObject({ statusCode: 401, message: "Token não fornecido" });
    expect(next).not.toHaveBeenCalled();
  });

  it("deve responder 401 a token de clínica, mesmo se os dois segredos forem iguais, sem ir ao banco", async () => {
    const { accessToken } = await emitirSessao("user-1", "clinica-a");
    const { iat: _iat, exp: _exp, ...claims } = jwt.decode(accessToken) as jwt.JwtPayload;
    const mesmoSegredo = jwt.sign(claims, env.JWT_BACKOFFICE_SECRET, { expiresIn: "15m" });
    const comAud = jwt.sign(claims, env.JWT_BACKOFFICE_SECRET, { expiresIn: "15m", audience: "backoffice" });

    for (const token of [accessToken, mesmoSegredo, comAud]) {
      const { error, next, req } = await autenticar(token);
      expect(error?.statusCode).toBe(401);
      expect(next).not.toHaveBeenCalled();
      expect(req.operador).toBeUndefined();
    }
    expect(prismaMock.operadorPlataforma.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ["sem aud", { typ: "operador" }, {}],
    ["expirado", { typ: "operador" }, { audience: "backoffice", expiresIn: -1 }],
    ["com typ diferente", { typ: "access" }, { audience: "backoffice" }],
  ])("deve responder 401 a token %s", async (_caso, claims, opcoes) => {
    const token = jwt.sign({ operadorId: "op-1", versao: 3, ...claims }, env.JWT_BACKOFFICE_SECRET, opcoes as jwt.SignOptions);
    const { error, next } = await autenticar(token);
    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
  });

  it("deve responder 401 quando o operador foi desativado depois do login", async () => {
    const token = emitirTokenOperador(operador);
    expect((await autenticar(token)).next).toHaveBeenCalledOnce();

    prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ ...operador, ativo: false } as never);

    const { error, next, req } = await autenticar(token);
    expect(error?.statusCode).toBe(401);
    expect(next).not.toHaveBeenCalled();
    expect(req.operador).toBeUndefined();
  });

  it("deve responder 401 ao token anterior à troca de senha ou à desativação, mesmo com o operador reativado", async () => {
    const antigo = emitirTokenOperador(operador);
    const atual = { ...operador, versaoSessao: 4 };
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(atual as never);

    const { error, next, req } = await autenticar(antigo);
    expect(error).toMatchObject({ statusCode: 401, message: "Token inválido ou expirado" });
    expect(next).not.toHaveBeenCalled();
    expect(req.operador).toBeUndefined();

    expect((await autenticar(emitirTokenOperador(atual))).next).toHaveBeenCalledOnce();
  });

  it("deve responder 401 quando o operador do token não existe", async () => {
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(null);
    expect((await autenticar(emitirTokenOperador(operador))).error?.statusCode).toBe(401);
  });

  it("getOperador deve responder 401 fora do operadorMiddleware", () => {
    expect(() => getOperador({} as Request)).toThrow(expect.objectContaining({ statusCode: 401 }));
  });
});
