import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "express-async-errors";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { prisma } from "@/shared/providers/prisma";
import { errorHandler } from "@/shared/middlewares/errorHandler";
import { emitirSessao } from "@/modules/auth/application/sessao";
import { backofficeRoutes } from "@/modules/backoffice/infra/backoffice.routes";
import * as auditoria from "@/modules/backoffice/infra/auditoria";
import { emitirTokenOperador } from "@/modules/backoffice/application/token-operador";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { clinicaRoutes } from "@/modules/clinica/infra/clinica.routes";
import { atualizarDadosClinica, transferirPropriedade } from "@/modules/clinica/infra/clinica.service";
import { excluirUsuario } from "@/modules/usuarios/infra/usuarios.service";
import { criarClinicaGratuita, emailUnico, gerarCpf, sinal, terminaEm } from "./fixtures";

/**
 * SAASN-251: ações do operador sobre a clínica, por HTTP e contra o banco real. Prova o que o
 * mock não prova: as constraints de `clinica_usuario`, o rollback com a auditoria e o corte de
 * acesso na requisição seguinte. A suíte não tem Redis: a sessão fica em memória.
 */
const redis = vi.hoisted(() => new Map<string, string>());
vi.mock("@/shared/providers/redis", async (original) => ({
  ...(await original<typeof import("@/shared/providers/redis")>()),
  redisGet: async (chave: string) => redis.get(chave) ?? null,
  redisSet: async (chave: string, valor: string) => void redis.set(chave, valor),
  redisDel: async (chave: string) => void redis.delete(chave),
}));
vi.mock("@/shared/providers/socket", () => ({ getIO: () => ({ in: () => ({ disconnectSockets: () => {} }) }) }));

const motivo = "Pedido do suporte";

let server: Server;
let baseUrl: string;
let operadorId: string;
let token: string;
let clinicaId: string;
let proprietarioId: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/backoffice", backofficeRoutes);
  app.use("/api/clinica", clinicaRoutes);
  app.use(errorHandler);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  ({ id: operadorId } = await criarOperador({
    nome: "Operador",
    email: emailUnico("clinicas-acoes"),
    senha: "senha-de-integracao",
  }));
  token = emitirTokenOperador({ id: operadorId, versaoSessao: 0 });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  ({ clinicaId, proprietarioId } = await criarClinicaGratuita());
});

