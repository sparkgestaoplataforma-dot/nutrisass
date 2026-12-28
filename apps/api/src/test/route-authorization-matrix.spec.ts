import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { CODIGOS_ERRO } from "@nutricao/shared";
import { app } from "@/app";
import { env } from "@/config/env";
import * as limiters from "@/shared/middlewares/rateLimiter";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { Prisma } from "../../prisma/generated/client";
import {
  MATRIZ_ROTAS,
  PERFIS,
  type ChaveRota,
  type DeclaracaoRota,
  type NomeLimiter,
  type Perfil,
} from "./matriz-rotas";

/**
 * SAASN-212: nenhuma rota entra no app sem uma decisão de acesso declarada em
 * `matriz-rotas.ts`, e a decisão declarada é a que o app aplica.
 *
 * O teste sobe o `app` real (todos os routers, na ordem de montagem) e troca o
 * controller de cada rota por uma sentinela que só responde qual rota foi alcançada.
 * Assim ele exercita apenas as travas da rota (autenticação, `roleGuard`,
 * `clinicalGuard`, validação). Para perfil negado, ele também confere que nada além da
 * leitura do vínculo pelo `authMiddleware` tocou o banco (um middleware que grave antes
 * do guard é pego aqui).
 */

// Sessões simuladas no Redis: o authMiddleware só aceita tokens do contexto vigente.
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

const CLINICA_ID = "11111111-1111-4111-8111-111111111111";
const ID_PARAMETRO = "55555555-5555-4555-8555-555555555555";
const STATUS_SENTINELA = 299;

// ---------------------------------------------------------------------------
// Rotas registradas no app (lidas da pilha interna do Express 4)
// ---------------------------------------------------------------------------
type Middleware = (...args: any[]) => unknown;

interface RotaRegistrada {
  chave: ChaveRota;
  /** Todos os middlewares que rodam antes do handler, na ordem (app, routers, rota). */
  middlewares: Middleware[];
  /** Camada do handler final (o controller), substituída pela sentinela. */
  camadaHandler: { handle: Middleware };
}

/** Caminho de montagem de um `router.use('/caminho', subRouter)` a partir da regexp do Express 4. */
function caminhoDeMontagem(camada: any): string {
  if (camada.regexp?.fast_slash) return "";
  const caminho = String(camada.regexp.source)
    .replace(/^\^/, "")
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, "")
    .replace(/\\\//g, "/");
  if (!/^(\/[\w-]+)+$/.test(caminho)) {
    throw new Error(`Montagem de router não suportada pelo teste da matriz: ${camada.regexp}`);
  }
  return caminho;
}

function juntarCaminho(prefixo: string, caminho: string): string {
  return prefixo + (caminho === "/" ? "" : caminho) || "/";
}

/** `router.param(...)` roda antes da rota e não aparece na pilha: o teste não o enxergaria. */
function garantirSemParam(router: any, prefixo: string) {
  if (Object.keys(router?.params ?? {}).length > 0) {
    throw new Error(`router.param() não é suportado pelo teste da matriz (router em "${prefixo || "/"}")`);
  }
}

function coletarRotas(pilha: any[], prefixo: string, herdados: Middleware[], saida: RotaRegistrada[]) {
  const anteriores = [...herdados];
  for (const camada of pilha) {
    if (camada.route) {
      const caminhoRota = camada.route.path;
      if (typeof caminhoRota !== "string") {
        throw new Error(`Rota com caminho não textual não suportada pelo teste da matriz: ${caminhoRota}`);
      }
      for (const metodo of Object.keys(camada.route.methods)) {
        if (metodo === "_all") throw new Error(`router.all() não é suportado pela matriz: ${caminhoRota}`);
        const camadasDoMetodo = camada.route.stack.filter((c: any) => c.method === undefined || c.method === metodo);
        saida.push({
          chave: `${metodo.toUpperCase()} ${juntarCaminho(prefixo, caminhoRota)}` as ChaveRota,
          middlewares: [...anteriores, ...camadasDoMetodo.slice(0, -1).map((c: any) => c.handle)],
          camadaHandler: camadasDoMetodo[camadasDoMetodo.length - 1],
        });
      }
    } else if (Array.isArray(camada.handle?.stack)) {
      const caminhoRouter = juntarCaminho(prefixo, caminhoDeMontagem(camada));
      garantirSemParam(camada.handle, caminhoRouter);
      coletarRotas(camada.handle.stack, caminhoRouter, anteriores, saida);
    } else {
      // Middleware de router/app (`router.use(fn)`): vale para as rotas registradas depois dele.
      if (!camada.regexp?.fast_slash) {
        throw new Error(`Middleware montado em subcaminho não suportado pelo teste da matriz: ${camada.regexp}`);
      }
      anteriores.push(camada.handle);
    }
  }
}

