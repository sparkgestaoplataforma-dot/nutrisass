import { describe, it, expect, vi, beforeEach } from "vitest";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { loginUseCase } from "./login.usecase";
import { refreshUseCase } from "./refresh.usecase";
import { logoutUseCase } from "./logout.usecase";
import {
  listarClinicasDisponiveisUseCase,
  sairDaClinicaUseCase,
  selecionarClinicaUseCase,
} from "./clinica-sessao.usecase";
import { autenticarAccessToken, verificarAccessToken, verificarRefreshToken } from "./sessao";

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
const CREDENCIAIS = { email: "u@nutri.com", senha: SENHA };

type PerfilT = "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";
type Vinculos = Record<
  string,
  { perfil: PerfilT; status: "ATIVO" | "INATIVO"; nome: string; clinicaAtiva?: boolean }
>;

/** Configura o banco simulado: identidade global + vínculos por clínica. */
function arrange(vinculos: Vinculos) {
  prismaMock.usuario.findUnique.mockResolvedValue({
    id: USER,
    nome: "Usuária",
    email: "u@nutri.com",
    senha: bcrypt.hashSync(SENHA, 4),
  } as never);

  prismaMock.clinicaUsuario.findMany.mockImplementation((async () =>
    Object.entries(vinculos)
      .filter(([, v]) => v.status === "ATIVO" && v.clinicaAtiva !== false)
      .map(([clinicaId, v]) => ({
        perfil: v.perfil,
        clinica: { id: clinicaId, nome: v.nome, tipo: "CLINICA", logomarca: null },
      }))) as never);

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
}

/** Contexto da sessão a partir do access token (como o middleware entrega ao controller). */
function contexto(accessToken: string) {
  const { userId, sid } = verificarAccessToken(accessToken);
  return { userId, sid };
}

async function sessaoNaClinica(clinicaId: string) {
  const identidade = await loginUseCase(CREDENCIAIS);
  return selecionarClinicaUseCase(contexto(identidade.accessToken), clinicaId);
}

beforeEach(() => {
  store.clear();
});

describe("loginUseCase (identidade global; a clínica é escolhida depois)", () => {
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
    expect(store.size).toBe(0);
  });

  it("abre uma sessão de identidade, SEM clínica ativa, mesmo com uma única clínica", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });

    const tokens = await loginUseCase(CREDENCIAIS);

    expect(Object.keys(tokens).sort()).toEqual(["accessToken", "refreshToken"]);
    expect(verificarAccessToken(tokens.accessToken)).toMatchObject({ userId: USER, clinicaId: null });
    const decoded = jwt.decode(tokens.accessToken) as Record<string, unknown>;
    expect(decoded).not.toHaveProperty("perfil");
    expect(decoded).not.toHaveProperty("tipoClinica");
  });

  it("com vários vínculos ATIVOS não escolhe clínica: a escolha é do usuário", async () => {
    arrange({
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" },
      [CLINICA_B]: { perfil: "SECRETARIA", status: "ATIVO", nome: "B" },
    });

    const tokens = await loginUseCase(CREDENCIAIS);

    expect(verificarAccessToken(tokens.accessToken).clinicaId).toBeNull();
  });

  it("autentica mesmo sem vínculo ATIVO (a tela de seleção informa que não há clínicas)", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "INATIVO", nome: "A" } });

    const tokens = await loginUseCase(CREDENCIAIS);

    expect(verificarAccessToken(tokens.accessToken).clinicaId).toBeNull();
    await expect(listarClinicasDisponiveisUseCase(USER)).resolves.toMatchObject({ clinicas: [] });
  });
});