async function chamar(method: string, caminho: string, bearer: string, corpo?: unknown) {
  const resposta = await fetch(`${baseUrl}${caminho}`, {
    method,
    headers: { Authorization: `Bearer ${bearer}`, "Content-Type": "application/json" },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: resposta.status, body: (await resposta.json()) as any };
}

const situacaoDaClinica = (ativa: boolean) =>
  chamar("PATCH", `/backoffice/clinicas/${clinicaId}/situacao`, token, { ativa, motivo });
const situacaoDoVinculo = (usuarioId: string, status: "ATIVO" | "INATIVO") =>
  chamar("PATCH", `/backoffice/clinicas/${clinicaId}/usuarios/${usuarioId}/situacao`, token, { status, motivo });
const transferir = (destinoUsuarioId: string) =>
  chamar("POST", `/backoffice/clinicas/${clinicaId}/transferir-propriedade`, token, { destinoUsuarioId, motivo });

/** Pessoa com vínculo ATIVO na clínica do teste. */
async function criarMembro(perfil: "ADMIN" | "NUTRICIONISTA" | "SECRETARIA"): Promise<string> {
  const { id } = await prisma.usuario.create({
    data: {
      nome: "Membro integração",
      email: emailUnico("membro"),
      cpf: gerarCpf(),
      senha: "hash-irrelevante",
      vinculos: { create: { clinicaId, perfil, status: "ATIVO" } },
    },
    select: { id: true },
  });
  return id;
}

const lerVinculo = (usuarioId: string) =>
  prisma.clinicaUsuario.findUniqueOrThrow({ where: { clinicaId_usuarioId: { clinicaId, usuarioId } } });

const lerAuditoria = (alvoId: string) =>
  prisma.backofficeAuditLog.findMany({ where: { alvoId, operadorId }, orderBy: { criadoEm: "asc" } });

describe("suspensão da clínica pelo operador", () => {
  it("deve cortar o acesso na requisição seguinte e devolvê-lo ao reativar, com auditoria", async () => {
    const { accessToken } = await emitirSessao(proprietarioId, clinicaId);
    expect((await chamar("GET", "/clinica", accessToken)).status).toBe(200);

    expect((await situacaoDaClinica(false)).status).toBe(200);
    expect(await chamar("GET", "/clinica", accessToken)).toMatchObject({
      status: 403,
      body: { codigo: "VINCULO_INATIVO" },
    });

    expect((await situacaoDaClinica(false)).status).toBe(409);
    expect((await situacaoDaClinica(true)).status).toBe(200);
    expect((await chamar("GET", "/clinica", accessToken)).status).toBe(200);

    const registros = await lerAuditoria(clinicaId);
    expect(registros.map((r) => r.acao)).toEqual(["SUSPENDER_CLINICA", "REATIVAR_CLINICA"]);
    expect(registros[0]!.detalhesJson).toEqual({ motivo, antes: { ativa: true }, depois: { ativa: false } });
  });
});

describe("gravação que esperava a trava durante a suspensão (revisão do PR #79)", () => {
  it.each([
    ["dados da clínica", () => atualizarDadosClinica(clinicaId, proprietarioId, { nome: "Depois da suspensão" })],
    ["exclusão de usuário", (membroId: string) => excluirUsuario(membroId, clinicaId, { usuarioId: proprietarioId })],
    ["transferência pelo dono", (membroId: string) => transferirPropriedade(clinicaId, proprietarioId, membroId)],
  ])("deve recusar com 403 VINCULO_INATIVO: %s", async (_caso, gravar) => {
    const membroId = await criarMembro("NUTRICIONISTA");
    const [travada, soltar] = [sinal(), sinal()];
    const suspensao = prisma.$transaction(async (tx) => {
      await tx.clinica.update({ where: { id: clinicaId }, data: { ativa: false } });
      travada.liberar();
      await soltar.promessa;
    });
    await travada.promessa;

    const gravacao = gravar(membroId).then(
      () => "gravou",
      (erro: unknown) => erro,
    );
    try {
      expect(await terminaEm(gravacao, 300)).toBe(false);
    } finally {
      soltar.liberar();
      await suspensao;
    }

    expect(await gravacao).toMatchObject({ statusCode: 403, codigo: "VINCULO_INATIVO" });
    expect(await lerVinculo(membroId)).toMatchObject({ status: "ATIVO", perfil: "NUTRICIONISTA" });
  });
});

describe("vínculos geridos pelo operador", () => {
  it("deve inativar com motivo e data, e reativar limpando os dois", async () => {
    const usuarioId = await criarMembro("SECRETARIA");

    expect((await situacaoDoVinculo(usuarioId, "INATIVO")).status).toBe(200);
    expect(await lerVinculo(usuarioId)).toMatchObject({
      status: "INATIVO",
      motivoInativacao: "MANUAL",
      inativadoEm: expect.any(Date),
    });

    expect((await situacaoDoVinculo(usuarioId, "ATIVO")).status).toBe(200);
    const vinculo = await lerVinculo(usuarioId);
    expect(vinculo).toMatchObject({ status: "ATIVO", motivoInativacao: null, inativadoEm: null });
    expect((await lerAuditoria(vinculo.id)).map((r) => r.acao)).toEqual(["INATIVAR_VINCULO", "REATIVAR_VINCULO"]);
  });

  it("deve responder 402 ao reativar sem vaga e deixar o vínculo INATIVO", async () => {
    // Gratuito: uma secretária. A segunda ocupa a vaga de quem saiu.
    const usuarioId = await criarMembro("SECRETARIA");
    await situacaoDoVinculo(usuarioId, "INATIVO");
    await criarMembro("SECRETARIA");

    expect(await situacaoDoVinculo(usuarioId, "ATIVO")).toMatchObject({ status: 402, body: { codigo: "QUOTA_EXCEEDED" } });
    const vinculo = await lerVinculo(usuarioId);
    expect(vinculo.status).toBe("INATIVO");
    expect(await lerAuditoria(vinculo.id)).toHaveLength(1);
  });

  it("deve responder 404 para usuário de outra clínica, sem tocar no vínculo dele", async () => {
    const outra = await criarClinicaGratuita();

    expect((await situacaoDoVinculo(outra.proprietarioId, "INATIVO")).status).toBe(404);
    expect((await transferir(outra.proprietarioId)).status).toBe(404);
    const intacto = await prisma.clinicaUsuario.findFirstOrThrow({ where: { clinicaId: outra.clinicaId } });
    expect(intacto).toMatchObject({ usuarioId: outra.proprietarioId, perfil: "PROPRIETARIO", status: "ATIVO" });
  });
});

describe("transferência de propriedade pelo operador", () => {
  it("deve transferir com a clínica suspensa", async () => {
    const destinoId = await criarMembro("NUTRICIONISTA");
    await situacaoDaClinica(false);

    expect(await transferir(destinoId)).toMatchObject({
      status: 200,
      body: { data: { proprietarioId: destinoId, proprietarioAnteriorId: proprietarioId } },
    });
    expect((await lerVinculo(destinoId)).perfil).toBe("PROPRIETARIO");
    expect((await lerVinculo(proprietarioId)).perfil).toBe("ADMIN");
    expect((await transferir(destinoId)).status).toBe(409);
    expect((await lerAuditoria(clinicaId)).map((r) => r.acao)).toEqual(["SUSPENDER_CLINICA", "TRANSFERIR_PROPRIEDADE"]);
  });
});

describe("auditoria na mesma transação", () => {
  it("deve desfazer as três ações quando a auditoria falhar", async () => {
    const usuarioId = await criarMembro("NUTRICIONISTA");
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(auditoria, "registrarAuditoria").mockRejectedValue(new Error("auditoria fora"));

    for (const acao of [
      () => situacaoDaClinica(false),
      () => situacaoDoVinculo(usuarioId, "INATIVO"),
      () => transferir(usuarioId),
    ]) {
      expect((await acao()).status).toBe(500);
    }

    expect((await prisma.clinica.findUniqueOrThrow({ where: { id: clinicaId } })).ativa).toBe(true);
    expect(await lerVinculo(usuarioId)).toMatchObject({ status: "ATIVO", perfil: "NUTRICIONISTA" });
    expect((await lerVinculo(proprietarioId)).perfil).toBe("PROPRIETARIO");
  });
});
