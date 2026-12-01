import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import "express-async-errors";
import express from "express";
import bcrypt from "bcryptjs";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { authRoutes } from "@/modules/auth/infra/auth.routes";
import { clinicaRoutes } from "@/modules/clinica/infra/clinica.routes";
import { usuariosRoutes } from "@/modules/usuarios/infra/usuarios.routes";
import { emitirSessao } from "@/modules/auth/application/sessao";

/**
 * Compatibilidade: os fluxos que as telas atuais executam (onboarding, login, gestão de
 * usuários) continuam funcionando com os MESMOS payloads e respostas, agora sobre a
 * estrutura de identidades globais + vínculos `ClinicaUsuario`. Nenhum fluxo novo
 * (seleção/troca de clínica, convites, nova clínica) é exposto.
 */

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/shared/providers/redis", () => ({
  redis: null,
  redisGet: vi.fn(async (key: string) => store.get(key) ?? null),
  redisSet: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
  }),
  redisDel: vi.fn(async (key: string) => {
    store.delete(key);
  }),
}));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const ADMIN_ID = "33333333-3333-4333-8333-333333333333";
const OUTRO_ID = "44444444-4444-4444-8444-444444444444";

type Perfil = "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRoutes);
  app.use("/api/clinica", clinicaRoutes);
  app.use("/api/usuarios", usuariosRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Vínculos `ClinicaUsuario` simulados (perfil resolvido pelo authMiddleware). */
const vinculos = new Map<string, Perfil>();

beforeEach(() => {
  store.clear();
  vinculos.clear();
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
    fn(prismaMock)) as never);
  prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
    where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } };
  }) => {
    const { clinicaId, usuarioId } = args.where.clinicaId_usuarioId;
    const perfil = clinicaId === CLINICA ? vinculos.get(usuarioId) : undefined;
    return perfil
      ? { perfil, status: "ATIVO", usuario: { email: "u@nutri.com" }, clinica: { tipo: "CLINICA" } }
      : null;
  }) as never);
});

interface Resposta<T = unknown> {
  success?: boolean;
  message?: string;
  data: T;
}

async function call<T = unknown>(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json().catch(() => null)) as Resposta<T> };
}

async function sessaoDe(usuarioId: string, perfil: Perfil) {
  vinculos.set(usuarioId, perfil);
  return (await emitirSessao(usuarioId, CLINICA)).accessToken;
}

describe("onboarding e login: mesmo contrato de antes", () => {
  it("POST /clinica/onboarding com o payload atual (sem CPF) cria clínica, conta e vínculo ADMIN", async () => {
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    prismaMock.usuario.create.mockResolvedValue({ id: ADMIN_ID } as never);
    prismaMock.clinica.create.mockResolvedValue({ id: CLINICA, nome: "Clínica X", tipo: "CLINICA" } as never);

    const res = await call<{ clinica: unknown; tokens: Record<string, string> }>("POST", "/api/clinica/onboarding", undefined, {
      tipo: "CLINICA",
      clinica: { nome: "Clínica X" },
      admin: { nome: "Admin", email: "admin@x.com", senha: "123456" },
    });

    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(["clinica", "tokens"]);
    expect(Object.keys(res.body.data.tokens).sort()).toEqual(["accessToken", "refreshToken"]);
    expect(prismaMock.clinica.create.mock.calls[0][0].data).toMatchObject({
      vinculosUsuarios: { create: { usuarioId: ADMIN_ID, perfil: "ADMIN", status: "ATIVO" } },
    });
  });

  it("POST /auth/login devolve apenas os tokens e /auth/me o mesmo contexto de antes", async () => {
    prismaMock.usuario.findUnique.mockResolvedValue({ id: ADMIN_ID, senha: bcrypt.hashSync("123456", 4) } as never);
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([
      { perfil: "ADMIN", clinica: { id: CLINICA, nome: "Clínica X", tipo: "CLINICA" } },
    ] as never);
    vinculos.set(ADMIN_ID, "ADMIN");

    const login = await call<{ accessToken: string; refreshToken: string }>("POST", "/api/auth/login", undefined, { email: "admin@x.com", senha: "123456" });
    expect(login.status).toBe(200);
    expect(Object.keys(login.body.data).sort()).toEqual(["accessToken", "refreshToken"]);

    const me = await call("GET", "/api/auth/me", login.body.data.accessToken);
    expect(me.status).toBe(200);
    expect(me.body.data).toEqual({
      userId: ADMIN_ID,
      clinicaId: CLINICA,
      email: "u@nutri.com",
      perfil: "ADMIN",
      tipoClinica: "CLINICA",
    });
  });

  it.each([
    ["POST", "/api/auth/selecionar-clinica"],
    ["POST", "/api/auth/trocar-clinica"],
    ["GET", "/api/auth/clinicas"],
    ["DELETE", `/api/auth/convites/${CLINICA}`],
    ["POST", "/api/clinica/nova"],
  ])("nenhum fluxo novo é exposto: %s %s não existe", async (method, path) => {
    const token = await sessaoDe(ADMIN_ID, "ADMIN");
    const res = await call(method, path, token, method === "GET" ? undefined : {});
    expect(res.status).toBe(404);
  });
});