/**
 * O `express-async-errors` troca cada handler registrado por um wrapper (perde a
 * identidade da função), mas copia as propriedades próprias dela. Cada instância do
 * express-rate-limit tem `resetKey`/`getKey` próprios: comparar essas propriedades
 * identifica a instância exata do limiter.
 */
function mesmoMiddleware(registrado: Middleware, original: Middleware): boolean {
  if (registrado === original) return true;
  const chaves = Object.keys(original);
  return (
    chaves.length > 0 &&
    chaves.every((k) => (registrado as any)[k] === (original as any)[k])
  );
}

/**
 * Regra 02, §4.4: cada rota tem instância própria de limiter (as contagens não se
 * somam). Única exceção: o fluxo público de consentimento divide uma cota só por IP
 * entre as suas rotas, que são passos de um mesmo fluxo (a força bruta de identidade
 * já é contida pelo bloqueio por solicitação). A exceção só cobre rotas desse prefixo
 * declaradas como `publica` com esse limiter: uma rota autenticada criada no mesmo
 * router herdaria a cota pública pelo `router.use`, e o teste acusa.
 */
const LIMITERS_COMPARTILHADOS: Partial<Record<NomeLimiter, RegExp>> = {
  consentimentoRateLimiter: /^POST \/api\/consentimentos\//,
};

function dentroDaExcecao(nome: NomeLimiter, chave: ChaveRota): boolean {
  const prefixo = LIMITERS_COMPARTILHADOS[nome];
  const declaracao = MATRIZ_ROTAS[chave];
  return (
    prefixo !== undefined &&
    prefixo.test(chave) &&
    declaracao?.acesso === "publica" &&
    declaracao.limiter === nome
  );
}

const rotasRegistradas: RotaRegistrada[] = [];
garantirSemParam((app as any)._router, "");
coletarRotas((app as any)._router.stack, "", [], rotasRegistradas);

const chavesRegistradas = rotasRegistradas.map((r) => r.chave);
const declaracoes = Object.entries(MATRIZ_ROTAS) as Array<[ChaveRota, DeclaracaoRota]>;
const rotasPorChave = new Map(rotasRegistradas.map((r) => [r.chave, r]));

// Rotas que existem e estão declaradas (as demais já falham nos testes de cobertura).
const casos = declaracoes.filter(([chave]) => rotasPorChave.has(chave));
const casosPublicos = casos.filter(([, d]) => d.acesso === "publica" || d.acesso === "infra");
const casosSessao = casos.filter(([, d]) => d.acesso === "sessao");
const casosClinica = casos.filter(([, d]) => d.acesso === "clinica") as Array<
  [ChaveRota, Extract<DeclaracaoRota, { acesso: "clinica" }>]
>;
const casosOperador = casos.filter(([, d]) => d.acesso === "operador");
const casosAutenticados = [...casosSessao, ...casosClinica, ...casosOperador];

// O controller de cada rota vira uma sentinela: as travas rodam de verdade, o handler não.
for (const rota of rotasRegistradas) {
  rota.camadaHandler.handle = (_req: unknown, res: any) =>
    res.status(STATUS_SENTINELA).json({ rotaAlcancada: rota.chave });
}

// ---------------------------------------------------------------------------
// Infraestrutura HTTP: app real, JWT real, Prisma mockado
// ---------------------------------------------------------------------------
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