describe("listarClinicasDisponiveisUseCase", () => {
  it("lista apenas vínculos ATIVOS em clínicas ativas, com o perfil de cada vínculo", async () => {
    arrange({
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "Clínica A" },
      [CLINICA_B]: { perfil: "NUTRICIONISTA", status: "ATIVO", nome: "Clínica B" },
    });

    const resultado = await listarClinicasDisponiveisUseCase(USER);

    expect(prismaMock.clinicaUsuario.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { usuarioId: USER, status: "ATIVO", clinica: { ativa: true } },
      }),
    );
    expect(resultado).toEqual({
      usuario: { nome: "Usuária", email: "u@nutri.com" },
      clinicas: [
        { clinicaId: CLINICA_A, nome: "Clínica A", logomarca: null, perfil: "ADMIN", tipoClinica: "CLINICA" },
        { clinicaId: CLINICA_B, nome: "Clínica B", logomarca: null, perfil: "NUTRICIONISTA", tipoClinica: "CLINICA" },
      ],
    });
  });

  it("401 quando a identidade não existe mais", async () => {
    arrange({});
    prismaMock.usuario.findUnique.mockResolvedValue(null);
    await expect(listarClinicasDisponiveisUseCase(USER)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe("selecionarClinicaUseCase", () => {
  it("define a clínica ativa na MESMA sessão e invalida os tokens anteriores", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const identidade = await loginUseCase(CREDENCIAIS);
    const { sid } = verificarAccessToken(identidade.accessToken);

    const tokens = await selecionarClinicaUseCase(contexto(identidade.accessToken), CLINICA_A);

    const novo = verificarAccessToken(tokens.accessToken);
    expect(novo).toMatchObject({ userId: USER, clinicaId: CLINICA_A, sid });
    // Novo contexto: o token da fase sem clínica deixa de valer.
    expect(novo.ctx).not.toBe(verificarAccessToken(identidade.accessToken).ctx);
    expect(verificarRefreshToken(tokens.refreshToken)).toEqual(novo);
    await expect(autenticarAccessToken(identidade.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(autenticarAccessToken(tokens.accessToken)).resolves.toEqual(novo);
    await expect(refreshUseCase(identidade.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(refreshUseCase(tokens.refreshToken)).resolves.toHaveProperty("accessToken");
  });

  it.each<[string, Vinculos]>([
    ["sem vínculo com a clínica", { [CLINICA_B]: { perfil: "ADMIN", status: "ATIVO", nome: "B" } }],
    ["com vínculo INATIVO", { [CLINICA_A]: { perfil: "ADMIN", status: "INATIVO", nome: "A" } }],
    ["em clínica desativada", { [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A", clinicaAtiva: false } }],
  ])("403 %s (identificador manipulado não abre a clínica) e a sessão continua como estava", async (_caso, vinculos) => {
    arrange(vinculos);
    const identidade = await loginUseCase(CREDENCIAIS);

    await expect(
      selecionarClinicaUseCase(contexto(identidade.accessToken), CLINICA_A),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(autenticarAccessToken(identidade.accessToken)).resolves.toMatchObject({ clinicaId: null });
    await expect(refreshUseCase(identidade.refreshToken)).resolves.toHaveProperty("accessToken");
  });

  it("401 depois do logout (sessão encerrada não pode escolher clínica)", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const identidade = await loginUseCase(CREDENCIAIS);
    const ctx = contexto(identidade.accessToken);
    await logoutUseCase(ctx.userId, ctx.sid, "token-apresentado");

    await expect(selecionarClinicaUseCase(ctx, CLINICA_A)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe("sairDaClinicaUseCase (voltar à seleção sem encerrar a autenticação)", () => {
  it("remove a clínica ativa, preserva a sessão e invalida os tokens da clínica anterior", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const naClinica = await sessaoNaClinica(CLINICA_A);
    const { sid } = verificarAccessToken(naClinica.accessToken);

    const tokens = await sairDaClinicaUseCase(contexto(naClinica.accessToken));

    expect(verificarAccessToken(tokens.accessToken)).toMatchObject({ userId: USER, clinicaId: null, sid });
    await expect(autenticarAccessToken(naClinica.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(refreshUseCase(naClinica.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(refreshUseCase(tokens.refreshToken)).resolves.toHaveProperty("accessToken");
  });

  it("401 depois do logout", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const naClinica = await sessaoNaClinica(CLINICA_A);
    const ctx = contexto(naClinica.accessToken);
    await logoutUseCase(ctx.userId, ctx.sid, "token-apresentado");

    await expect(sairDaClinicaUseCase(ctx)).rejects.toMatchObject({ statusCode: 401 });
  });
});

describe("refreshUseCase", () => {
  it("renova a sessão (mesma clínica e sessão) e invalida o par anterior, inclusive o access token", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const inicial = await sessaoNaClinica(CLINICA_A);

    const renovado = await refreshUseCase(inicial.refreshToken);

    const antes = verificarRefreshToken(inicial.refreshToken);
    const depois = verificarRefreshToken(renovado.refreshToken);
    expect(depois).toMatchObject({ userId: antes.userId, clinicaId: antes.clinicaId, sid: antes.sid });
    expect(depois.ctx).not.toBe(antes.ctx);
    expect(renovado.refreshToken).not.toBe(inicial.refreshToken);
    await expect(refreshUseCase(inicial.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    // O access token anterior ao refresh deixa de autenticar; o novo continua válido.
    await expect(autenticarAccessToken(inicial.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(autenticarAccessToken(renovado.accessToken)).resolves.toMatchObject({ clinicaId: CLINICA_A });
  });

  it("renova a sessão de identidade sem atribuir clínica", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const identidade = await loginUseCase(CREDENCIAIS);

    const renovado = await refreshUseCase(identidade.refreshToken);

    expect(verificarAccessToken(renovado.accessToken).clinicaId).toBeNull();
  });

  it("recusa e encerra a sessão de identidade quando a identidade não existe mais", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const identidade = await loginUseCase(CREDENCIAIS);
    prismaMock.usuario.findUnique.mockResolvedValue(null);

    await expect(refreshUseCase(identidade.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    expect(store.size).toBe(0);
  });

  it("recusa refresh token após logout", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = await sessaoNaClinica(CLINICA_A);
    const { userId, sid } = verificarAccessToken(tokens.accessToken);

    await logoutUseCase(userId, sid, tokens.accessToken);

    await expect(refreshUseCase(tokens.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("vínculo inativado: a sessão continua autenticada, mas SEM a clínica (novo contexto)", async () => {
    const vinculos: Vinculos = {
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" },
      [CLINICA_B]: { perfil: "NUTRICIONISTA", status: "ATIVO", nome: "B" },
    };
    arrange(vinculos);
    const tokens = await sessaoNaClinica(CLINICA_A);
    const { sid } = verificarAccessToken(tokens.accessToken);

    vinculos[CLINICA_A].status = "INATIVO";

    const renovado = await refreshUseCase(tokens.refreshToken);
    const claims = verificarAccessToken(renovado.accessToken);
    expect(claims).toMatchObject({ userId: USER, clinicaId: null, sid });
    // Os tokens da clínica inativada deixam de valer; a sessão segue para a seleção.
    await expect(autenticarAccessToken(tokens.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(autenticarAccessToken(renovado.accessToken)).resolves.toEqual(claims);
    // O usuário com vários vínculos escolhe outra clínica autorizada sem novo login.
    const emB = await selecionarClinicaUseCase({ userId: USER, sid }, CLINICA_B);
    expect(verificarAccessToken(emB.accessToken).clinicaId).toBe(CLINICA_B);
  });

  it("clínica desativada: a sessão continua autenticada, mas SEM a clínica", async () => {
    const vinculos: Vinculos = { [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } };
    arrange(vinculos);
    const tokens = await sessaoNaClinica(CLINICA_A);

    vinculos[CLINICA_A].clinicaAtiva = false;

    const renovado = await refreshUseCase(tokens.refreshToken);
    expect(verificarAccessToken(renovado.accessToken).clinicaId).toBeNull();
  });

  it("recusa access token usado como refresh token", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = await loginUseCase(CREDENCIAIS);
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

  it("mantém sessões independentes em dispositivos diferentes, cada uma em sua clínica", async () => {
    arrange({
      [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" },
      [CLINICA_B]: { perfil: "NUTRICIONISTA", status: "ATIVO", nome: "B" },
    });
    const celular = await sessaoNaClinica(CLINICA_A);
    const notebook = await sessaoNaClinica(CLINICA_B);
    const sessaoCelular = verificarAccessToken(celular.accessToken);

    await logoutUseCase(sessaoCelular.userId, sessaoCelular.sid, celular.accessToken);

    await expect(refreshUseCase(celular.refreshToken)).rejects.toMatchObject({ statusCode: 401 });
    const renovadoNotebook = await refreshUseCase(notebook.refreshToken);
    expect(verificarAccessToken(renovadoNotebook.accessToken).clinicaId).toBe(CLINICA_B);
  });
});

describe("logoutUseCase", () => {
  it("encerra a sessão: nenhum access token dela (nem os anteriores ao refresh) continua válido", async () => {
    arrange({ [CLINICA_A]: { perfil: "ADMIN", status: "ATIVO", nome: "A" } });
    const tokens = await sessaoNaClinica(CLINICA_A);
    const renovado = await refreshUseCase(tokens.refreshToken);
    const { userId, sid } = verificarAccessToken(tokens.accessToken);

    await logoutUseCase(userId, sid, renovado.accessToken);

    expect(store.has(`refresh:${userId}:${sid}`)).toBe(false);
    expect(store.get(`bl:${renovado.accessToken}`)).toBe("1");
    await expect(autenticarAccessToken(tokens.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(autenticarAccessToken(renovado.accessToken)).rejects.toMatchObject({ statusCode: 401 });
  });
});