describe("gestão de usuários: mesmos payloads e respostas da tela atual", () => {
  const formulario = {
    nome: "Maria",
    email: "maria@nutri.com",
    senha: "segredo1",
    perfil: "NUTRICIONISTA",
    crn: "",
  };
  const vinculoMaria = (perfil: Perfil = "NUTRICIONISTA") => ({
    perfil,
    usuario: { id: OUTRO_ID, nome: "Maria", email: "maria@nutri.com", crn: null, criadoEm: new Date("2026-01-01") },
  });

  it.each<Perfil>(["ADMIN", "SECRETARIA"])("%s cadastra usuário com o formulário atual (sem CPF)", async (perfil) => {
    prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    prismaMock.clinicaUsuario.create.mockResolvedValue(vinculoMaria() as never);

    const res = await call("POST", "/api/usuarios", await sessaoDe(ADMIN_ID, perfil), formulario);

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ id: OUTRO_ID, nome: "Maria", email: "maria@nutri.com", perfil: "NUTRICIONISTA" });
    expect(prismaMock.clinicaUsuario.create.mock.calls[0][0].data).toMatchObject({
      status: "ATIVO",
      clinica: { connect: { id: CLINICA } },
    });
  });

  it("GET /usuarios lista os usuários da clínica no formato de antes", async () => {
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([vinculoMaria()] as never);

    const res = await call("GET", "/api/usuarios", await sessaoDe(ADMIN_ID, "ADMIN"));

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      { id: OUTRO_ID, nome: "Maria", email: "maria@nutri.com", perfil: "NUTRICIONISTA", crn: null, criadoEm: "2026-01-01T00:00:00.000Z" },
    ]);
    expect(prismaMock.clinicaUsuario.findMany.mock.calls[0][0]?.where).toEqual({ clinicaId: CLINICA, status: "ATIVO" });
  });

  it("PUT /usuarios/:id com o formulário de edição atual (senha vazia) atualiza nome/e-mail/perfil", async () => {
    const token = await sessaoDe(ADMIN_ID, "ADMIN");
    vinculos.set(OUTRO_ID, "NUTRICIONISTA");
    prismaMock.clinicaUsuario.count.mockResolvedValue(0);
    prismaMock.clinicaUsuario.update.mockResolvedValue(vinculoMaria("SECRETARIA") as never);

    const res = await call("PUT", `/api/usuarios/${OUTRO_ID}`, token, {
      ...formulario,
      nome: "Maria Souza",
      senha: "",
      perfil: "SECRETARIA",
    });

    expect(res.status).toBe(200);
    expect(prismaMock.usuario.update).toHaveBeenCalledWith({
      where: { id: OUTRO_ID },
      data: { nome: "Maria Souza", email: "maria@nutri.com", crn: null },
    });
    expect(prismaMock.clinicaUsuario.update.mock.calls[0][0].data).toEqual({ perfil: "SECRETARIA" });
  });

  it("DELETE /usuarios/:id responde como antes e apenas encerra o vínculo", async () => {
    const token = await sessaoDe(ADMIN_ID, "ADMIN");
    vinculos.set(OUTRO_ID, "NUTRICIONISTA");
    prismaMock.clinicaUsuario.count.mockResolvedValue(2);

    const res = await call("DELETE", `/api/usuarios/${OUTRO_ID}`, token);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: "Usuário excluído" });
    expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({
      where: { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId: OUTRO_ID } },
      data: { status: "INATIVO" },
    });
    expect(prismaMock.usuario.delete).not.toHaveBeenCalled();
  });

  it("GET /usuarios/nutricionistas/clinicaId/:outraClinica ignora o parâmetro e usa a clínica da sessão", async () => {
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([]);
    const outraClinica = "22222222-2222-4222-8222-222222222222";

    const res = await call("GET", `/api/usuarios/nutricionistas/clinicaId/${outraClinica}`, await sessaoDe(ADMIN_ID, "SECRETARIA"));

    expect(res.status).toBe(200);
    expect(prismaMock.clinicaUsuario.findMany.mock.calls[0][0]?.where).toMatchObject({ clinicaId: CLINICA });
  });
});