/** Vínculo ATIVO de cada usuário de teste na clínica (perfil resolvido pelo authMiddleware). */
const vinculos = new Map<string, Perfil>();

beforeEach(() => {
  sessoes.clear();
  vinculos.clear();
  prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
    where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } };
  }) => {
    const { clinicaId, usuarioId } = args.where.clinicaId_usuarioId;
    const perfil = clinicaId === CLINICA_ID ? vinculos.get(usuarioId) : undefined;
    return perfil
      ? { perfil, status: "ATIVO", usuario: { email: "teste@nutri.com" }, clinica: { tipo: "CLINICA" } }
      : null;
  }) as never);
});

/** Access token de uma sessão aberta (refresh vigente registrado com o mesmo `ctx`). */
function accessToken(userId: string, clinicaId: string | null) {
  const sid = randomUUID();
  const ctx = randomUUID();
  sessoes.set(`refresh:${userId}:${sid}`, jwt.sign({ typ: "refresh", userId, clinicaId, sid, ctx }, env.JWT_SECRET));
  return jwt.sign({ typ: "access", userId, clinicaId, sid, ctx }, env.JWT_SECRET);
}

/** Sessão na clínica de teste (`TipoClinica.CLINICA`) com o perfil informado. */
function tokenComPerfil(perfil: Perfil) {
  const userId = randomUUID();
  vinculos.set(userId, perfil);
  return accessToken(userId, CLINICA_ID);
}

/** Token de um operador da plataforma ativo no banco. */
function tokenDeOperador() {
  const id = randomUUID();
  prismaMock.operadorPlataforma.findUnique.mockResolvedValue({
    id,
    nome: "Operador",
    email: "operador@nutri.com",
    ativo: true,
    versaoSessao: 0,
  } as never);
  return emitirTokenOperador({ id, versaoSessao: 0 });
}

