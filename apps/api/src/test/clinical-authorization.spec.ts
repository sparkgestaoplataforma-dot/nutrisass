import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import "express-async-errors";
import express from "express";
import jwt from "jsonwebtoken";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { env } from "@/config/env";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { prontuarioRoutes } from "@/modules/prontuario/infra/prontuario.routes";
import { avaliacoesRoutes } from "@/modules/avaliacoes/infra/avaliacoes.routes";
import { planosAlimentaresRoutes } from "@/modules/planos-alimentares/infra/planos-alimentares.routes";
import { examesRoutes } from "@/modules/exames/infra/exames.routes";
import { pacientesRoutes } from "@/modules/pacientes/infra/pacientes.routes";
import { agendaRoutes } from "@/modules/agenda/infra/agenda.routes";
import { relatoriosRoutes } from "@/modules/relatorios/infra/relatorios.routes";
import { dashboardRoutes } from "@/modules/dashboard/infra/dashboard.routes";
import { alimentosRoutes } from "@/modules/alimentos/infra/alimentos.routes";
import { usuariosRoutes } from "@/modules/usuarios/infra/usuarios.routes";
import { clinicaRoutes } from "@/modules/clinica/infra/clinica.routes";
import { questionariosRoutes } from "@/modules/questionarios/infra/questionarios.routes";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { CHAVES_COTA } from "@nutricao/shared";

// Evita conexão real com o Redis. `sessoes` simula o refresh token VIGENTE de cada
// sessão: o authMiddleware só aceita access tokens do contexto (`ctx`) registrado.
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

// As cotas (assentos, SAASN-220; modelos de plano e alimentos, SAASN-221) são testadas em
// assert-quota.spec.ts e nas specs dos services; aqui a clínica tem saldo.
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

const CLINICA_A = "11111111-1111-4111-8111-111111111111";
const CLINICA_B = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";
const PACIENTE_ID = "44444444-4444-4444-8444-444444444444";
const RECURSO_ID = "55555555-5555-4555-8555-555555555555";
const EXAME_BASE_ID = "66666666-6666-4666-8666-666666666666";
const QUESTIONARIO_ID = "77777777-7777-4777-8777-777777777777";
const PERGUNTA_ID = "88888888-8888-4888-8888-888888888888";

type Perfil = "PROPRIETARIO" | "ADMIN" | "SECRETARIA" | "NUTRICIONISTA";
type TipoClinica = "CLINICA" | "AUTONOMO";
type MockFn = ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Infraestrutura: app Express com os routers reais, JWT real e Prisma mockado
// ---------------------------------------------------------------------------
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/prontuario", prontuarioRoutes);
  app.use("/api/avaliacoes", avaliacoesRoutes);
  app.use("/api/planos-alimentares", planosAlimentaresRoutes);
  app.use("/api/exames", examesRoutes);
  app.use("/api/pacientes", pacientesRoutes);
  app.use("/api/agendamentos", agendaRoutes);
  app.use("/api/relatorios", relatoriosRoutes);
  app.use("/api/dashboard", dashboardRoutes);
  app.use("/api/alimentos", alimentosRoutes);
  app.use("/api/usuarios", usuariosRoutes);
  app.use("/api/clinica", clinicaRoutes);
  app.use("/api/questionarios", questionariosRoutes);
  app.use(errorHandler);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// Vínculos `ClinicaUsuario` simulados. O authMiddleware resolve perfil e tipo da
// clínica a partir deles (o token carrega apenas usuário, clínica ativa e sessão).
type StatusVinculo = "ATIVO" | "INATIVO";
const vinculosUsuarios = new Map<
  string,
  { perfil: Perfil; tipoClinica: TipoClinica; status: StatusVinculo }
>();

beforeEach(() => {
  sessoes.clear();
  vinculosUsuarios.clear();
  prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: {
    where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } };
  }) => {
    const { clinicaId, usuarioId } = args.where.clinicaId_usuarioId;
    const vinculo = vinculosUsuarios.get(`${usuarioId}:${clinicaId}`);
    return vinculo
      ? {
          perfil: vinculo.perfil,
          status: vinculo.status,
          usuario: { email: "teste@nutri.com" },
          clinica: { tipo: vinculo.tipoClinica },
        }
      : null;
  }) as never);
});

// Vínculos `ClinicaPaciente` simulados. Por padrão o paciente é COMPARTILHADO: tem
// vínculo ATIVO com a CLINICA_A e com a CLINICA_B. O isolamento do histórico precisa
// vir do `clinicaId` do próprio registro, não da existência do vínculo.
const vinculosPacientes = new Map<string, StatusVinculo>();

function vincularPaciente(clinicaId: string, status: StatusVinculo = "ATIVO") {
  vinculosPacientes.set(clinicaId, status);
}

beforeEach(() => {
  vinculosPacientes.clear();
  vincularPaciente(CLINICA_A);
  vincularPaciente(CLINICA_B);
  prismaMock.clinicaPaciente.findUnique.mockImplementation((async (args: {
    where: { clinicaId_pacienteId: { clinicaId: string; pacienteId: string } };
  }) => {
    const { clinicaId, pacienteId } = args.where.clinicaId_pacienteId;
    const status = pacienteId === PACIENTE_ID ? vinculosPacientes.get(clinicaId) : undefined;
    return status ? { status } : null;
  }) as never);
  // Por padrão NENHUMA clínica tem aceite do termo de compartilhamento.
  aceitesCompartilhamento.clear();
  prismaMock.aceiteTermo.findFirst.mockImplementation(buscarAceite as never);
});

/**
 * Aceites do termo de compartilhamento do PACIENTE_ID, por clínica solicitante.
 * A simulação honra os filtros da consulta (paciente, clínica solicitante, status e
 * `revogadoEm`): um aceite revogado não autoriza mais nada.
 */
const aceitesCompartilhamento = new Map<string, { status: "ACEITO" | "REVOGADO"; revogadoEm: Date | null }>();

async function buscarAceite(args: {
  where?: { pacienteId?: string; clinicaSolicitanteId?: string; status?: string; revogadoEm?: null };
}) {
  const where = args?.where;
  const aceite = where?.clinicaSolicitanteId ? aceitesCompartilhamento.get(where.clinicaSolicitanteId) : undefined;
  if (where?.pacienteId !== PACIENTE_ID || !aceite) return null;
  if (where.status !== undefined && where.status !== aceite.status) return null;
  if (where.revogadoEm === null && aceite.revogadoEm !== null) return null;
  return { id: "aceite" };
}

/** O paciente aceitou o termo solicitado por cada clínica informada. */
function autorizarCompartilhamento(...clinicas: string[]) {
  for (const clinicaId of clinicas) aceitesCompartilhamento.set(clinicaId, { status: "ACEITO", revogadoEm: null });
}

/** O paciente revogou o aceite concedido à clínica (o registro do aceite é preservado). */
function revogarCompartilhamento(clinicaId: string) {
  aceitesCompartilhamento.set(clinicaId, { status: "REVOGADO", revogadoEm: new Date() });
}

function registrarVinculo(
  userId: string,
  clinicaId: string,
  perfil: Perfil,
  tipoClinica: TipoClinica,
  status: StatusVinculo = "ATIVO",
) {
  vinculosUsuarios.set(`${userId}:${clinicaId}`, { perfil, tipoClinica, status });
}

/** Access token de uma sessão ABERTA: registra o refresh vigente com o mesmo `ctx`. */
function accessTokenPara(userId: string, clinicaId: string | null, extras: Record<string, unknown> = {}) {
  const sid = randomUUID();
  const ctx = randomUUID();
  sessoes.set(
    `refresh:${userId}:${sid}`,
    jwt.sign({ typ: "refresh", userId, clinicaId, sid, ctx }, env.JWT_SECRET),
  );
  return jwt.sign({ ...extras, typ: "access", userId, clinicaId, sid, ctx }, env.JWT_SECRET);
}

/** Token de sessão na clínica informada para um usuário com vínculo ATIVO e o perfil dado. */
function tokenFor(
  perfil: Perfil,
  tipoClinica: TipoClinica = "CLINICA",
  clinicaId: string = CLINICA_A,
  userId: string = USER_ID,
) {
  registrarVinculo(userId, clinicaId, perfil, tipoClinica);
  return accessTokenPara(userId, clinicaId);
}

async function call(method: string, path: string, token?: string, body?: unknown) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  return { status: response.status, body: json as any };
}

// Procura o primeiro `clinicaId` em um filtro Prisma (inclusive em relações aninhadas).
function clinicaIdOf(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined;
  const obj = value as Record<string, unknown>;
  if (typeof obj.clinicaId === "string") return obj.clinicaId;
  for (const nested of Object.values(obj)) {
    const found = clinicaIdOf(nested);
    if (found) return found;
  }
  return undefined;
}

// Simula um banco em que o registro pertence à CLINICA_A: só é devolvido se o filtro
// da consulta restringir pela clínica correta. Consultas sem filtro de clínica devolvem
// o registro (como o banco faria) e fazem os testes de isolamento falharem.
function ownedByClinicaA(record: unknown) {
  return async (args: any) =>
    (clinicaIdOf(args?.where) ?? CLINICA_A) === CLINICA_A ? record : null;
}

function mockOwned(fn: unknown, record: unknown) {
  (fn as MockFn).mockImplementation(ownedByClinicaA(record));
}

function mockValue(fn: unknown, value: unknown) {
  (fn as MockFn).mockResolvedValue(value);
}

// ---------------------------------------------------------------------------
// Matriz de endpoints clínicos protegidos pelo clinicalGuard
// ---------------------------------------------------------------------------
interface ClinicalEndpoint {
  name: string;
  method: string;
  path: string;
  body?: unknown;
  expectedStatus: number;
  /** Configura o Prisma mockado para o cenário de sucesso (dados da CLINICA_A). */
  arrange: () => void;
  /** Operação no banco que comprova o efeito (leitura, criação, edição ou exclusão). */
  effect: () => MockFn;
  /** Todas as chamadas ao banco que o handler faria (nada deve ocorrer quando negado). */
  dbCalls: () => MockFn[];
  /**
   * - list: listagem de histórico; para outra clínica devolve 200 filtrando pelo
   *   `clinicaId` de PRIMEIRO NÍVEL do registro (paciente compartilhado não vaza histórico).
   * - create: criação; outra clínica com vínculo cria registro PRÓPRIO (clinicaId dela).
   * - record (padrão): leitura/alteração por id; registro de outra clínica → 404.
   */
  kind?: "list" | "create" | "record";
  /** Status esperado quando a outra clínica tenta criar (padrão: expectedStatus). */
  crossClinicCreateStatus?: number;
}

const db = prismaMock as any;

