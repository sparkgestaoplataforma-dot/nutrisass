import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { loginUseCase } from "./login.usecase";
import { refreshUseCase } from "./refresh.usecase";
import { logoutUseCase } from "./logout.usecase";
import { verificarAccessToken, verificarRefreshToken } from "./sessao";

// Redis em memória: exercita as regras reais de sessão (registro, rotação, revogação).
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
const CLINICA_A = "11111111-1111-4111-8111-111111111111";
const CLINICA_B = "22222222-2222-4222-8222-222222222222";
const SENHA = "segredo123";

type PerfilT = "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";
type Vinculos = Record<string, { perfil: PerfilT; status: "ATIVO" | "INATIVO"; nome: string }>;

/** Configura o banco simulado: identidade global + vínculos por clínica. */
function arrange(vinculos: Vinculos) {
  prismaMock.usuario.findUnique.mockResolvedValue({
    id: USER,
    senha: bcrypt.hashSync(SENHA, 4),
  } as never);

  prismaMock.clinicaUsuario.findMany.mockImplementation((async () =>
    Object.entries(vinculos)
      .filter(([, v]) => v.status === "ATIVO")
      .map(([clinicaId, v]) => ({
        perfil: v.perfil,
        clinica: { id: clinicaId, nome: v.nome, tipo: "CLINICA" },
      }))) as never);

  prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
    where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } };
  }) => {
    const { clinicaId, usuarioId } = args.where.clinicaId_usuarioId;
    const v = usuarioId === USER ? vinculos[clinicaId] : undefined;
    return v
      ? { perfil: v.perfil, status: v.status, usuario: { email: "u@nutri.com" }, clinica: { tipo: "CLINICA" } }
      : null;
  }) as never);
}

beforeEach(() => {
  store.clear();
});

describe("loginUseCase (fluxo atual, sem seleção de clínica)", () => {
  it("recusa credenciais inválidas sem revelar se o e-mail existe", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    await expect(loginUseCase({ email: "u@nutri.com", senha: "errada" })).rejects.toMatchObject({
      statusCode: 401,
      message: "Credenciais inválidas",
    });

    prismaMock.usuario.findUnique.mockResolvedValue(null);
    await expect(loginUseCase({ email: "x@nutri.com", senha: SENHA })).rejects.toMatchObject({
      statusCode: 401,
      message: "Credenciais inválidas",
    });
  });

  it("recusa usuário sem nenhum vínculo ATIVO (403)", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "INATIVO", nome: "A" } });
    await expect(loginUseCase({ email: "u@nutri.com", senha: SENHA })).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(store.size).toBe(0);
  });

  it("devolve os tokens (mesmo contrato de antes) na clínica do vínculo ATIVO, sem perfil no token", async () => {
    arrange({
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" },
      [CLINICA_B]: { perfil: "SECRETARIA", status: "INATIVO", nome: "B" },
    });

    const tokens = await loginUseCase({ email: "u@nutri.com", senha: SENHA });

    expect(Object.keys(tokens).sort()).toEqual(["accessToken", "refreshToken"]);
    expect(verificarAccessToken(tokens.accessToken)).toMatchObject({ userId: USER, clinicaId: CLINICA_A });
    const decoded = jwt.decode(tokens.accessToken) as Record<string, unknown>;
    expect(decoded).not.toHaveProperty("perfil");
    expect(decoded).not.toHaveProperty("tipoClinica");
  });

  it("com mais de um vínculo ATIVO não escolhe clínica arbitrariamente (409, sem sessão)", async () => {
    arrange({
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" },
      [CLINICA_B]: { perfil: "SECRETARIA", status: "ATIVO", nome: "B" },
    });

    await expect(loginUseCase({ email: "u@nutri.com", senha: SENHA })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(store.size).toBe(0);
  });
});

describe("refreshUseCase", () => {
  it("renova a sessão (mesma clínica e sessão) e invalida o refresh token anterior", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const inicial = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));

    const renovado = await refreshUseCase(inicial.refreshToken);

    expect(verificarRefreshToken(renovado.refreshToken)).toEqual(
      verificarRefreshToken(inicial.refreshToken),
    );
    expect(renovado.refreshToken).not.toBe(inicial.refreshToken);
    await expect(refreshUseCase(inicial.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("recusa refresh token após logout", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));
    const { userId, sid } = verificarAccessToken(tokens.accessToken);

    await logoutUseCase(userId, sid, tokens.accessToken);

    await expect(refreshUseCase(tokens.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("recusa e encerra a sessão quando o vínculo foi inativado", async () => {
    const vinculos: Vinculos = { [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } };
    arrange(vinculos);
    const tokens = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));

    vinculos[CLINICA_A].status = "INATIVO";

    await expect(refreshUseCase(tokens.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    expect(store.size).toBe(0);
  });

  it("recusa access token usado como refresh token", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));
    await expect(refreshUseCase(tokens.accessToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("recusa tokens no formato antigo (sem tipo e sem sessão)", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const antigo = jwt.sign(
      { userId: USER, clinicaId: CLINICA_A, email: "u@nutri.com", perfil: "ADMIN", tipoClinica: "CLINICA" },
      env.JWT_SECRET,
    );
    await expect(refreshUseCase(antigo)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("mantém sessões independentes em dispositivos diferentes", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const celular = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));
    const notebook = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));
    const sessaoCelular = verificarAccessToken(celular.accessToken);

    await logoutUseCase(sessaoCelular.userId, sessaoCelular.sid, celular.accessToken);

    await expect(refreshUseCase(celular.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(refreshUseCase(notebook.refreshToken)).resolves.toHaveProperty("accessToken");
  });
});

describe("logoutUseCase", () => {
  it("revoga o access token pelo tempo restante de validade", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = (await loginUseCase({ email: "u@nutri.com", senha: SENHA }));
    const { userId, sid } = verificarAccessToken(tokens.accessToken);

    await logoutUseCase(userId, sid, tokens.accessToken);

    expect(store.get(`bl:${tokens.accessToken}`)).toBe("1");
    expect(store.has(`refresh:${userId}:${sid}`)).toBe(false);
  });
});