async function chamar(chave: ChaveRota, token?: string, corpo?: unknown) {
  const [metodo, caminho] = chave.split(" ");
  const url = caminho.replace(/:\w+/g, ID_PARAMETRO);
  const resposta = await fetch(`${baseUrl}${url}`, {
    method: metodo,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const json = (await resposta.json().catch(() => null)) as any;
  return { status: resposta.status, body: json };
}

/** JSON válido que nenhum schema de corpo (`z.object`) aceita. */
const CORPO_INVALIDO: unknown = [];

/** Corpo inválido para os métodos que levam corpo; GET vai sem corpo. */
function corpoInvalido(chave: ChaveRota): unknown {
  return chave.startsWith("GET ") ? undefined : CORPO_INVALIDO;
}

const OPERACOES_MODELO = [
  "findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany",
  "create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn",
  "upsert", "delete", "deleteMany", "count", "aggregate", "groupBy",
] as const;
const OPERACOES_CLIENTE = ["$transaction", "$queryRaw", "$queryRawUnsafe", "$executeRaw", "$executeRawUnsafe"] as const;

/**
 * Chamadas ao Prisma (mockado) desde o último reset, exceto a leitura do vínculo
 * `clinicaUsuario.findUnique` que o `authMiddleware` faz em toda rota da clínica.
 */
function chamadasAoBanco(): string[] {
  const db = prismaMock as any;
  const chamadas: string[] = [];
  for (const modelo of Object.values(Prisma.ModelName)) {
    const delegate = modelo.charAt(0).toLowerCase() + modelo.slice(1);
    for (const operacao of OPERACOES_MODELO) {
      if (delegate === "clinicaUsuario" && operacao === "findUnique") continue;
      if (db[delegate][operacao].mock.calls.length > 0) chamadas.push(`${delegate}.${operacao}`);
    }
  }
  for (const operacao of OPERACOES_CLIENTE) {
    if (db[operacao].mock.calls.length > 0) chamadas.push(operacao);
  }
  return chamadas;
}

/**
 * Passou por todas as travas de acesso: chegou ao handler desta rota (sentinela) ou
 * parou só na validação Zod do corpo (`422`), que não é decisão de acesso.
 */
function expectAcessoLiberado(chave: ChaveRota, resposta: { status: number; body: any }) {
  expect([STATUS_SENTINELA, 422], `${chave} respondeu ${resposta.status}: ${JSON.stringify(resposta.body)}`).toContain(
    resposta.status,
  );
  if (resposta.status === STATUS_SENTINELA) expect(resposta.body.rotaAlcancada).toBe(chave);
}

// ---------------------------------------------------------------------------
// Testes
// ---------------------------------------------------------------------------
describe("matriz de autorização de rotas (SAASN-212)", () => {
  describe("cobertura", () => {
    it("toda rota registrada no app está declarada na matriz", () => {
      const faltantes = chavesRegistradas.filter((chave) => !(chave in MATRIZ_ROTAS));
      expect(
        faltantes,
        "Rotas sem decisão de acesso: declare cada uma em apps/api/src/test/matriz-rotas.ts",
      ).toEqual([]);
    });

    it("toda rota declarada na matriz existe no app", () => {
      const inexistentes = declaracoes.map(([chave]) => chave).filter((chave) => !rotasPorChave.has(chave));
      expect(inexistentes, "Declarações sem rota no app: remova ou corrija em matriz-rotas.ts").toEqual([]);
    });

    it("nenhuma rota é registrada duas vezes (a segunda nunca seria alcançada)", () => {
      const repetidas = chavesRegistradas.filter((chave, i) => chavesRegistradas.indexOf(chave) !== i);
      expect(repetidas).toEqual([]);
    });

    it("a leitura das rotas do app encontrou os routers montados", () => {
      expect(chavesRegistradas.length).toBeGreaterThan(50);
      expect(chavesRegistradas).toContain("GET /api/prontuario/:pacienteId/evolucoes");
    });
  });

  describe("rotas públicas", () => {
    it("rota infra fica fora de /api (rota de /api sem token é pública e exige limiter)", () => {
      const infraEmApi = declaracoes
        .filter(([chave, declaracao]) => declaracao.acesso === "infra" && /^[A-Z]+ \/api(\/|$)/.test(chave))
        .map(([chave]) => chave);
      expect(infraEmApi).toEqual([]);
    });

    it.each(casosPublicos.filter(([, d]) => d.acesso === "publica"))(
      "%s tem o limiter declarado de rateLimiter.ts",
      (chave, declaracao) => {
        if (declaracao.acesso !== "publica") throw new Error("caso inválido");
        const limiter = limiters[declaracao.limiter];
        const middlewares = rotasPorChave.get(chave)!.middlewares;
        expect(middlewares.some((m) => mesmoMiddleware(m, limiter))).toBe(true);
      },
    );

    it("nenhuma instância de limiter é compartilhada entre rotas (exceto a cota única do fluxo de consentimento)", () => {
      const compartilhados = (Object.keys(limiters) as NomeLimiter[]).flatMap((nome) => {
        const rotas = rotasRegistradas
          .filter((rota) => rota.middlewares.some((m) => mesmoMiddleware(m, limiters[nome])))
          .map((rota) => rota.chave);
        if (rotas.length <= 1) return [];
        const foraDaExcecao = rotas.filter((chave) => !dentroDaExcecao(nome, chave));
        return foraDaExcecao.length > 0 ? [`${nome}: ${rotas.join(", ")}`] : [];
      });
      expect(
        compartilhados,
        "Cada rota precisa de instância própria em rateLimiter.ts (regra 02, §4.4)",
      ).toEqual([]);
    });

    it.each(casosPublicos)("%s responde sem token", async (chave) => {
      expectAcessoLiberado(chave, await chamar(chave));
    });
  });

  describe("sem token", () => {
    it.each(casosAutenticados)("%s responde 401", async (chave) => {
      const resposta = await chamar(chave);
      expect(resposta.status).toBe(401);
      expect(resposta.body?.rotaAlcancada).toBeUndefined();
    });
  });

  describe("rotas da própria sessão (sem clínica selecionada)", () => {
    it.each(casosSessao)("%s responde com a sessão sem clínica", async (chave) => {
      expectAcessoLiberado(chave, await chamar(chave, accessToken(randomUUID(), null)));
    });
  });

  describe("rotas da clínica", () => {
    it.each(casosClinica)("%s responde 403 CLINICA_NAO_SELECIONADA sem clínica na sessão", async (chave) => {
      const resposta = await chamar(chave, accessToken(randomUUID(), null));
      expect(resposta.status).toBe(403);
      expect(resposta.body.codigo).toBe(CODIGOS_ERRO.CLINICA_NAO_SELECIONADA);
    });

    const casosPorPerfil = casosClinica.flatMap(([chave, declaracao]) =>
      PERFIS.map((perfil) => [chave, perfil, declaracao.permitidos.includes(perfil)] as const),
    );

    it.each(casosPorPerfil)("%s como %s (permitido: %s)", async (chave, perfil, permitido) => {
      if (permitido) {
        expectAcessoLiberado(chave, await chamar(chave, tokenComPerfil(perfil)));
      } else {
        // Perfil negado manda um corpo que nenhum schema aceita: se a validação viesse
        // antes do guard, ele receberia 422 com o formato esperado em vez de 403 (SAASN-217).
        const resposta = await chamar(chave, tokenComPerfil(perfil), corpoInvalido(chave));
        expect(resposta.status, `${chave} como ${perfil}: ${JSON.stringify(resposta.body)}`).toBe(403);
        expect(resposta.body?.rotaAlcancada).toBeUndefined();
        expect(chamadasAoBanco(), `${chave} como ${perfil} tocou o banco antes de negar`).toEqual([]);
      }
    });
  });

  describe("rotas do operador da plataforma (SAASN-239)", () => {
    it("toda rota de /api/backoffice é do operador, menos o login, e nenhuma fica fora de lá", () => {
      const foraDoPadrao = declaracoes
        .filter(([chave, { acesso }]) => {
          if (chave === "POST /api/backoffice/auth/login") return acesso !== "publica";
          return /^[A-Z]+ \/api\/backoffice(\/|$)/.test(chave) !== (acesso === "operador");
        })
        .map(([chave]) => chave);
      expect(foraDoPadrao).toEqual([]);
    });

    it.each(casosOperador)("%s responde com o token do operador", async (chave) => {
      expectAcessoLiberado(chave, await chamar(chave, tokenDeOperador()));
    });

    it.each(casosOperador)("%s responde 401 ao token de clínica, até do proprietário", async (chave) => {
      const resposta = await chamar(chave, tokenComPerfil("PROPRIETARIO"), corpoInvalido(chave));
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(401);
      expect(resposta.body?.rotaAlcancada).toBeUndefined();
      expect(chamadasAoBanco()).toEqual([]);
    });

    it.each([
      ["corpo que não é objeto", CORPO_INVALIDO],
      ["sem senha", { email: "operador@nutri.com" }],
      ["e-mail inválido", { email: "operador", senha: "senha-bem-comprida-1" }],
    ])("o login responde 422 a %s, sem chegar ao controller", async (_caso, corpo) => {
      const resposta = await chamar("POST /api/backoffice/auth/login", undefined, corpo);
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
      expect(resposta.body?.rotaAlcancada).toBeUndefined();
    });

    it.each([...casosSessao, ...casosClinica])("%s responde 401 ao token do operador", async (chave) => {
      const resposta = await chamar(chave, tokenDeOperador(), corpoInvalido(chave));
      expect(resposta.status, JSON.stringify(resposta.body)).toBe(401);
      expect(resposta.body?.rotaAlcancada).toBeUndefined();
      expect(chamadasAoBanco()).toEqual([]);
    });
  });

  describe("validação depois do guard (SAASN-217)", () => {
    it.each(["POST /api/usuarios", "PUT /api/usuarios/:id"] as const)(
      "%s como ADMIN com corpo inválido continua respondendo 422",
      async (chave) => {
        const resposta = await chamar(chave, tokenComPerfil("ADMIN"), CORPO_INVALIDO);
        expect(resposta.status, JSON.stringify(resposta.body)).toBe(422);
        expect(resposta.body?.rotaAlcancada).toBeUndefined();
      },
    );
  });
});