const clinicalEndpoints: ClinicalEndpoint[] = [
  // ----- Prontuário -----
  {
    name: "GET /prontuario/:pacienteId/evolucoes",
    kind: "list",
    method: "GET",
    path: `/api/prontuario/${PACIENTE_ID}/evolucoes`,
    expectedStatus: 200,
    arrange: () => {
      mockValue(db.evolucaoClinica.findMany, []);
    },
    effect: () => db.evolucaoClinica.findMany,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.evolucaoClinica.findMany],
  },
  {
    name: "POST /prontuario/:pacienteId/evolucoes",
    kind: "create",
    method: "POST",
    path: `/api/prontuario/${PACIENTE_ID}/evolucoes`,
    body: { pacienteId: PACIENTE_ID, estadoClinico: "Estável" },
    expectedStatus: 201,
    arrange: () => {
      mockValue(db.evolucaoClinica.create, { id: RECURSO_ID });
    },
    effect: () => db.evolucaoClinica.create,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.evolucaoClinica.create],
  },
  {
    name: "PUT /prontuario/evolucoes/:id",
    method: "PUT",
    path: `/api/prontuario/evolucoes/${RECURSO_ID}`,
    body: { estadoClinico: "Atualizado" },
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.evolucaoClinica.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.evolucaoClinica.update, { id: RECURSO_ID });
    },
    effect: () => db.evolucaoClinica.update,
    dbCalls: () => [db.evolucaoClinica.findFirst, db.evolucaoClinica.update],
  },
  {
    name: "DELETE /prontuario/evolucoes/:id",
    method: "DELETE",
    path: `/api/prontuario/evolucoes/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.evolucaoClinica.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.evolucaoClinica.delete, {});
    },
    effect: () => db.evolucaoClinica.delete,
    dbCalls: () => [db.evolucaoClinica.findFirst, db.evolucaoClinica.delete],
  },
  {
    name: "GET /prontuario/:pacienteId/medidas",
    kind: "list",
    method: "GET",
    path: `/api/prontuario/${PACIENTE_ID}/medidas`,
    expectedStatus: 200,
    arrange: () => {
      mockValue(db.medida.findMany, []);
    },
    effect: () => db.medida.findMany,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.medida.findMany],
  },
  {
    name: "POST /prontuario/:pacienteId/medidas",
    kind: "create",
    method: "POST",
    path: `/api/prontuario/${PACIENTE_ID}/medidas`,
    body: { pacienteId: PACIENTE_ID, data: "2026-05-12", peso: 70 },
    expectedStatus: 201,
    arrange: () => {
      mockValue(db.medida.create, { id: RECURSO_ID });
    },
    effect: () => db.medida.create,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.medida.create],
  },
  {
    name: "PUT /prontuario/medidas/:id",
    method: "PUT",
    path: `/api/prontuario/medidas/${RECURSO_ID}`,
    body: { peso: 71.5 },
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.medida.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.medida.update, { id: RECURSO_ID });
    },
    effect: () => db.medida.update,
    dbCalls: () => [db.medida.findFirst, db.medida.update],
  },
  {
    name: "DELETE /prontuario/medidas/:id",
    method: "DELETE",
    path: `/api/prontuario/medidas/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.medida.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.medida.delete, {});
    },
    effect: () => db.medida.delete,
    dbCalls: () => [db.medida.findFirst, db.medida.delete],
  },
  // ----- Avaliações -----
  {
    name: "GET /avaliacoes/:id",
    method: "GET",
    path: `/api/avaliacoes/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.avaliacao.findFirst, {
        id: RECURSO_ID,
        scoreTotal: 10,
        questionario: { regras: [] },
      });
    },
    effect: () => db.avaliacao.findFirst,
    dbCalls: () => [db.avaliacao.findFirst],
  },
  {
    name: "GET /avaliacoes/:id/questionario",
    method: "GET",
    path: `/api/avaliacoes/${RECURSO_ID}/questionario`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.avaliacao.findFirst, {
        id: RECURSO_ID,
        scoreTotal: 10,
        questionario: { regras: [], modulos: [], labelEscolha: [] },
      });
    },
    effect: () => db.avaliacao.findFirst,
    dbCalls: () => [db.avaliacao.findFirst],
  },
  {
    name: "DELETE /avaliacoes/:id",
    method: "DELETE",
    path: `/api/avaliacoes/${RECURSO_ID}`,
    expectedStatus: 204,
    arrange: () => {
      mockOwned(db.avaliacao.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.avaliacao.delete, {});
    },
    effect: () => db.avaliacao.delete,
    dbCalls: () => [db.avaliacao.findFirst, db.avaliacao.delete],
  },
  // ----- Pacientes (sub-rota clínica) -----
  {
    name: "GET /pacientes/:id/avaliacoes",
    method: "GET",
    path: `/api/pacientes/${PACIENTE_ID}/avaliacoes`,
    expectedStatus: 200,
    kind: "list",
    arrange: () => {
      mockValue(db.avaliacao.findMany, []);
      mockValue(db.avaliacao.count, 0);
    },
    effect: () => db.avaliacao.findMany,
    dbCalls: () => [db.avaliacao.findMany, db.avaliacao.count],
  },
  // ----- Planos alimentares -----
  {
    name: "GET /planos-alimentares",
    method: "GET",
    path: "/api/planos-alimentares",
    expectedStatus: 200,
    kind: "list",
    arrange: () => mockValue(db.planoAlimentar.findMany, []),
    effect: () => db.planoAlimentar.findMany,
    dbCalls: () => [db.planoAlimentar.findMany],
  },
  {
    name: "GET /planos-alimentares/:id",
    method: "GET",
    path: `/api/planos-alimentares/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID }),
    effect: () => db.planoAlimentar.findFirst,
    dbCalls: () => [db.planoAlimentar.findFirst],
  },
  {
    name: "POST /planos-alimentares",
    kind: "create",
    method: "POST",
    path: "/api/planos-alimentares",
    body: { pacienteId: PACIENTE_ID, titulo: "Plano", refeicoes: [] },
    expectedStatus: 201,
    arrange: () => {
      mockValue(db.planoAlimentar.create, { id: RECURSO_ID });
    },
    effect: () => db.planoAlimentar.create,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.planoAlimentar.create],
  },
  {
    name: "PUT /planos-alimentares/:id",
    method: "PUT",
    path: `/api/planos-alimentares/${RECURSO_ID}`,
    body: { titulo: "Novo título" },
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
      mockValue(db.planoAlimentar.update, { id: RECURSO_ID });
    },
    effect: () => db.planoAlimentar.update,
    dbCalls: () => [db.planoAlimentar.findFirst, db.planoAlimentar.update],
  },
  {
    name: "DELETE /planos-alimentares/:id",
    method: "DELETE",
    path: `/api/planos-alimentares/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.planoAlimentar.findFirst, {
        id: RECURSO_ID,
        isTemplate: false,
        usuarioId: USER_ID,
        pacienteId: PACIENTE_ID,
      });
      mockValue(db.planoAlimentar.delete, {});
    },
    effect: () => db.planoAlimentar.delete,
    dbCalls: () => [db.planoAlimentar.findFirst, db.planoAlimentar.delete],
  },
  // ----- Exames de pacientes -----
  {
    name: "GET /exames/paciente/:pacienteId",
    kind: "list",
    method: "GET",
    path: `/api/exames/paciente/${PACIENTE_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockValue(db.solicitacaoExame.findMany, []);
    },
    effect: () => db.solicitacaoExame.findMany,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.solicitacaoExame.findMany],
  },
  {
    name: "POST /exames/paciente/:pacienteId",
    kind: "create",
    // Exame base pertence à CLINICA_A: a CLINICA_B não pode usá-lo (400, nada criado).
    crossClinicCreateStatus: 400,
    method: "POST",
    path: `/api/exames/paciente/${PACIENTE_ID}`,
    body: { pacienteId: PACIENTE_ID, exameBaseIds: [EXAME_BASE_ID] },
    expectedStatus: 201,
    arrange: () => {
      db.exameBase.count.mockImplementation(async (args: any) =>
        clinicaIdOf(args?.where) === CLINICA_A ? 1 : 0,
      );
      mockValue(db.solicitacaoExame.create, { id: RECURSO_ID });
    },
    effect: () => db.solicitacaoExame.create,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.exameBase.count, db.solicitacaoExame.create],
  },
  {
    name: "POST /exames/paciente/:pacienteId/externo",
    kind: "create",
    // Exame base pertence à CLINICA_A: a CLINICA_B não pode usá-lo (400, nada criado).
    crossClinicCreateStatus: 400,
    method: "POST",
    path: `/api/exames/paciente/${PACIENTE_ID}/externo`,
    body: {
      dataResultado: "2026-05-12",
      itens: [{ exameBaseId: EXAME_BASE_ID, resultado: "90" }],
    },
    expectedStatus: 201,
    arrange: () => {
      db.exameBase.count.mockImplementation(async (args: any) =>
        clinicaIdOf(args?.where) === CLINICA_A ? 1 : 0,
      );
      mockValue(db.solicitacaoExame.create, { id: RECURSO_ID });
    },
    effect: () => db.solicitacaoExame.create,
    dbCalls: () => [db.clinicaPaciente.findUnique, db.exameBase.count, db.solicitacaoExame.create],
  },
  {
    name: "DELETE /exames/:id",
    method: "DELETE",
    path: `/api/exames/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.solicitacaoExame.findFirst, { id: RECURSO_ID, pacienteId: PACIENTE_ID });
      mockValue(db.solicitacaoExame.delete, {});
    },
    effect: () => db.solicitacaoExame.delete,
    dbCalls: () => [db.solicitacaoExame.findFirst, db.solicitacaoExame.delete],
  },
  {
    name: "POST /exames/resultado",
    method: "POST",
    path: "/api/exames/resultado",
    body: { itemId: RECURSO_ID, dataResultado: "2026-05-12", resultado: "OK" },
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.solicitacaoExameItem.findFirst, {
        id: RECURSO_ID,
        solicitacao: { pacienteId: PACIENTE_ID },
      });
      mockValue(db.solicitacaoExameItem.update, { id: RECURSO_ID });
    },
    effect: () => db.solicitacaoExameItem.update,
    dbCalls: () => [db.solicitacaoExameItem.findFirst, db.solicitacaoExameItem.update],
  },
];

/** Escrita de alimentos da clínica (SAASN-183): mesma regra do clinicalGuard, sem paciente. */
const alimentosEndpoints: ClinicalEndpoint[] = [
  // ----- Alimentos da clínica (escrita; leitura segue liberada a todos os perfis) -----
  {
    name: "POST /alimentos",
    kind: "create",
    method: "POST",
    path: "/api/alimentos",
    body: { nome: "Tapioca" },
    expectedStatus: 201,
    arrange: () => {
      // A criação trava a clínica e checa a cota na mesma transação (SAASN-221).
      db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
      mockValue(db.alimento.create, { id: RECURSO_ID });
    },
    effect: () => db.alimento.create,
    dbCalls: () => [db.alimento.create],
  },
  {
    name: "PUT /alimentos/:id",
    method: "PUT",
    path: `/api/alimentos/${RECURSO_ID}`,
    body: { nome: "Tapioca com coco" },
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.alimento.findFirst, { id: RECURSO_ID, clinicaId: CLINICA_A });
      // A edição grava alimento e medidas caseiras numa transação (SAASN-184).
      db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
      mockValue(db.alimento.update, { id: RECURSO_ID });
    },
    effect: () => db.alimento.update,
    dbCalls: () => [db.alimento.findFirst, db.alimento.update],
  },
  {
    name: "DELETE /alimentos/:id",
    method: "DELETE",
    path: `/api/alimentos/${RECURSO_ID}`,
    expectedStatus: 200,
    arrange: () => {
      mockOwned(db.alimento.findFirst, { id: RECURSO_ID, clinicaId: CLINICA_A });
      mockValue(db.alimento.delete, { id: RECURSO_ID });
    },
    effect: () => db.alimento.delete,
    dbCalls: () => [db.alimento.findFirst, db.alimento.delete],
  },
];

describe("autorização clínica (HTTP)", () => {
  describe.each(clinicalEndpoints)("$name", (endpoint) => {
    const request = (token?: string) =>
      call(endpoint.method, endpoint.path, token, endpoint.body);

    it("retorna 401 sem token e não toca o banco", async () => {
      endpoint.arrange();
      const res = await request();
      expect(res.status).toBe(401);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("retorna 401 com token inválido e não toca o banco", async () => {
      endpoint.arrange();
      const res = await request("token-invalido");
      expect(res.status).toBe(401);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("retorna 403 CLINICA_NAO_SELECIONADA para sessão autenticada sem clínica e não toca o banco", async () => {
      endpoint.arrange();
      const semClinica = accessTokenPara(USER_ID, null);
      const res = await request(semClinica);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ success: false, codigo: "CLINICA_NAO_SELECIONADA" });
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("retorna 403 para SECRETARIA em clínica e não toca o banco", async () => {
      endpoint.arrange();
      const res = await request(tokenFor("SECRETARIA", "CLINICA"));
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ success: false });
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it.each<Perfil>(["PROPRIETARIO", "NUTRICIONISTA", "ADMIN"])(
      "permite %s em clínica e aplica o efeito no banco",
      async (perfil) => {
        endpoint.arrange();
        const res = await request(tokenFor(perfil, "CLINICA"));
        expect(res.status).toBe(endpoint.expectedStatus);
        expect(endpoint.effect()).toHaveBeenCalledTimes(1);
      },
    );

    it.each<Perfil>(["PROPRIETARIO", "ADMIN", "SECRETARIA", "NUTRICIONISTA"])(
      "mantém acesso total para %s em clínica AUTONOMO",
      async (perfil) => {
        endpoint.arrange();
        const res = await request(tokenFor(perfil, "AUTONOMO"));
        expect(res.status).toBe(endpoint.expectedStatus);
        expect(endpoint.effect()).toHaveBeenCalledTimes(1);
      },
    );

    it.each<[Perfil, TipoClinica]>([
      ["PROPRIETARIO", "CLINICA"],
      ["NUTRICIONISTA", "CLINICA"],
      ["ADMIN", "CLINICA"],
      ["NUTRICIONISTA", "AUTONOMO"],
      ["ADMIN", "AUTONOMO"],
    ])(
      "não acessa nem altera recurso de outra clínica (%s / %s)",
      async (perfil, tipoClinica) => {
        endpoint.arrange();
        const res = await request(tokenFor(perfil, tipoClinica, CLINICA_B));

        if (endpoint.kind === "list") {
          // Paciente compartilhado: a listagem é filtrada pelo clinicaId de PRIMEIRO
          // NÍVEL do registro histórico (nunca via vínculo do paciente).
          expect(res.status).toBe(endpoint.expectedStatus);
          const filtro = endpoint.effect().mock.calls[0][0].where;
          expect(filtro.clinicaId).toBe(CLINICA_B);
        } else if (endpoint.kind === "create") {
          // Paciente compartilhado: a CLINICA_B cria apenas registros dela.
          expect(res.status).toBe(endpoint.crossClinicCreateStatus ?? endpoint.expectedStatus);
          for (const [args] of endpoint.effect().mock.calls) {
            expect((args as { data: { clinicaId: string } }).data.clinicaId).toBe(CLINICA_B);
          }
        } else {
          expect(res.status).toBe(404);
          // Toda chamada ao banco deve estar filtrada pela clínica do token. Para escritas
          // (create/update/delete) isso significa que não podem ter sido executadas.
          for (const [args] of endpoint.effect().mock.calls) {
            expect(clinicaIdOf((args as any)?.where)).toBe(CLINICA_B);
          }
        }
      },
    );
  });

  describe("paciente compartilhado entre clínicas, SEM consentimento: cada clínica vê somente o próprio histórico", () => {
    const historico = [
      { id: "registro-da-a", clinicaId: CLINICA_A, pacienteId: PACIENTE_ID, questionario: { regras: [] }, scoreTotal: 0 },
      { id: "registro-da-b", clinicaId: CLINICA_B, pacienteId: PACIENTE_ID, questionario: { regras: [] }, scoreTotal: 0 },
    ];

    // Simula o banco: devolve apenas os registros que casam com o clinicaId de primeiro
    // nível do filtro. Sem esse filtro, devolve TUDO (e o teste acusa o vazamento).
    function bancoDeHistorico(fn: MockFn) {
      fn.mockImplementation(async (args: { where?: { clinicaId?: string } }) =>
        historico.filter((r) => !args?.where?.clinicaId || r.clinicaId === args.where.clinicaId),
      );
    }

    type Registro = { id: string };
    const idsDaLista = (body: { data: Registro[] }) => body.data.map((r) => r.id);
    const idsPaginados = (body: { data: { data: Registro[] } }) => body.data.data.map((r) => r.id);

    const listagens: Array<{ nome: string; path: string; modelo: () => MockFn; ids: (body: never) => string[] }> = [
      { nome: "evoluções", path: `/api/prontuario/${PACIENTE_ID}/evolucoes`, modelo: () => db.evolucaoClinica.findMany, ids: idsDaLista },
      { nome: "medidas", path: `/api/prontuario/${PACIENTE_ID}/medidas`, modelo: () => db.medida.findMany, ids: idsDaLista },
      { nome: "exames", path: `/api/exames/paciente/${PACIENTE_ID}`, modelo: () => db.solicitacaoExame.findMany, ids: idsDaLista },
      { nome: "avaliações", path: `/api/pacientes/${PACIENTE_ID}/avaliacoes`, modelo: () => db.avaliacao.findMany, ids: idsPaginados },
      { nome: "planos alimentares", path: `/api/planos-alimentares?pacienteId=${PACIENTE_ID}`, modelo: () => db.planoAlimentar.findMany, ids: idsDaLista },
    ];

    it.each(listagens)("$nome: clínica A e clínica B recebem apenas os registros com o seu clinicaId", async (listagem) => {
      bancoDeHistorico(listagem.modelo());
      mockValue(db.avaliacao.count, 1);

      const naA = await call("GET", listagem.path, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A));
      const naB = await call("GET", listagem.path, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_B));

      expect(naA.status).toBe(200);
      expect(naB.status).toBe(200);
      expect(listagem.ids(naA.body as never)).toEqual(["registro-da-a"]);
      expect(listagem.ids(naB.body as never)).toEqual(["registro-da-b"]);
    });
  });

  describe("compartilhamento do histórico: aceite do termo solicitado por cada clínica", () => {
    const OUTRO_PACIENTE_ID = "99999999-9999-4999-8999-999999999999";
    const CLINICA_C = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const baseRegistro = { questionario: { regras: [] }, scoreTotal: 0 };
    const historico = [
      { id: "registro-da-a", clinicaId: CLINICA_A, pacienteId: PACIENTE_ID, ...baseRegistro },
      { id: "registro-da-b", clinicaId: CLINICA_B, pacienteId: PACIENTE_ID, ...baseRegistro },
      // Registro da clínica A de OUTRO paciente (não pode vazar por manipulação de ids).
      { id: "registro-outro-paciente", clinicaId: CLINICA_A, pacienteId: OUTRO_PACIENTE_ID, ...baseRegistro },
    ];

    type FiltroClinica = string | { in?: string[] } | undefined;
    type FiltroHistorico = { id?: string; pacienteId?: string; clinicaId?: FiltroClinica };

    const casaClinica = (filtro: FiltroClinica, clinicaId: string) =>
      filtro === undefined || (typeof filtro === "string" ? filtro === clinicaId : (filtro.in ?? []).includes(clinicaId));

    // Simula o banco honrando id, pacienteId e clinicaId (valor exato ou `in`). Sem filtro
    // de clínica devolve tudo — e os testes acusam o vazamento.
    const filtrar = (where?: FiltroHistorico) =>
      historico.filter(
        (r) =>
          casaClinica(where?.clinicaId, r.clinicaId) &&
          (!where?.pacienteId || r.pacienteId === where.pacienteId) &&
          (!where?.id || r.id === where.id),
      );

    function bancoDeHistorico(fn: MockFn) {
      fn.mockImplementation(async (args: { where?: FiltroHistorico }) => filtrar(args?.where));
    }
    function bancoPorId(fn: MockFn) {
      fn.mockImplementation(async (args: { where?: FiltroHistorico }) => filtrar(args?.where)[0] ?? null);
    }

    type Registro = { id: string };
    const idsDaLista = (body: { data: Registro[] }) => body.data.map((r) => r.id);
    const idsPaginados = (body: { data: { data: Registro[] } }) => body.data.data.map((r) => r.id);

    const listagens = (pacienteId: string) => [
      { nome: "evoluções", path: `/api/prontuario/${pacienteId}/evolucoes`, modelo: () => db.evolucaoClinica.findMany, ids: idsDaLista },
      { nome: "medidas", path: `/api/prontuario/${pacienteId}/medidas`, modelo: () => db.medida.findMany, ids: idsDaLista },
      { nome: "exames", path: `/api/exames/paciente/${pacienteId}`, modelo: () => db.solicitacaoExame.findMany, ids: idsDaLista },
      { nome: "avaliações", path: `/api/pacientes/${pacienteId}/avaliacoes`, modelo: () => db.avaliacao.findMany, ids: idsPaginados },
      { nome: "planos alimentares", path: `/api/planos-alimentares?pacienteId=${pacienteId}`, modelo: () => db.planoAlimentar.findMany, ids: idsDaLista },
    ];

    async function listarComo(clinicaId: string, listagem: ReturnType<typeof listagens>[number]) {
      bancoDeHistorico(listagem.modelo());
      mockValue(db.avaliacao.count, 1);
      return call("GET", listagem.path, tokenFor("NUTRICIONISTA", "CLINICA", clinicaId));
    }

    // Cenário 1
    it.each(listagens(PACIENTE_ID))("1. $nome: sem aceite, B não consulta o histórico de A (o vínculo sozinho não basta)", async (listagem) => {
      const res = await listarComo(CLINICA_B, listagem);
      expect(res.status).toBe(200);
      expect(listagem.ids(res.body as never)).toEqual(["registro-da-b"]);
    });

    // Cenário 2: o aceite autoriza SOMENTE a clínica solicitante, e para TODO o histórico.
    it.each(listagens(PACIENTE_ID))(
      "2. $nome: com aceite do termo solicitado por B, B consulta todo o histórico (inclusive o de A)",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_B);

        const naB = await listarComo(CLINICA_B, listagem);
        expect(naB.status).toBe(200);
        expect(listagem.ids(naB.body as never)).toEqual(["registro-da-a", "registro-da-b"]);
        // Filtro só pelo paciente: cada registro mantém a clínica de origem (proprietária).
        const filtro = listagem.modelo().mock.calls.at(-1)[0].where;
        expect(filtro).toMatchObject({ pacienteId: PACIENTE_ID });
        expect(filtro).not.toHaveProperty("clinicaId");
        // A autorização consultada é a do paciente para a clínica da SESSÃO.
        expect(db.aceiteTermo.findFirst.mock.calls.at(-1)[0].where).toMatchObject({
          pacienteId: PACIENTE_ID,
          clinicaSolicitanteId: CLINICA_B,
          status: "ACEITO",
          revogadoEm: null,
        });
      },
    );

    it.each(listagens(PACIENTE_ID))(
      "2. $nome: o aceite concedido a B não autoriza A (A continua vendo só o próprio histórico)",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_B);
        const naA = await listarComo(CLINICA_A, listagem);
        expect(naA.status).toBe(200);
        expect(listagem.ids(naA.body as never)).toEqual(["registro-da-a"]);
      },
    );

    it.each(listagens(PACIENTE_ID))(
      "revogação: depois que o paciente revoga, B deixa de consultar o histórico de A imediatamente",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_B);
        const antes = await listarComo(CLINICA_B, listagem);
        expect(listagem.ids(antes.body as never)).toEqual(["registro-da-a", "registro-da-b"]);

        revogarCompartilhamento(CLINICA_B);
        const depois = await listarComo(CLINICA_B, listagem);
        expect(depois.status).toBe(200);
        expect(listagem.ids(depois.body as never)).toEqual(["registro-da-b"]);
      },
    );

    const escritas = clinicalEndpoints.filter((e) => e.kind !== "list" && e.kind !== "create" && e.method !== "GET");

    // Cenários 3 e 4
    it.each(escritas.map((e) => [e.name, e] as const))(
      "3/4. %s: com aceite, B não edita nem exclui registro originado em A (404)",
      async (_nome, endpoint) => {
        endpoint.arrange();
        autorizarCompartilhamento(CLINICA_B);

        const res = await call(endpoint.method, endpoint.path, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_B), endpoint.body);

        expect(res.status).toBe(404);
        expect(endpoint.effect()).not.toHaveBeenCalled();
      },
    );

    // Cenário 5
    it.each(escritas.map((e) => [e.name, e] as const))(
      "5. %s: com aceite, A continua manipulando os próprios registros",
      async (_nome, endpoint) => {
        endpoint.arrange();
        autorizarCompartilhamento(CLINICA_A, CLINICA_B);

        const res = await call(endpoint.method, endpoint.path, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A), endpoint.body);

        expect(res.status).toBe(endpoint.expectedStatus);
        expect(endpoint.effect()).toHaveBeenCalledOnce();
      },
    );

    // Cenário 6
    it.each(listagens(PACIENTE_ID))(
      "6. $nome: com aceite, clínica sem vínculo com o paciente não consulta nada (404)",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_C);
        const res = await listarComo(CLINICA_C, listagem);
        expect(res.status).toBe(404);
        expect(listagem.modelo()).not.toHaveBeenCalled();
      },
    );

    it.each(listagens(PACIENTE_ID))(
      "6. $nome: com aceite, clínica com vínculo ENCERRADO lê apenas o próprio histórico",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_B);
        vincularPaciente(CLINICA_B, "INATIVO");
        const res = await listarComo(CLINICA_B, listagem);
        expect(res.status).toBe(200);
        expect(listagem.ids(res.body as never)).toEqual(["registro-da-b"]);
      },
    );

    // Cenário 7: manipulação de identificadores
    it.each(listagens(OUTRO_PACIENTE_ID))(
      "7. $nome: pacienteId de paciente sem vínculo com a clínica responde 404",
      async (listagem) => {
        autorizarCompartilhamento(CLINICA_B);
        const res = await listarComo(CLINICA_B, listagem);
        expect(res.status).toBe(404);
        expect(listagem.modelo()).not.toHaveBeenCalled();
      },
    );

    const leiturasPorId = [
      { nome: "GET /avaliacoes/:id", path: (id: string) => `/api/avaliacoes/${id}`, modelo: () => db.avaliacao.findFirst },
      { nome: "GET /avaliacoes/:id/questionario", path: (id: string) => `/api/avaliacoes/${id}/questionario`, modelo: () => db.avaliacao.findFirst },
      { nome: "GET /planos-alimentares/:id", path: (id: string) => `/api/planos-alimentares/${id}`, modelo: () => db.planoAlimentar.findFirst },
    ];

    describe.each(leiturasPorId)("leitura por id: $nome", (leitura) => {
      const comoB = (recursoId: string, query: string) =>
        call("GET", `${leitura.path(recursoId)}${query}`, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_B));

      beforeEach(() => bancoPorId(leitura.modelo()));

      it("2. com aceite e o paciente informado, B lê o registro originado em A", async () => {
        autorizarCompartilhamento(CLINICA_B);
        const res = await comoB("registro-da-a", `?pacienteId=${PACIENTE_ID}`);
        expect(res.status).toBe(200);
        expect(res.body.data).toMatchObject({ id: "registro-da-a", clinicaId: CLINICA_A });
      });

      it("1. sem aceite, o registro de A continua inacessível para B (404)", async () => {
        expect((await comoB("registro-da-a", `?pacienteId=${PACIENTE_ID}`)).status).toBe(404);
      });

      it("revogado o aceite, o registro de A volta a ser inacessível para B (404)", async () => {
        revogarCompartilhamento(CLINICA_B);
        expect((await comoB("registro-da-a", `?pacienteId=${PACIENTE_ID}`)).status).toBe(404);
      });

      it("o aceite concedido a A não permite que B leia o registro de A (404)", async () => {
        autorizarCompartilhamento(CLINICA_A);
        expect((await comoB("registro-da-a", `?pacienteId=${PACIENTE_ID}`)).status).toBe(404);
      });

      it("sem informar o paciente, a leitura por id fica restrita à própria clínica (404)", async () => {
        autorizarCompartilhamento(CLINICA_B);
        expect((await comoB("registro-da-a", "")).status).toBe(404);
      });

      it("7. registro de outro paciente com o pacienteId de um paciente que autorizou: 404", async () => {
        autorizarCompartilhamento(CLINICA_B);
        expect((await comoB("registro-outro-paciente", `?pacienteId=${PACIENTE_ID}`)).status).toBe(404);
      });

      it("7. pacienteId de paciente sem vínculo com a clínica: 404 sem consultar o registro", async () => {
        autorizarCompartilhamento(CLINICA_B);
        expect((await comoB("registro-outro-paciente", `?pacienteId=${OUTRO_PACIENTE_ID}`)).status).toBe(404);
        expect(leitura.modelo()).not.toHaveBeenCalled();
      });

      it("pacienteId fora do formato responde 422", async () => {
        expect((await comoB("registro-da-a", "?pacienteId=nao-e-uuid")).status).toBe(422);
      });
    });
  });

  describe("paciente sem vínculo com a clínica da sessão", () => {
    const escritasEListagens = clinicalEndpoints.filter((e) => e.kind === "list" || e.kind === "create");

    it.each(escritasEListagens.map((e) => [e.name, e] as const))(
      "%s responde 404 e não consulta nem grava histórico",
      async (_nome, endpoint) => {
        if (endpoint.path.startsWith("/api/planos-alimentares") && endpoint.method === "GET") {
          return; // listagem geral de planos não recebe paciente
        }
        endpoint.arrange();
        vinculosPacientes.delete(CLINICA_B);

        const res = await call(endpoint.method, endpoint.path, tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_B), endpoint.body);

        expect(res.status).toBe(404);
        expect(endpoint.effect()).not.toHaveBeenCalled();
      },
    );
  });

  describe("vínculo do paciente encerrado (INATIVO): histórico da própria clínica somente leitura", () => {
    beforeEach(() => vincularPaciente(CLINICA_A, "INATIVO"));

    it.each(clinicalEndpoints.filter((e) => e.kind === "list").map((e) => [e.name, e] as const))(
      "%s continua acessível para leitura",
      async (_nome, endpoint) => {
        endpoint.arrange();
        const res = await call(endpoint.method, endpoint.path, tokenFor("NUTRICIONISTA"), endpoint.body);
        expect(res.status).toBe(endpoint.expectedStatus);
      },
    );

    it.each(
      clinicalEndpoints
        .filter((e) => e.kind !== "list" && e.method !== "GET")
        .map((e) => [e.name, e] as const),
    )("%s é bloqueado (404) sem gravar nada", async (_nome, endpoint) => {
      endpoint.arrange();
      const res = await call(endpoint.method, endpoint.path, tokenFor("NUTRICIONISTA"), endpoint.body);
      expect(res.status).toBe(404);
      expect(endpoint.effect()).not.toHaveBeenCalled();
    });
  });

  describe("contexto da sessão resolvido pelo vínculo ClinicaUsuario", () => {
    const endpoint = clinicalEndpoints[0];
    const request = (token: string) => call(endpoint.method, endpoint.path, token, endpoint.body);

    it("o mesmo usuário é ADMIN na clínica A (acessa) e SECRETARIA na clínica B (403)", async () => {
      endpoint.arrange();
      const naClinicaA = tokenFor("ADMIN", "CLINICA", CLINICA_A, USER_ID);
      const naClinicaB = tokenFor("SECRETARIA", "CLINICA", CLINICA_B, USER_ID);

      expect((await request(naClinicaA)).status).toBe(endpoint.expectedStatus);

      const negado = await request(naClinicaB);
      expect(negado.status).toBe(403);
    });

    it("vínculo INATIVO não autoriza, mesmo com token válido (403 VINCULO_INATIVO, sem tocar os dados)", async () => {
      endpoint.arrange();
      registrarVinculo(USER_ID, CLINICA_A, "ADMIN", "CLINICA", "INATIVO");

      const res = await request(accessTokenPara(USER_ID, CLINICA_A));

      // A sessão continua autenticada (não é 401): o cliente volta à seleção de clínica.
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ success: false, codigo: "VINCULO_INATIVO" });
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("usuário sem vínculo com a clínica do token recebe 403 VINCULO_INATIVO", async () => {
      endpoint.arrange();
      const res = await request(accessTokenPara(USER_ID, CLINICA_B));
      expect(res.status).toBe(403);
      expect(res.body.codigo).toBe("VINCULO_INATIVO");
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("perfil embutido no token é ignorado: vale o perfil do vínculo", async () => {
      endpoint.arrange();
      registrarVinculo(USER_ID, CLINICA_A, "SECRETARIA", "CLINICA");

      const res = await request(
        accessTokenPara(USER_ID, CLINICA_A, { perfil: "ADMIN", tipoClinica: "AUTONOMO" }),
      );

      expect(res.status).toBe(403);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("token de sessão encerrada (logout) é recusado com 401", async () => {
      endpoint.arrange();
      const token = tokenFor("ADMIN");
      sessoes.clear();

      expect((await request(token)).status).toBe(401);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("token de contexto anterior (troca de clínica na mesma sessão) é recusado com 401", async () => {
      endpoint.arrange();
      const token = tokenFor("ADMIN");
      const [chave] = [...sessoes.keys()];
      // Troca de clínica: novo refresh registrado na mesma sessão, com outro `ctx`.
      sessoes.set(chave, jwt.sign({ typ: "refresh", userId: USER_ID, clinicaId: CLINICA_B, sid: "x", ctx: randomUUID() }, env.JWT_SECRET));

      expect((await request(token)).status).toBe(401);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it("token no formato antigo (sem sessão) é recusado com 401", async () => {
      endpoint.arrange();
      registrarVinculo(USER_ID, CLINICA_A, "ADMIN", "CLINICA");
      const antigo = jwt.sign(
        { userId: USER_ID, clinicaId: CLINICA_A, email: "teste@nutri.com", perfil: "ADMIN", tipoClinica: "CLINICA" },
        env.JWT_SECRET,
      );

      expect((await request(antigo)).status).toBe(401);
    });
  });

  describe("exames: itens de exame de outra clínica", () => {
    it("rejeita solicitação com exame base de outra clínica (400) sem criar nada", async () => {
      mockValue(db.exameBase.count, 0);

      const res = await call(
        "POST",
        `/api/exames/paciente/${PACIENTE_ID}`,
        tokenFor("NUTRICIONISTA"),
        { pacienteId: PACIENTE_ID, exameBaseIds: [EXAME_BASE_ID] },
      );

      expect(res.status).toBe(400);
      expect(db.solicitacaoExame.create).not.toHaveBeenCalled();
    });
  });

  describe("validação preservada após a autorização", () => {
    it.each<Perfil>(["NUTRICIONISTA", "ADMIN"])(
      "%s recebe 422 com corpo inválido (validate continua ativo)",
      async (perfil) => {
        const res = await call(
          "POST",
          `/api/prontuario/${PACIENTE_ID}/medidas`,
          tokenFor(perfil),
          { pacienteId: "nao-e-uuid" },
        );
        expect(res.status).toBe(422);
        expect(db.medida.create).not.toHaveBeenCalled();
      },
    );

    it("SECRETARIA recebe 403 (e não 422) com corpo inválido: o guard roda antes da validação", async () => {
      const res = await call(
        "POST",
        `/api/prontuario/${PACIENTE_ID}/medidas`,
        tokenFor("SECRETARIA"),
        { pacienteId: "nao-e-uuid" },
      );
      expect(res.status).toBe(403);
    });
  });

  describe("rotas cadastrais e administrativas permanecem acessíveis a PROPRIETARIO, ADMIN e SECRETARIA", () => {
    describe.each<Perfil>(["PROPRIETARIO", "ADMIN", "SECRETARIA"])("%s", (perfil) => {
      const token = () => tokenFor(perfil, "CLINICA");

      // Vínculo com a ficha DESTA clínica + identidade global (CPF, sexo, nascimento).
      const cadastroNaClinica = {
        status: "ATIVO",
        nome: "Ana",
        convenioId: null,
        convenio: null,
        paciente: { id: PACIENTE_ID, cpf: "12345678909", sexo: null, dataNascimento: null, agendamentos: [] },
      };
      const comTransacao = () =>
        db.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));

      it("GET /pacientes lista somente pacientes com vínculo ATIVO na clínica do token", async () => {
        mockValue(db.clinicaPaciente.findMany, []);
        mockValue(db.clinicaPaciente.count, 0);
        const res = await call("GET", "/api/pacientes", token());
        expect(res.status).toBe(200);
        expect(db.clinicaPaciente.findMany.mock.calls[0][0].where).toMatchObject({
          clinicaId: CLINICA_A,
          status: "ATIVO",
        });
      });

      it("GET /pacientes/:id retorna 200 sem dados clínicos e só com agendamentos da própria clínica", async () => {
        mockValue(db.clinicaPaciente.findUnique, cadastroNaClinica);
        const res = await call("GET", `/api/pacientes/${PACIENTE_ID}`, token());

        expect(res.status).toBe(200);
        const { where, select } = db.clinicaPaciente.findUnique.mock.calls[0][0];
        expect(where).toEqual({ clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID } });
        // Da identidade global vêm apenas CPF, sexo e nascimento; o resto é a ficha da clínica.
        expect(Object.keys(select.paciente.select).sort()).toEqual(["agendamentos", "cpf", "dataNascimento", "id", "sexo"]);
        expect(select.paciente.select.agendamentos.where).toEqual({ clinicaId: CLINICA_A });
        expect(res.body.data).toMatchObject({ id: PACIENTE_ID, nome: "Ana", cpf: "12345678909" });
        for (const relacaoClinica of [
          "evolucoes",
          "medidas",
          "solicitacoes",
          "avaliacoesQuestionarios",
          "respostasQuestionarios",
          "planosAlimentares",
        ]) {
          expect(res.body.data).not.toHaveProperty(relacaoClinica);
        }
      });

      it("POST /pacientes retorna 201 e cria o vínculo na clínica do token", async () => {
        mockValue(db.paciente.findUnique, null);
        mockValue(db.paciente.create, { id: PACIENTE_ID });
        mockValue(db.clinicaPaciente.findUnique, cadastroNaClinica);
        const res = await call("POST", "/api/pacientes", token(), {
          nome: "Maria Souza",
          cpf: "123.456.789-09",
          whatsapp: "11999998888",
        });
        expect(res.status).toBe(201);
        const { data } = db.paciente.create.mock.calls[0][0];
        expect(data.cpf).toBe("12345678909");
        // A ficha cadastral desta clínica nasce no vínculo.
        expect(data.vinculos.create).toMatchObject({
          clinicaId: CLINICA_A,
          convenioId: null,
          status: "ATIVO",
          nome: "Maria Souza",
          whatsapp: "11999998888",
        });
      });

      it("POST /pacientes com CPF de dígito verificador inválido retorna 422 sem gravar", async () => {
        const res = await call("POST", "/api/pacientes", token(), {
          nome: "Maria Souza",
          cpf: "123.456.789-01",
          whatsapp: "11999998888",
        });
        expect(res.status).toBe(422);
        expect(db.paciente.create).not.toHaveBeenCalled();
        expect(db.clinicaPaciente.create).not.toHaveBeenCalled();
      });

      it("POST /pacientes com CPF já cadastrado responde 409 PACIENTE_CPF_CADASTRADO sem vincular nem alterar nada", async () => {
        mockValue(db.paciente.findUnique, { id: PACIENTE_ID });
        const res = await call("POST", "/api/pacientes", token(), {
          nome: "Maria Souza",
          cpf: "12345678909",
          whatsapp: "11999998888",
        });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe("PACIENTE_CPF_CADASTRADO");
        expect(db.paciente.create).not.toHaveBeenCalled();
        expect(db.paciente.update).not.toHaveBeenCalled();
        expect(db.clinicaPaciente.create).not.toHaveBeenCalled();
      });

      it("POST /pacientes/verificar-cpf devolve SOMENTE a situação, sem dados da identidade", async () => {
        mockValue(db.paciente.findUnique, { id: PACIENTE_ID });
        db.clinicaPaciente.findUnique.mockResolvedValueOnce(null);
        const res = await call("POST", "/api/pacientes/verificar-cpf", token(), { cpf: "123.456.789-09" });
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({ situacao: "CADASTRADO" });
        expect(db.paciente.findUnique.mock.calls[0][0]).toEqual({ where: { cpf: "12345678909" }, select: { id: true } });
      });

      it("POST /pacientes/verificar-cpf com CPF inválido responde 422 sem consultar", async () => {
        const res = await call("POST", "/api/pacientes/verificar-cpf", token(), { cpf: "123.456.789-01" });
        expect(res.status).toBe(422);
        expect(db.paciente.findUnique).not.toHaveBeenCalled();
      });

      it("POST /pacientes/vincular cria a ficha DESTA clínica e a solicitação de consentimento, sem tocar a identidade", async () => {
        comTransacao();
        mockValue(db.paciente.findUnique, { id: PACIENTE_ID, email: null });
        db.clinicaPaciente.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(cadastroNaClinica);
        mockValue(db.clinicaPaciente.count, 1);
        mockValue(db.termo.findFirst, { id: "termo-v1", versao: 1, conteudo: "Texto do termo" });
        mockValue(db.aceiteTermo.create, { id: "aceite-1" });
        mockValue(db.clinica.findUnique, { nome: "Clínica A" });

        const res = await call("POST", "/api/pacientes/vincular", token(), {
          cpf: "123.456.789-09",
          nome: "Maria (ficha A)",
          whatsapp: "11999998888",
          // Campos globais manipulados no payload: descartados.
          sexo: "MASCULINO",
          dataNascimento: "2000-01-01",
        });

        expect(res.status).toBe(201);
        expect(res.body.data.consentimento).toEqual({ situacao: "SOLICITADO", emailEnviado: false });
        const { data } = db.clinicaPaciente.create.mock.calls[0][0];
        expect(data).toMatchObject({ clinicaId: CLINICA_A, pacienteId: PACIENTE_ID, nome: "Maria (ficha A)", status: "ATIVO" });
        expect(data).not.toHaveProperty("sexo");
        expect(data).not.toHaveProperty("dataNascimento");
        expect(db.paciente.update).not.toHaveBeenCalled();
        expect(db.aceiteTermo.create.mock.calls[0][0].data).toMatchObject({
          pacienteId: PACIENTE_ID,
          clinicaSolicitanteId: CLINICA_A,
          status: "PENDENTE",
          versaoTermo: 1,
        });
      });

      it("PUT /pacientes/:id altera SOMENTE a ficha desta clínica, parcialmente, e ignora CPF/sexo/nascimento", async () => {
        mockValue(db.clinicaPaciente.findUnique, cadastroNaClinica);
        const res = await call("PUT", `/api/pacientes/${PACIENTE_ID}`, token(), {
          nome: "Maria S.",
          cpf: "111.111.111-11",
          sexo: "MASCULINO",
          dataNascimento: "2000-01-01",
        });
        expect(res.status).toBe(200);
        expect(db.paciente.update).not.toHaveBeenCalled();
        expect(db.clinicaPaciente.update).toHaveBeenCalledWith({
          where: { clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID } },
          data: { nome: "Maria S." },
        });
      });

      it("GET /exames/base (catálogo) retorna 200", async () => {
        mockValue(db.exameBase.findMany, []);
        const res = await call("GET", "/api/exames/base", token());
        expect(res.status).toBe(200);
      });

      it("GET /agendamentos retorna 200 sem relações clínicas", async () => {
        mockValue(db.agendamento.findMany, []);
        const res = await call("GET", "/api/agendamentos?data=2026-05-12", token());
        expect(res.status).toBe(200);
        const { include } = db.agendamento.findMany.mock.calls[0][0];
        expect(Object.keys(include).sort()).toEqual(["convenio", "nutricionista", "paciente"]);
        // Dados cadastrais vêm da ficha desta clínica (vínculo), nunca de Paciente.
        expect(Object.keys(include.paciente.select).sort()).toEqual(["id", "vinculos"]);
        expect(include.paciente.select.vinculos.where).toEqual({ clinicaId: CLINICA_A });
        expect(Object.keys(include.paciente.select.vinculos.select).sort()).toEqual(["email", "nome", "telefone"]);
      });

      it("GET /agendamentos/:id/guia-tiss retorna 200 sem relações clínicas", async () => {
        mockOwned(db.agendamento.findFirst, {
          id: RECURSO_ID,
          pacienteId: PACIENTE_ID,
          nutricionistaId: USER_ID,
          criadoPorUsuarioId: USER_ID,
          paciente: {},
          nutricionista: { id: USER_ID },
          criadoPor: { id: USER_ID },
        });
        mockValue(db.clinicaUsuario.findMany, [{ usuarioId: USER_ID, perfil }]);
        const res = await call("GET", `/api/agendamentos/${RECURSO_ID}/guia-tiss`, token());
        expect(res.status).toBe(200);
        const { include } = db.agendamento.findFirst.mock.calls[0][0];
        expect(Object.keys(include).sort()).toEqual(["clinica", "convenio", "criadoPor", "nutricionista", "paciente"]);
        // Paciente sem relações clínicas: da identidade só CPF, sexo e nascimento; ficha e
        // convênio vêm do vínculo com ESTA clínica.
        expect(include.paciente).toEqual({ select: { id: true, cpf: true, sexo: true, dataNascimento: true } });
        expect(db.clinicaPaciente.findUnique.mock.calls[0][0].where).toEqual({
          clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID },
        });
        expect(res.body.data.nutricionista.perfil).toBe(perfil);
      });

      it("GET /relatorios retorna 200 apenas com dados de agendamento", async () => {
        mockValue(db.agendamento.findMany, []);
        const res = await call("GET", "/api/relatorios", token());
        expect(res.status).toBe(200);
        const { include } = db.agendamento.findMany.mock.calls[0][0];
        expect(Object.keys(include).sort()).toEqual(["convenio", "paciente"]);
        expect(Object.keys(include.paciente.select).sort()).toEqual(["id", "vinculos"]);
        expect(include.paciente.select.vinculos.where).toEqual({ clinicaId: CLINICA_A });
      });

      it("GET /dashboard retorna 200", async () => {
        mockValue(db.clinicaPaciente.count, 0);
        mockValue(db.agendamento.count, 0);
        mockValue(db.agendamento.findMany, []);
        const res = await call("GET", "/api/dashboard", token());
        expect(res.status).toBe(200);
        expect(res.body.data).not.toHaveProperty("evolucoes");
        expect(res.body.data).not.toHaveProperty("medidas");
      });
    });
  });

  describe("exclusão de paciente: só PROPRIETARIO e ADMIN (SAASN-201)", () => {
    it.each<Perfil>(["PROPRIETARIO", "ADMIN"])(
      "deve permitir ao %s excluir paciente: encerra o vínculo sem excluir a identidade nem o histórico",
      async (perfil) => {
        const res = await call("DELETE", `/api/pacientes/${PACIENTE_ID}`, tokenFor(perfil, "CLINICA"));
        expect(res.status).toBe(200);
        expect(db.clinicaPaciente.update).toHaveBeenCalledWith({
          where: { clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID } },
          data: { status: "INATIVO", inativadoEm: expect.any(Date) },
        });
        expect(db.paciente.delete).not.toHaveBeenCalled();
      },
    );

    it.each<Perfil>(["NUTRICIONISTA", "SECRETARIA"])(
      "deve retornar 403 quando %s excluir paciente no modo CLINICA",
      async (perfil) => {
        const res = await call("DELETE", `/api/pacientes/${PACIENTE_ID}`, tokenFor(perfil, "CLINICA"));
        expect(res.status).toBe(403);
        expect(db.clinicaPaciente.update).not.toHaveBeenCalled();
      },
    );
  });

  describe("anonimização da ficha do paciente (LGPD — SAASN-195): somente PROPRIETARIO e ADMIN", () => {
    const previa = (token?: string) => call("GET", `/api/pacientes/${PACIENTE_ID}/anonimizacao/previa`, token);
    const anonimizar = (token?: string) => call("POST", `/api/pacientes/${PACIENTE_ID}/anonimizar`, token);

    beforeEach(() => {
      db.$transaction.mockImplementation(async (callback: (tx: typeof prismaMock) => unknown) => callback(prismaMock));
      mockValue(db.$queryRaw, []);
      mockValue(db.agendamento.count, 2);
      mockValue(db.agendamento.deleteMany, { count: 2 });
      mockValue(db.agendamento.updateMany, { count: 0 });
      mockValue(db.clinicaPaciente.update, {});
    });

    const escritas = () => [db.agendamento.deleteMany, db.agendamento.updateMany, db.clinicaPaciente.update];

    it("retorna 401 sem token e não toca o banco", async () => {
      expect((await previa()).status).toBe(401);
      expect((await anonimizar()).status).toBe(401);
      expect(db.agendamento.count).not.toHaveBeenCalled();
      escritas().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it.each<Perfil>(["SECRETARIA", "NUTRICIONISTA"])("retorna 403 para %s em clínica e não toca o banco", async (perfil) => {
      expect((await previa(tokenFor(perfil, "CLINICA"))).status).toBe(403);
      expect((await anonimizar(tokenFor(perfil, "CLINICA"))).status).toBe(403);
      expect(db.agendamento.count).not.toHaveBeenCalled();
      escritas().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it.each<Perfil>(["PROPRIETARIO", "ADMIN"])("%s vê a prévia com a quantidade de agendamentos futuros desta clínica", async (perfil) => {
      const res = await previa(tokenFor(perfil, "CLINICA"));
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ agendamentosFuturos: 2 });
      expect(db.agendamento.count.mock.calls[0][0].where).toMatchObject({ clinicaId: CLINICA_A, pacienteId: PACIENTE_ID });
    });

    it.each<[Perfil, TipoClinica]>([
      ["PROPRIETARIO", "CLINICA"],
      ["ADMIN", "CLINICA"],
      ["ADMIN", "AUTONOMO"],
      ["NUTRICIONISTA", "AUTONOMO"],
    ])("%s em %s anonimiza somente a ficha e a agenda DESTA clínica", async (perfil, tipoClinica) => {
      const res = await anonimizar(tokenFor(perfil, tipoClinica));
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ agendamentosExcluidos: 2 });
      expect(db.clinicaPaciente.update.mock.calls[0][0].where).toEqual({
        clinicaId_pacienteId: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID },
      });
      expect(db.agendamento.deleteMany.mock.calls[0][0].where).toMatchObject({ clinicaId: CLINICA_A, pacienteId: PACIENTE_ID });
      expect(db.paciente.update).not.toHaveBeenCalled();
      expect(db.paciente.delete).not.toHaveBeenCalled();
    });

    it("GET /pacientes/inativos: 401 sem token e 403 para SECRETARIA/NUTRICIONISTA, sem tocar o banco", async () => {
      expect((await call("GET", "/api/pacientes/inativos")).status).toBe(401);
      for (const perfil of ["SECRETARIA", "NUTRICIONISTA"] as const) {
        expect((await call("GET", "/api/pacientes/inativos", tokenFor(perfil, "CLINICA"))).status).toBe(403);
      }
      expect(db.clinicaPaciente.findMany).not.toHaveBeenCalled();
    });

    it.each<[Perfil, TipoClinica]>([
      ["PROPRIETARIO", "CLINICA"],
      ["ADMIN", "CLINICA"],
      ["NUTRICIONISTA", "AUTONOMO"],
    ])("GET /pacientes/inativos: %s em %s lista só vínculos INATIVOS não anonimizados desta clínica", async (perfil, tipoClinica) => {
      mockValue(db.clinicaPaciente.findMany, []);
      mockValue(db.clinicaPaciente.count, 0);
      const res = await call("GET", "/api/pacientes/inativos", tokenFor(perfil, tipoClinica));
      expect(res.status).toBe(200);
      expect(db.clinicaPaciente.findMany.mock.calls[0][0].where).toMatchObject({
        clinicaId: CLINICA_A,
        status: "INATIVO",
        anonimizadoEm: null,
      });
    });

    it("ADMIN de uma clínica SEM vínculo com o paciente recebe 404 e nada é gravado", async () => {
      vinculosPacientes.delete(CLINICA_B);
      const token = tokenFor("ADMIN", "CLINICA", CLINICA_B);

      expect((await previa(token)).status).toBe(404);
      expect((await anonimizar(token)).status).toBe(404);
      expect(db.agendamento.count).not.toHaveBeenCalled();
      escritas().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });
  });

  describe("fluxo público de questionários", () => {
    const nomeNoQuestionario = () =>
      call("GET", `/api/pacientes/${PACIENTE_ID}/questionarios/${QUESTIONARIO_ID}/nome`);

    it("GET /pacientes/:id/questionarios/:qid/nome responde sem token com o nome da ficha da clínica do questionário", async () => {
      mockValue(db.questionario.findUnique, { clinicaId: CLINICA_A });
      mockValue(db.clinicaPaciente.findFirst, { nome: "Ana" });

      const res = await nomeNoQuestionario();

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ nome: "Ana" });
      expect(db.clinicaPaciente.findFirst.mock.calls[0][0]).toEqual({
        where: { clinicaId: CLINICA_A, pacienteId: PACIENTE_ID, status: "ATIVO" },
        select: { nome: true },
      });
      expect(db.paciente.findUnique).not.toHaveBeenCalled();
    });

    it("GET .../nome não devolve nome de vínculo encerrado ou ficha anonimizada (404)", async () => {
      mockValue(db.questionario.findUnique, { clinicaId: CLINICA_A });
      mockValue(db.clinicaPaciente.findFirst, null);

      const res = await nomeNoQuestionario();

      expect(res.status).toBe(404);
      expect(res.body.data).toBeUndefined();
    });

    it("a antiga rota pública GET /pacientes/:id/nome deixou de existir (sem token: 401) e não consulta o paciente", async () => {
      const res = await call("GET", `/api/pacientes/${PACIENTE_ID}/nome`);

      expect(res.status).toBe(401);
      expect(db.paciente.findUnique).not.toHaveBeenCalled();
    });

    const questionarioDaClinicaA = {
      clinicaId: CLINICA_A,
      ativo: true,
      labelEscolha: [{ nota: 0 }, { nota: 1 }, { nota: 2 }],
      modulos: [{ perguntas: [{ id: PERGUNTA_ID }] }],
    };
    const responder = (respostas: unknown, extras: Record<string, unknown> = {}) =>
      call(
        "POST",
        `/api/pacientes/${PACIENTE_ID}/questionarios/${QUESTIONARIO_ID}/avaliacoes`,
        undefined,
        { respostas, ...extras },
      );

    it("POST /pacientes/:id/questionarios/:qid/avaliacoes aceita resposta sem token na clínica do questionário", async () => {
      mockValue(db.questionario.findUnique, questionarioDaClinicaA);
      mockValue(db.avaliacao.create, { id: RECURSO_ID });

      const res = await responder([{ perguntaId: PERGUNTA_ID, nota: 2 }]);

      expect(res.status).toBe(201);
      const { data } = db.avaliacao.create.mock.calls[0][0];
      expect(data.clinicaId).toBe(CLINICA_A);
      expect(data.scoreTotal).toBe(2);
    });

    it("recusa paciente sem vínculo com a clínica do questionário (404)", async () => {
      vinculosPacientes.delete(CLINICA_A);
      mockValue(db.questionario.findUnique, questionarioDaClinicaA);

      const res = await responder([{ perguntaId: PERGUNTA_ID, nota: 2 }]);

      expect(res.status).toBe(404);
      expect(db.avaliacao.create).not.toHaveBeenCalled();
    });

    it.each([
      ["pergunta de outro questionário", [{ perguntaId: RECURSO_ID, nota: 1 }]],
      ["pergunta repetida", [{ perguntaId: PERGUNTA_ID, nota: 1 }, { perguntaId: PERGUNTA_ID, nota: 1 }]],
      ["nota fora da escala do questionário", [{ perguntaId: PERGUNTA_ID, nota: 4 }]],
    ])("recusa %s (400) sem gravar", async (_caso, respostas) => {
      mockValue(db.questionario.findUnique, questionarioDaClinicaA);

      const res = await responder(respostas);

      expect(res.status).toBe(400);
      expect(db.avaliacao.create).not.toHaveBeenCalled();
    });

    describe("o questionário NÃO registra consentimento de compartilhamento", () => {
      it("a antiga rota pública GET .../consentimento deixou de existir (sem token: 401) e não consulta o paciente", async () => {
        const res = await call("GET", `/api/pacientes/${PACIENTE_ID}/questionarios/${QUESTIONARIO_ID}/consentimento`);
        expect(res.status).toBe(401);
        expect(db.paciente.findUnique).not.toHaveBeenCalled();
      });

      it("concluir não exige nenhuma resposta sobre compartilhamento (201)", async () => {
        mockValue(db.questionario.findUnique, questionarioDaClinicaA);
        mockValue(db.avaliacao.create, { id: RECURSO_ID });

        const res = await responder([{ perguntaId: PERGUNTA_ID, nota: 2 }]);

        expect(res.status).toBe(201);
      });

      it.each([true, false, "sim"])(
        "consentimentoCompartilhamento = %s no payload é descartado: nada de consentimento é gravado",
        async (valor) => {
          mockValue(db.questionario.findUnique, questionarioDaClinicaA);
          mockValue(db.avaliacao.create, { id: RECURSO_ID });

          const res = await responder([{ perguntaId: PERGUNTA_ID, nota: 2 }], { consentimentoCompartilhamento: valor });

          expect(res.status).toBe(201);
          expect(db.avaliacao.create.mock.calls[0][0].data).not.toHaveProperty("consentimentoCompartilhamento");
          expect(db.paciente.update).not.toHaveBeenCalled();
          expect(db.aceiteTermo.create).not.toHaveBeenCalled();
          expect(db.aceiteTermo.updateMany).not.toHaveBeenCalled();
        },
      );
    });

    it("não concede acesso público a históricos ou resultados clínicos", async () => {
      const historico = await call("GET", `/api/pacientes/${PACIENTE_ID}/avaliacoes`);
      const resultado = await call("GET", `/api/avaliacoes/${RECURSO_ID}/questionario`);
      expect(historico.status).toBe(401);
      expect(resultado.status).toBe(401);
      expect(db.avaliacao.findMany).not.toHaveBeenCalled();
      expect(db.avaliacao.findFirst).not.toHaveBeenCalled();
    });
  });

  describe("governança e validação de planos alimentares e modelos (SEC-01 / SEC-02 / SEC-03)", () => {
    const OUTRO_NUTRI_ID = "99999999-9999-4999-8999-999999999999";

    it("GET /planos-alimentares sem isTemplate filtra isTemplate=false e não mistura modelos", async () => {
      vi.clearAllMocks();
      mockValue(db.planoAlimentar.findMany, []);

      const res = await call(
        "GET",
        "/api/planos-alimentares",
        tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A),
      );

      expect(res.status).toBe(200);
      expect(db.planoAlimentar.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { clinicaId: CLINICA_A, isTemplate: false },
        }),
      );
    });

    it("GET /planos-alimentares rejeita query params inválidos, repetidos ou semanticamente inconsistentes com 422", async () => {
      const token = tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A);
      const invalidPaths = [
        "/api/planos-alimentares?pacienteId=invalido",
        "/api/planos-alimentares?isTemplate=sim",
        "/api/planos-alimentares?isTemplate=true&isTemplate=false",
        `/api/planos-alimentares?pacienteId=${PACIENTE_ID}&pacienteId=${PACIENTE_ID}`,
        `/api/planos-alimentares?pacienteId=${PACIENTE_ID}&isTemplate=true`,
        "/api/planos-alimentares?campoExtra=1",
      ];

      for (const path of invalidPaths) {
        vi.clearAllMocks();
        const res = await call("GET", path, token);
        expect(res.status).toBe(422);
        expect(db.planoAlimentar.findMany).not.toHaveBeenCalled();
      }
    });

    it("POST /planos-alimentares valida consistência entre isTemplate e pacienteId", async () => {
      const token = tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A);

      vi.clearAllMocks();
      // O modelo é gravado com a clínica travada e a cota checada (SAASN-221).
      db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
      mockValue(db.planoAlimentar.create, { id: RECURSO_ID, isTemplate: true, pacienteId: null });
      const okTemplate = await call("POST", "/api/planos-alimentares", token, {
        isTemplate: true,
        pacienteId: null,
        titulo: "Modelo Padrão",
        refeicoes: [],
      });
      expect(okTemplate.status).toBe(201);
      expect(db.clinicaPaciente.findUnique).not.toHaveBeenCalled();
      expect(assertQuota).toHaveBeenCalledWith(prismaMock, CLINICA_A, CHAVES_COTA.MAX_TEMPLATES_PLANO);
      expect(db.planoAlimentar.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ clinicaId: CLINICA_A, isTemplate: true }) }),
      );

      vi.clearAllMocks();
      const modeloComPaciente = await call("POST", "/api/planos-alimentares", token, {
        isTemplate: true,
        pacienteId: PACIENTE_ID,
        titulo: "Inconsistente",
        refeicoes: [],
      });
      expect(modeloComPaciente.status).toBe(422);
      expect(db.planoAlimentar.create).not.toHaveBeenCalled();

      vi.clearAllMocks();
      const planoSemPaciente = await call("POST", "/api/planos-alimentares", token, {
        isTemplate: false,
        pacienteId: null,
        titulo: "Plano Sem Paciente",
        refeicoes: [],
      });
      expect(planoSemPaciente.status).toBe(422);
      expect(db.planoAlimentar.create).not.toHaveBeenCalled();

      vi.clearAllMocks();
      const planoSemFlags = await call("POST", "/api/planos-alimentares", token, {
        titulo: "Sem Paciente",
        refeicoes: [],
      });
      expect(planoSemFlags.status).toBe(422);
      expect(db.planoAlimentar.create).not.toHaveBeenCalled();
    });

    it("PUT /planos-alimentares/:id ignora pacienteId e isTemplate enviados no corpo", async () => {
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: false, usuarioId: USER_ID });
      db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
      mockValue(db.planoAlimentar.update, { id: RECURSO_ID, titulo: "Atualizado" });

      const res = await call(
        "PUT",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A),
        { titulo: "Atualizado", pacienteId: PACIENTE_ID, isTemplate: true },
      );

      expect(res.status).toBe(200);
      const updateArgs = db.planoAlimentar.update.mock.calls[0][0];
      expect(updateArgs.data).not.toHaveProperty("pacienteId");
      expect(updateArgs.data).not.toHaveProperty("isTemplate");
    });

    it("DELETE /planos-alimentares/:id aplica governança em modelos compartilhados e preserva planos de pacientes", async () => {
      // Autor NUTRICIONISTA pode excluir próprio modelo
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: true, usuarioId: USER_ID });
      mockValue(db.planoAlimentar.delete, { id: RECURSO_ID });
      const resAutor = await call(
        "DELETE",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A, USER_ID),
      );
      expect(resAutor.status).toBe(200);
      expect(db.planoAlimentar.delete).toHaveBeenCalledTimes(1);

      // Outro NUTRICIONISTA em CLINICA recebe 403 ao tentar excluir modelo de colega
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: true, usuarioId: USER_ID });
      const resOutroNutri = await call(
        "DELETE",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A, OUTRO_NUTRI_ID),
      );
      expect(resOutroNutri.status).toBe(403);
      expect(db.planoAlimentar.delete).not.toHaveBeenCalled();

      // ADMIN em CLINICA pode excluir modelo de qualquer profissional da mesma clínica
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: true, usuarioId: USER_ID });
      mockValue(db.planoAlimentar.delete, { id: RECURSO_ID });
      const resAdmin = await call(
        "DELETE",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("ADMIN", "CLINICA", CLINICA_A, OUTRO_NUTRI_ID),
      );
      expect(resAdmin.status).toBe(200);
      expect(db.planoAlimentar.delete).toHaveBeenCalledTimes(1);

      // Isolamento multi-tenant mantido (404 para outra clínica)
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: true, usuarioId: USER_ID });
      const resOutraClinica = await call(
        "DELETE",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("ADMIN", "CLINICA", CLINICA_B, USER_ID),
      );
      expect(resOutraClinica.status).toBe(404);
      expect(db.planoAlimentar.delete).not.toHaveBeenCalled();

      // Plano de paciente (isTemplate: false) mantém permissão para outro nutricionista da clínica
      vi.clearAllMocks();
      mockOwned(db.planoAlimentar.findFirst, { id: RECURSO_ID, isTemplate: false, usuarioId: USER_ID });
      mockValue(db.planoAlimentar.delete, { id: RECURSO_ID });
      const resPlanoPaciente = await call(
        "DELETE",
        `/api/planos-alimentares/${RECURSO_ID}`,
        tokenFor("NUTRICIONISTA", "CLINICA", CLINICA_A, OUTRO_NUTRI_ID),
      );
      expect(resPlanoPaciente.status).toBe(200);
      expect(db.planoAlimentar.delete).toHaveBeenCalledTimes(1);
    });
  });
});

describe("alimentos da clínica: escrita restrita a perfis clínicos (SAASN-183)", () => {
  describe.each(alimentosEndpoints)("$name", (endpoint) => {
    const request = (token?: string) => call(endpoint.method, endpoint.path, token, endpoint.body);

    it("retorna 403 para SECRETARIA em clínica e não toca o banco", async () => {
      endpoint.arrange();
      const res = await request(tokenFor("SECRETARIA", "CLINICA"));
      expect(res.status).toBe(403);
      endpoint.dbCalls().forEach((fn) => expect(fn).not.toHaveBeenCalled());
    });

    it.each<[Perfil, TipoClinica]>([
      ["PROPRIETARIO", "CLINICA"],
      ["NUTRICIONISTA", "CLINICA"],
      ["ADMIN", "CLINICA"],
      ["SECRETARIA", "AUTONOMO"],
    ])("permite %s em %s", async (perfil, tipo) => {
      endpoint.arrange();
      const res = await request(tokenFor(perfil, tipo));
      expect(res.status).toBe(endpoint.expectedStatus);
      expect(endpoint.effect()).toHaveBeenCalledTimes(1);
    });
  });

  it("GET /alimentos continua liberado para SECRETARIA (consulta no plano alimentar)", async () => {
    mockValue(db.alimento.count, 0);
    mockValue(db.alimento.findMany, []);
    const res = await call("GET", "/api/alimentos", tokenFor("SECRETARIA", "CLINICA"));
    expect(res.status).toBe(200);
  });
});

/**
 * Vagas presas da cota de alimentos (SAASN-241): a lista traz nomes de pacientes excluídos, então
 * segue o grupo de `GET /pacientes/inativos` (PROPRIETARIO e ADMIN, ou modo AUTONOMO).
 */
describe("vagas presas de alimentos: só PROPRIETARIO e ADMIN (SAASN-241)", () => {
  const LIBERAR = `/api/alimentos/${RECURSO_ID}/liberar-vaga`;
  const PRESAS = "/api/alimentos/vagas-presas";
  const alimentoPreso = {
    id: RECURSO_ID,
    nome: "Pão da casa",
    ativo: false,
    calorias: 250,
    proteinas: 8,
    carboidratos: 50,
    gorduras: 3,
    planosAlimentos: [
      {
        id: "item",
        quantidade: 100,
        calorias: 250,
        proteinas: 8,
        carboidratos: 50,
        gorduras: 3,
        medidaCaseira: null,
        opcaoRefeicao: {
          planoRefeicao: {
            planoAlimentar: {
              clinicaId: CLINICA_A,
              isTemplate: false,
              paciente: {
                id: PACIENTE_ID,
                vinculos: [
                  { nome: "Maria", status: "INATIVO", inativadoEm: new Date("2026-01-01"), anonimizadoEm: null },
                ],
              },
            },
          },
        },
      },
    ],
  };

  beforeEach(() => {
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
    db.alimento.findMany.mockImplementation(async (args: any) =>
      clinicaIdOf(args?.where) === CLINICA_A ? [alimentoPreso] : [],
    );
    mockOwned(db.alimento.findFirst, alimentoPreso);
  });

  it.each([
    ["GET", PRESAS],
    ["POST", LIBERAR],
  ])("%s %s: 401 sem token e 403 para NUTRICIONISTA/SECRETARIA em CLINICA, sem tocar o banco", async (method, path) => {
    expect((await call(method, path)).status).toBe(401);
    for (const perfil of ["NUTRICIONISTA", "SECRETARIA"] as const) {
      expect((await call(method, path, tokenFor(perfil, "CLINICA"))).status).toBe(403);
    }
    expect(db.alimento.findMany).not.toHaveBeenCalled();
    expect(db.alimento.findFirst).not.toHaveBeenCalled();
    expect(db.alimento.delete).not.toHaveBeenCalled();
  });

  it.each<[Perfil, TipoClinica]>([
    ["PROPRIETARIO", "CLINICA"],
    ["ADMIN", "CLINICA"],
    ["NUTRICIONISTA", "AUTONOMO"],
  ])("permite %s em %s listar e liberar", async (perfil, tipoClinica) => {
    const lista = await call("GET", PRESAS, tokenFor(perfil, tipoClinica));
    expect(lista.status).toBe(200);
    expect(lista.body.data).toEqual([
      { alimentoId: RECURSO_ID, nome: "Pão da casa", pacientes: ["Maria"], podeLiberar: true, liberavelEm: null },
    ]);

    expect((await call("POST", LIBERAR, tokenFor(perfil, tipoClinica))).status).toBe(200);
    expect(db.alimento.delete).toHaveBeenCalledWith({ where: { id: RECURSO_ID } });
  });

  it("outra clínica não vê a vaga e recebe 404 ao liberar, sem gravar nada", async () => {
    const token = tokenFor("ADMIN", "CLINICA", CLINICA_B);
    expect((await call("GET", PRESAS, token)).body.data).toEqual([]);
    expect((await call("POST", LIBERAR, token)).status).toBe(404);
    expect(db.planoAlimento.updateMany).not.toHaveBeenCalled();
    expect(db.alimento.delete).not.toHaveBeenCalled();
  });
});

/**
 * Gestão de usuários (SAASN-175): SECRETARIA só cria e edita usuários SECRETARIA.
 * Conceder perfil clínico, ou mexer na conta (senha, e-mail) de um clínico, daria a ela
 * acesso a prontuário. O alvo é resolvido pelo vínculo simulado em `vinculosUsuarios`.
 */
describe("gestão de usuários: SECRETARIA só gerencia SECRETARIA (SAASN-175)", () => {
  const ALVO_ID = "99999999-9999-4999-8999-999999999999";
  const formulario = {
    nome: "Maria",
    email: "maria@nutri.com",
    cpf: "529.982.247-25",
    senha: "segredo1",
    crn: "",
  };
  const vinculoCriado = (perfil: Perfil) => ({
    perfil,
    usuario: { id: ALVO_ID, nome: "Maria", email: "maria@nutri.com", crn: null, criadoEm: new Date("2026-01-01") },
  });

  beforeEach(() => {
    mockValue(db.clinica.findUnique, { tipo: "CLINICA" });
    mockValue(db.usuario.findUnique, null);
    mockValue(db.clinicaUsuario.count, 0);
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
  });

  it.each<Perfil>(["NUTRICIONISTA", "ADMIN"])("POST /usuarios: SECRETARIA não cria %s (403)", async (perfil) => {
    const res = await call("POST", "/api/usuarios", tokenFor("SECRETARIA"), { ...formulario, perfil });
    expect(res.status).toBe(403);
    expect(db.clinicaUsuario.create).not.toHaveBeenCalled();
  });

  it("POST /usuarios: SECRETARIA cria SECRETARIA", async () => {
    mockValue(db.clinicaUsuario.create, vinculoCriado("SECRETARIA"));
    const res = await call("POST", "/api/usuarios", tokenFor("SECRETARIA"), { ...formulario, perfil: "SECRETARIA" });
    expect(res.status).toBe(201);
    expect(db.clinicaUsuario.create).toHaveBeenCalledTimes(1);
  });

  it("POST /usuarios: ADMIN continua criando NUTRICIONISTA", async () => {
    mockValue(db.clinicaUsuario.create, vinculoCriado("NUTRICIONISTA"));
    const res = await call("POST", "/api/usuarios", tokenFor("ADMIN"), { ...formulario, perfil: "NUTRICIONISTA" });
    expect(res.status).toBe(201);
  });

  it.each<[string, Perfil, Record<string, unknown>]>([
    ["troca a senha de um NUTRICIONISTA", "NUTRICIONISTA", { senha: "minha-senha" }],
    ["troca o e-mail de um NUTRICIONISTA", "NUTRICIONISTA", { email: "secretaria@nutri.com" }],
    ["edita um ADMIN", "ADMIN", { nome: "Outro Nome" }],
    ["promove uma SECRETARIA a NUTRICIONISTA", "SECRETARIA", { perfil: "NUTRICIONISTA" }],
    ["promove uma SECRETARIA a ADMIN", "SECRETARIA", { perfil: "ADMIN" }],
  ])("PUT /usuarios/:id: SECRETARIA não %s (403)", async (_caso, perfilAlvo, body) => {
    registrarVinculo(ALVO_ID, CLINICA_A, perfilAlvo, "CLINICA");
    const res = await call("PUT", `/api/usuarios/${ALVO_ID}`, tokenFor("SECRETARIA"), body);
    expect(res.status).toBe(403);
    expect(db.usuario.update).not.toHaveBeenCalled();
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("PUT /usuarios/:id: SECRETARIA não altera o próprio perfil (403)", async () => {
    const token = tokenFor("SECRETARIA");
    const res = await call("PUT", `/api/usuarios/${USER_ID}`, token, { perfil: "NUTRICIONISTA" });
    expect(res.status).toBe(403);
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("PUT /usuarios/:id: SECRETARIA edita outra SECRETARIA", async () => {
    registrarVinculo(ALVO_ID, CLINICA_A, "SECRETARIA", "CLINICA");
    mockValue(db.clinicaUsuario.update, vinculoCriado("SECRETARIA"));
    const res = await call("PUT", `/api/usuarios/${ALVO_ID}`, tokenFor("SECRETARIA"), { nome: "Maria Souza", senha: "" });
    expect(res.status).toBe(200);
    expect(db.usuario.update).toHaveBeenCalledTimes(1);
  });

});

/**
 * Identidade compartilhada com outra clínica (SAASN-213): o formulário reenvia nome,
 * e-mail e CRN sempre. A trava só barra alteração real feita por outra pessoa; a própria
 * linha e a troca só do perfil do vínculo passam.
 */
describe("gestão de usuários: identidade compartilhada com outra clínica (SAASN-213)", () => {
  const ALVO_ID = "99999999-9999-4999-8999-999999999999";
  const identidade = { nome: "Maria", email: "maria@nutri.com", crn: null };
  const formulario = { nome: "Maria", email: "maria@nutri.com", crn: "", senha: "" };
  const vinculoEditado = (perfil: Perfil, id = ALVO_ID) => ({
    perfil,
    usuario: { id, ...identidade, criadoEm: new Date("2026-01-01") },
  });

  beforeEach(() => {
    mockValue(db.usuario.findUnique, identidade);
    mockValue(db.clinicaUsuario.count, 1);
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
  });

  it("PUT /usuarios/:id: PROPRIETARIO troca só o perfil de um NUTRICIONISTA com o formulário completo", async () => {
    registrarVinculo(ALVO_ID, CLINICA_A, "NUTRICIONISTA", "CLINICA");
    mockValue(db.clinicaUsuario.update, vinculoEditado("ADMIN"));

    const res = await call("PUT", `/api/usuarios/${ALVO_ID}`, tokenFor("PROPRIETARIO"), {
      ...formulario,
      perfil: "ADMIN",
    });

    expect(res.status).toBe(200);
    expect(db.usuario.update).not.toHaveBeenCalled();
    expect(db.clinicaUsuario.update).toHaveBeenCalledWith(expect.objectContaining({ data: { perfil: "ADMIN" } }));
  });

  it("PUT /usuarios/:id: ADMIN salva a própria linha com o formulário completo", async () => {
    mockValue(db.clinicaUsuario.update, vinculoEditado("ADMIN", USER_ID));

    const res = await call("PUT", `/api/usuarios/${USER_ID}`, tokenFor("ADMIN"), {
      ...formulario,
      nome: "Maria Gestora",
      perfil: "ADMIN",
    });

    expect(res.status).toBe(200);
    expect(db.usuario.update).toHaveBeenCalledWith({ where: { id: USER_ID }, data: { nome: "Maria Gestora" } });
  });

  it("PUT /usuarios/:id: PROPRIETARIO não altera o e-mail de outro usuário com identidade compartilhada (403)", async () => {
    registrarVinculo(ALVO_ID, CLINICA_A, "NUTRICIONISTA", "CLINICA");

    const res = await call("PUT", `/api/usuarios/${ALVO_ID}`, tokenFor("PROPRIETARIO"), {
      ...formulario,
      email: "outra@nutri.com",
      perfil: "NUTRICIONISTA",
    });

    expect(res.status).toBe(403);
    expect(db.usuario.update).not.toHaveBeenCalled();
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });
});

/**
 * Matriz de permissões (SAASN-201): o ADMIN é gestor operacional. Dados da clínica e
 * modo de operação são do PROPRIETARIO; só ele concede, edita e exclui ADMIN.
 */
describe("matriz de permissões: ADMIN como gestor operacional (SAASN-201)", () => {
  const ALVO_ID = "99999999-9999-4999-8999-999999999999";
  const formulario = {
    nome: "Maria",
    email: "maria@nutri.com",
    cpf: "529.982.247-25",
    senha: "segredo1",
    crn: "",
  };
  const vinculoCriado = (perfil: Perfil) => ({
    perfil,
    usuario: { id: ALVO_ID, nome: "Maria", email: "maria@nutri.com", crn: null, criadoEm: new Date("2026-01-01") },
  });

  beforeEach(() => {
    mockValue(db.clinica.findUnique, { tipo: "CLINICA" });
    mockValue(db.usuario.findUnique, null);
    mockValue(db.clinicaUsuario.count, 0);
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
  });

  it.each<Perfil>(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve retornar 403 quando %s editar dados da clínica ou trocar o modo",
    async (perfil) => {
      const token = tokenFor(perfil, "CLINICA");
      const dados = await call("PUT", "/api/clinica", token, { nome: "Outra Clínica" });
      const modo = await call("PUT", "/api/clinica/tipo", token, { tipo: "AUTONOMO" });
      expect(dados.status).toBe(403);
      expect(modo.status).toBe(403);
      expect(db.clinica.update).not.toHaveBeenCalled();
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );

  it("deve permitir ao PROPRIETARIO editar dados da clínica e trocar o modo", async () => {
    mockValue(db.clinica.update, { id: CLINICA_A, nome: "Clínica Nova" });
    const token = tokenFor("PROPRIETARIO", "CLINICA");

    const dados = await call("PUT", "/api/clinica", token, { nome: "Clínica Nova" });
    expect(dados.status).toBe(200);
    expect(db.clinica.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: CLINICA_A } }));

    const modo = await call("PUT", "/api/clinica/tipo", token, { tipo: "AUTONOMO" });
    expect(modo.status).toBe(200);
    expect(modo.body.data).toMatchObject({ tipo: "AUTONOMO", perfil: "PROPRIETARIO" });
  });

  it("deve retornar 403 quando ADMIN conceder o perfil ADMIN", async () => {
    const res = await call("POST", "/api/usuarios", tokenFor("ADMIN"), { ...formulario, perfil: "ADMIN" });
    expect(res.status).toBe(403);
    expect(db.clinicaUsuario.create).not.toHaveBeenCalled();
  });

  it("deve retornar 403 quando ADMIN editar ou excluir outro ADMIN", async () => {
    const token = tokenFor("ADMIN");
    registrarVinculo(ALVO_ID, CLINICA_A, "ADMIN", "CLINICA");

    const edicao = await call("PUT", `/api/usuarios/${ALVO_ID}`, token, { nome: "Outro Nome" });
    const exclusao = await call("DELETE", `/api/usuarios/${ALVO_ID}`, token);

    expect(edicao.status).toBe(403);
    expect(exclusao.status).toBe(403);
    expect(db.usuario.update).not.toHaveBeenCalled();
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("deve permitir ao PROPRIETARIO conceder ADMIN e excluir um ADMIN", async () => {
    const token = tokenFor("PROPRIETARIO");
    mockValue(db.clinicaUsuario.create, vinculoCriado("ADMIN"));
    const criacao = await call("POST", "/api/usuarios", token, { ...formulario, perfil: "ADMIN" });
    expect(criacao.status).toBe(201);

    registrarVinculo(ALVO_ID, CLINICA_A, "ADMIN", "CLINICA");
    const exclusao = await call("DELETE", `/api/usuarios/${ALVO_ID}`, token);
    expect(exclusao.status).toBe(200);
    expect(db.clinicaUsuario.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: expect.any(Date) } }),
    );
  });
});

/**
 * Perfil do ator relido depois da trava (SAASN-214): o authMiddleware lê o perfil antes de
 * `comTravaDaClinica`. Se a transferência de propriedade terminar enquanto a requisição do
 * antigo dono espera a trava, a decisão usa o vínculo já atualizado, não o da entrada.
 */
describe("perfil do ator relido depois da trava da clínica (SAASN-214)", () => {
  const ALVO_ID = "99999999-9999-4999-8999-999999999999";
  const formulario = {
    nome: "Maria",
    email: "maria@nutri.com",
    cpf: "529.982.247-25",
    senha: "segredo1",
    crn: "",
  };

  /** A trava só é obtida depois que o vínculo do ator mudou (transferência concluída). */
  function vinculoDoAtorMudaNaTrava(perfil: Perfil, status: StatusVinculo = "ATIVO") {
    db.$queryRaw.mockImplementation(async () => {
      registrarVinculo(USER_ID, CLINICA_A, perfil, "CLINICA", status);
      return [{ id: CLINICA_A }]; // a trava acha a linha da clínica (SAASN-225)
    });
  }

  beforeEach(() => {
    mockValue(db.clinica.findUnique, { tipo: "CLINICA" });
    mockValue(db.usuario.findUnique, null);
    mockValue(db.clinicaUsuario.count, 0);
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
  });

  it("deve retornar 403 quando o antigo dono, já rebaixado a ADMIN depois da trava, excluir outro ADMIN", async () => {
    const token = tokenFor("PROPRIETARIO");
    registrarVinculo(ALVO_ID, CLINICA_A, "ADMIN", "CLINICA");
    vinculoDoAtorMudaNaTrava("ADMIN");

    const res = await call("DELETE", `/api/usuarios/${ALVO_ID}`, token);

    expect(res.status).toBe(403);
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("deve retornar 403 quando o antigo dono, já rebaixado, conceder ADMIN ou editar outro ADMIN", async () => {
    const token = tokenFor("PROPRIETARIO");
    registrarVinculo(ALVO_ID, CLINICA_A, "ADMIN", "CLINICA");
    vinculoDoAtorMudaNaTrava("ADMIN");

    const criacao = await call("POST", "/api/usuarios", token, { ...formulario, perfil: "ADMIN" });
    // A trava do POST já rebaixou o vínculo: o PUT volta a entrar como PROPRIETARIO, para o
    // 403 vir da releitura depois da trava, e não do authMiddleware.
    const edicao = await call("PUT", `/api/usuarios/${ALVO_ID}`, tokenFor("PROPRIETARIO"), { nome: "Outro Nome" });

    expect(criacao.status).toBe(403);
    expect(edicao.status).toBe(403);
    expect(db.clinicaUsuario.create).not.toHaveBeenCalled();
    expect(db.usuario.update).not.toHaveBeenCalled();
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("deve retornar 403 quando o antigo dono, já rebaixado, trocar o modo ou editar os dados da clínica", async () => {
    const token = tokenFor("PROPRIETARIO");
    vinculoDoAtorMudaNaTrava("ADMIN");

    const dados = await call("PUT", "/api/clinica", token, { nome: "Outra Clínica" });
    // A trava da primeira requisição já rebaixou o vínculo: renova o token com o perfil de entrada.
    const modo = await call("PUT", "/api/clinica/tipo", tokenFor("PROPRIETARIO"), { tipo: "AUTONOMO" });

    expect(dados.status).toBe(403);
    expect(modo.status).toBe(403);
    expect(db.clinica.update).not.toHaveBeenCalled();
  });

  it("deve retornar 403 quando o vínculo do ator estiver INATIVO depois da trava", async () => {
    const token = tokenFor("PROPRIETARIO");
    registrarVinculo(ALVO_ID, CLINICA_A, "SECRETARIA", "CLINICA");
    vinculoDoAtorMudaNaTrava("PROPRIETARIO", "INATIVO");

    const res = await call("DELETE", `/api/usuarios/${ALVO_ID}`, token);

    // Mesmo código do authMiddleware: a tela volta para a seleção de clínica.
    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ success: false, codigo: "VINCULO_INATIVO" });
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });
});

/**
 * Transferência de propriedade (SAASN-202): só o PROPRIETARIO passa a clínica para um
 * ADMIN ou NUTRICIONISTA ATIVO dela. Quem recebe vira PROPRIETARIO e o antigo dono, ADMIN.
 */
describe("transferência de propriedade pelo proprietário (SAASN-202)", () => {
  const DESTINO_ID = "99999999-9999-4999-8999-999999999999";
  const URL = "/api/clinica/proprietario";

  beforeEach(() => {
    db.$transaction.mockImplementation(async (callback: any) => callback(prismaMock));
    // Dono atual, lido por `transferirPropriedadeNaTransacao` (SAASN-251).
    db.clinicaUsuario.findFirst.mockResolvedValue({ usuarioId: USER_ID });
  });

  it("deve retornar 401 sem token", async () => {
    const res = await call("POST", URL, undefined, { usuarioId: DESTINO_ID });
    expect(res.status).toBe(401);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each<Perfil>(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])(
    "deve retornar 403 quando %s tentar transferir",
    async (perfil) => {
      registrarVinculo(DESTINO_ID, CLINICA_A, "NUTRICIONISTA", "CLINICA");
      const res = await call("POST", URL, tokenFor(perfil), { usuarioId: DESTINO_ID });
      expect(res.status).toBe(403);
      expect(db.$transaction).not.toHaveBeenCalled();
      expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["sem usuarioId", {}],
    ["usuarioId fora do formato uuid", { usuarioId: "nao-e-uuid" }],
  ])("deve rejeitar payload inválido via Zod (422): %s", async (_caso, body) => {
    const res = await call("POST", URL, tokenFor("PROPRIETARIO"), body);
    expect(res.status).toBe(422);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("deve retornar 404 quando o destino for de outra clínica", async () => {
    registrarVinculo(DESTINO_ID, CLINICA_B, "NUTRICIONISTA", "CLINICA");
    const res = await call("POST", URL, tokenFor("PROPRIETARIO"), { usuarioId: DESTINO_ID });
    expect(res.status).toBe(404);
    expect(db.clinicaUsuario.update).not.toHaveBeenCalled();
  });

  it("deve permitir ao PROPRIETARIO transferir para um NUTRICIONISTA ativo da clínica", async () => {
    const token = tokenFor("PROPRIETARIO");
    registrarVinculo(DESTINO_ID, CLINICA_A, "NUTRICIONISTA", "CLINICA");

    const res = await call("POST", URL, token, { usuarioId: DESTINO_ID });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ proprietarioId: DESTINO_ID, perfil: "ADMIN" });
    expect(db.clinicaUsuario.update).toHaveBeenNthCalledWith(1, {
      where: { clinicaId_usuarioId: { clinicaId: CLINICA_A, usuarioId: USER_ID } },
      data: { perfil: "ADMIN" },
    });
    expect(db.clinicaUsuario.update).toHaveBeenNthCalledWith(2, {
      where: { clinicaId_usuarioId: { clinicaId: CLINICA_A, usuarioId: DESTINO_ID } },
      data: { perfil: "PROPRIETARIO" },
    });
  });
});

/**
 * Regras de interpretação (SAASN-230): as colunas são `Int`. Pontuação decimal para no
 * `validate` da rota com 422 e mensagem por campo, sem chegar ao service (que pode clonar o
 * questionário) nem ao Prisma.
 */
describe("POST /questionarios/:id/regras com pontuação decimal ou fora da coluna Int", () => {
  const URL = "/api/questionarios/questionario-1/regras";

  it.each([
    ["pontuacaoMin", { pontuacaoMin: 10.5, pontuacaoMax: 20, classificacao: "Moderada" }],
    ["pontuacaoMax", { pontuacaoMin: 10, pontuacaoMax: 20.5, classificacao: "Moderada" }],
    // Acima do int4 (revisão do PR #67): passava no `.int()` e virava P2020 → 500.
    ["pontuacaoMax", { pontuacaoMin: 0, pontuacaoMax: 2_147_483_648, classificacao: "Grave" }],
  ])("deve responder 422 em %s sem chamar o service", async (campo, payload) => {
    const res = await call("POST", URL, tokenFor("NUTRICIONISTA", "CLINICA"), payload);

    expect(res.status).toBe(422);
    expect(JSON.stringify(res.body)).toContain(campo);
    expect(db.questionario.findFirst).not.toHaveBeenCalled();
    expect(db.regraInterpretacao.create).not.toHaveBeenCalled();
  });
});
