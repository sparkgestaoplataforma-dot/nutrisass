import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import "express-async-errors";
import express from "express";
import bcrypt from "bcryptjs";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { AppError, errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { authRoutes } from "@/modules/auth/infra/auth.routes";
import { clinicaRoutes } from "@/modules/clinica/infra/clinica.routes";
import { usuariosRoutes } from "@/modules/usuarios/infra/usuarios.routes";
import { CODIGOS_ERRO } from "@nutricao/shared";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { emitirSessao } from "@/modules/auth/application/sessao";

/**
 * Fluxos HTTP das telas (onboarding, login, seleção de clínica, gestão de usuários)
 * sobre a estrutura de identidades globais + vínculos `ClinicaUsuario`:
 * - o login (e-mail + senha) abre uma sessão SEM clínica ativa;
 * - a clínica é escolhida em `POST /auth/selecionar-clinica` (vínculo validado no
 *   servidor) e abandonada em `POST /auth/sair-clinica`, sem encerrar a autenticação;
 * - fluxos fora do escopo (convites, nova clínica) continuam inexistentes.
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

// A cota de assentos (SAASN-220) é testada em assert-quota.spec.ts e usuarios.service.spec.ts;
// aqui a clínica tem saldo, salvo nos testes que simulam o limite.
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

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
  // Toda clínica nova nasce com a assinatura GRATUITO (SAASN-206).
  prismaMock.plano.findUnique.mockResolvedValue({ id: "plano-gratuito" } as never);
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
  codigo?: string;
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
  const onboardingPayload = {
    tipo: "CLINICA",
    clinica: { nome: "Clínica X" },
    admin: { nome: "Admin", email: "admin@x.com", cpf: "529.982.247-25", senha: "123456" },
  };

  it("POST /clinica/onboarding com CPF cria clínica, conta (CPF só dígitos) e vínculo PROPRIETARIO", async () => {
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    prismaMock.usuario.create.mockResolvedValue({ id: ADMIN_ID } as never);
    prismaMock.clinica.create.mockResolvedValue({ id: CLINICA, nome: "Clínica X", tipo: "CLINICA" } as never);

    const res = await call<{ clinica: unknown; tokens: Record<string, string> }>("POST", "/api/clinica/onboarding", undefined, onboardingPayload);

    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(["clinica", "tokens"]);
    expect(Object.keys(res.body.data.tokens).sort()).toEqual(["accessToken", "refreshToken"]);
    expect(prismaMock.usuario.create.mock.calls[0][0].data).toMatchObject({ cpf: "52998224725" });
    expect(prismaMock.clinica.create.mock.calls[0][0].data).toMatchObject({
      vinculosUsuarios: { create: { usuarioId: ADMIN_ID, perfil: "PROPRIETARIO", status: "ATIVO" } },
    });
  });

  it.each([
    ["sem CPF", { nome: "Admin", email: "admin@x.com", senha: "123456" }],
    ["com CPF inválido", { nome: "Admin", email: "admin@x.com", cpf: "123.456.789-01", senha: "123456" }],
  ])("POST /clinica/onboarding %s responde 422 sem criar nada", async (_caso, admin) => {
    const res = await call("POST", "/api/clinica/onboarding", undefined, { ...onboardingPayload, admin });

    expect(res.status).toBe(422);
    expect(prismaMock.usuario.create).not.toHaveBeenCalled();
    expect(prismaMock.clinica.create).not.toHaveBeenCalled();
  });

  it("POST /clinica/onboarding com CPF de outro usuário responde 409 'CPF já cadastrado'", async () => {
    prismaMock.usuario.findUnique.mockImplementation(((args: { where: { email?: string } }) =>
      Promise.resolve(args.where.email ? null : { id: OUTRO_ID })) as never);

    const res = await call("POST", "/api/clinica/onboarding", undefined, onboardingPayload);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe("CPF já cadastrado");
    expect(prismaMock.usuario.create).not.toHaveBeenCalled();
  });

  it("POST /auth/login (e-mail + senha) devolve apenas os tokens, de uma sessão ainda sem clínica", async () => {
    prismaMock.usuario.findUnique.mockResolvedValue({ id: ADMIN_ID, senha: bcrypt.hashSync("123456", 4) } as never);
    vinculos.set(ADMIN_ID, "ADMIN");

    const login = await call<{ accessToken: string; refreshToken: string }>("POST", "/api/auth/login", undefined, { email: "admin@x.com", senha: "123456" });
    expect(login.status).toBe(200);
    expect(Object.keys(login.body.data).sort()).toEqual(["accessToken", "refreshToken"]);

    // Mesmo com uma única clínica, nada é acessível antes da seleção.
    const me = await call("GET", "/api/auth/me", login.body.data.accessToken);
    expect(me.status).toBe(403);
    expect(me.body.codigo).toBe(CODIGOS_ERRO.CLINICA_NAO_SELECIONADA);
  });

  it.each([
    ["POST", "/api/auth/trocar-clinica"],
    ["DELETE", `/api/auth/convites/${CLINICA}`],
    ["POST", "/api/clinica/nova"],
  ])("fluxos fora do escopo não são expostos: %s %s não existe", async (method, path) => {
    const token = await sessaoDe(ADMIN_ID, "ADMIN");
    const res = await call(method, path, token, method === "GET" ? undefined : {});
    expect(res.status).toBe(404);
  });
});

describe("seleção de clínica após o login", () => {
  const OUTRA_CLINICA = "55555555-5555-4555-8555-555555555555";

  async function login() {
    prismaMock.usuario.findUnique.mockResolvedValue({
      id: ADMIN_ID,
      nome: "Admin",
      email: "admin@x.com",
      senha: bcrypt.hashSync("123456", 4),
    } as never);
    vinculos.set(ADMIN_ID, "ADMIN");
    const res = await call<{ accessToken: string; refreshToken: string }>("POST", "/api/auth/login", undefined, {
      email: "admin@x.com",
      senha: "123456",
    });
    return res.body.data;
  }

  async function selecionar(accessToken: string, clinicaId: string) {
    return call<{ accessToken: string; refreshToken: string }>("POST", "/api/auth/selecionar-clinica", accessToken, { clinicaId });
  }

  it("rotas de dados da clínica respondem 403 CLINICA_NAO_SELECIONADA antes da seleção, sem tocar o banco", async () => {
    const { accessToken } = await login();
    prismaMock.clinicaUsuario.findMany.mockClear();

    const res = await call("GET", "/api/usuarios", accessToken);

    expect(res.status).toBe(403);
    expect(res.body.codigo).toBe(CODIGOS_ERRO.CLINICA_NAO_SELECIONADA);
    expect(prismaMock.clinicaUsuario.findMany).not.toHaveBeenCalled();
  });

  it("GET /auth/clinicas lista as clínicas com vínculo válido, mesmo quando há apenas uma", async () => {
    const { accessToken } = await login();
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([
      { perfil: "ADMIN", clinica: { id: CLINICA, nome: "Clínica X", tipo: "CLINICA", logomarca: null } },
    ] as never);

    const res = await call("GET", "/api/auth/clinicas", accessToken);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      usuario: { nome: "Admin", email: "admin@x.com" },
      clinicas: [{ clinicaId: CLINICA, nome: "Clínica X", logomarca: null, perfil: "ADMIN", tipoClinica: "CLINICA" }],
    });
    expect(prismaMock.clinicaUsuario.findMany.mock.calls[0][0]?.where).toEqual({
      usuarioId: ADMIN_ID,
      status: "ATIVO",
      clinica: { ativa: true },
    });
  });

  it("POST /auth/selecionar-clinica define o contexto ativo; /auth/me reflete o vínculo e o token anterior deixa de valer", async () => {
    const { accessToken } = await login();

    const selecao = await selecionar(accessToken, CLINICA);

    expect(selecao.status).toBe(200);
    expect(Object.keys(selecao.body.data).sort()).toEqual(["accessToken", "refreshToken"]);
    const me = await call("GET", "/api/auth/me", selecao.body.data.accessToken);
    expect(me.status).toBe(200);
    expect(me.body.data).toEqual({
      userId: ADMIN_ID,
      clinicaId: CLINICA,
      email: "u@nutri.com",
      perfil: "ADMIN",
      tipoClinica: "CLINICA",
    });
    expect((await call("GET", "/api/auth/clinicas", accessToken)).status).toBe(401);
  });

  it("clínica sem vínculo (identificador manipulado) responde 403 e a sessão continua sem clínica", async () => {
    const { accessToken } = await login();

    const selecao = await selecionar(accessToken, OUTRA_CLINICA);

    expect(selecao.status).toBe(403);
    const me = await call("GET", "/api/auth/me", accessToken);
    expect(me.status).toBe(403);
    expect(me.body.codigo).toBe(CODIGOS_ERRO.CLINICA_NAO_SELECIONADA);
  });

  it("clinicaId fora do formato responde 422", async () => {
    const { accessToken } = await login();
    expect((await selecionar(accessToken, "nao-e-uuid")).status).toBe(422);
  });

  it("sem autenticação, listar/selecionar/sair respondem 401", async () => {
    expect((await call("GET", "/api/auth/clinicas")).status).toBe(401);
    expect((await call("POST", "/api/auth/selecionar-clinica", undefined, { clinicaId: CLINICA })).status).toBe(401);
    expect((await call("POST", "/api/auth/sair-clinica", undefined, {})).status).toBe(401);
  });

  it("POST /auth/sair-clinica volta à seleção preservando a autenticação e revoga o contexto anterior", async () => {
    const { accessToken } = await login();
    const naClinica = (await selecionar(accessToken, CLINICA)).body.data;

    const saida = await call<{ accessToken: string; refreshToken: string }>("POST", "/api/auth/sair-clinica", naClinica.accessToken, {});

    expect(saida.status).toBe(200);
    // Token da clínica anterior não acessa mais nada.
    expect((await call("GET", "/api/usuarios", naClinica.accessToken)).status).toBe(401);
    // Nova sessão: autenticada, mas sem clínica até nova seleção.
    expect((await call("GET", "/api/auth/me", saida.body.data.accessToken)).status).toBe(403);
    prismaMock.clinicaUsuario.findMany.mockResolvedValue([]);
    expect((await call("GET", "/api/auth/clinicas", saida.body.data.accessToken)).status).toBe(200);
    // Refresh da clínica anterior foi substituído.
    expect((await call("POST", "/api/auth/refresh", undefined, { refreshToken: naClinica.refreshToken })).status).toBe(401);
    expect((await call("POST", "/api/auth/refresh", undefined, { refreshToken: saida.body.data.refreshToken })).status).toBe(200);
  });

  it("POST /auth/logout funciona também antes da seleção de clínica", async () => {
    const { accessToken, refreshToken } = await login();

    expect((await call("POST", "/api/auth/logout", accessToken, {})).status).toBe(200);
    expect((await call("POST", "/api/auth/refresh", undefined, { refreshToken })).status).toBe(401);
  });
});

describe("gestão de usuários: mesmos payloads e respostas da tela atual", () => {
  const formulario = {
    nome: "Maria",
    email: "maria@nutri.com",
    cpf: "529.982.247-25",
    senha: "segredo1",
    perfil: "NUTRICIONISTA",
    crn: "",
  };
  const vinculoMaria = (perfil: Perfil = "NUTRICIONISTA") => ({
    perfil,
    usuario: { id: OUTRO_ID, nome: "Maria", email: "maria@nutri.com", crn: null, criadoEm: new Date("2026-01-01") },
  });

  // SECRETARIA só cadastra SECRETARIA (SAASN-175).
  it.each<[Perfil, Perfil]>([
    ["ADMIN", "NUTRICIONISTA"],
    ["SECRETARIA", "SECRETARIA"],
  ])("%s cadastra usuário %s informando o CPF", async (perfil, perfilNovo) => {
    prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    prismaMock.clinicaUsuario.create.mockResolvedValue(vinculoMaria(perfilNovo) as never);

    const res = await call("POST", "/api/usuarios", await sessaoDe(ADMIN_ID, perfil), { ...formulario, perfil: perfilNovo });

    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ id: OUTRO_ID, nome: "Maria", email: "maria@nutri.com", perfil: perfilNovo });
    expect(prismaMock.clinicaUsuario.create.mock.calls[0][0].data).toMatchObject({
      status: "ATIVO",
      clinica: { connect: { id: CLINICA } },
      usuario: { create: { cpf: "52998224725" } },
    });
  });

  it.each([
    ["sem CPF", { cpf: undefined }],
    ["com CPF inválido", { cpf: "111.111.111-11" }],
  ])("POST /usuarios %s responde 422 sem gravar", async (_caso, alteracao) => {
    const res = await call("POST", "/api/usuarios", await sessaoDe(ADMIN_ID, "ADMIN"), { ...formulario, ...alteracao });

    expect(res.status).toBe(422);
    expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
  });

  it("POST /usuarios com CPF de outro usuário responde 409 'CPF já cadastrado'", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
    prismaMock.usuario.findUnique.mockImplementation(((args: { where: { email?: string } }) =>
      Promise.resolve(args.where.email ? null : { id: "terceiro" })) as never);

    const res = await call("POST", "/api/usuarios", await sessaoDe(ADMIN_ID, "ADMIN"), formulario);

    expect(res.status).toBe(409);
    expect(res.body.message).toBe("CPF já cadastrado");
    expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
  });

  it("POST /usuarios no limite do plano responde 402 QUOTA_EXCEEDED sem gravar (SAASN-220)", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    const mensagem = "O plano da clínica permite até 1 profissional(is) clínico(s). Mude de plano ou contrate um adicional para continuar.";
    vi.mocked(assertQuota).mockRejectedValueOnce(new AppError(mensagem, 402, CODIGOS_ERRO.QUOTA_EXCEEDED));

    const res = await call("POST", "/api/usuarios", await sessaoDe(ADMIN_ID, "ADMIN"), formulario);

    expect(res.status).toBe(402);
    expect(res.body).toMatchObject({ codigo: CODIGOS_ERRO.QUOTA_EXCEEDED, message: mensagem });
    expect(prismaMock.clinicaUsuario.create).not.toHaveBeenCalled();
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
      data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: expect.any(Date) },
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
