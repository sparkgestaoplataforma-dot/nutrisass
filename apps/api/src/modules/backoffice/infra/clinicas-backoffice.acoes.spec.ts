import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/shared/middlewares/errorHandler";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { alterarSituacaoClinica, alterarSituacaoVinculo, transferirPropriedade } from "./clinicas-backoffice.service";

/** Ações do operador sobre a clínica (SAASN-251, F3.3b). */
vi.mock("@/modules/assinaturas/infra/assert-quota", () => ({ assertQuota: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const ALVO = "22222222-2222-4222-8222-222222222222";
const DONO = "33333333-3333-4333-8333-333333333333";
const AUTOR = { operadorId: "op-1", ip: "10.0.0.1" };
const motivo = "Pedido do suporte";
const chave = { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId: ALVO } };

/** `true` quando o callback da transação rejeitou: no banco, tudo seria desfeito. */
let transacaoDesfeita: boolean;

beforeEach(() => {
  vi.mocked(assertQuota).mockReset().mockResolvedValue(undefined);
  transacaoDesfeita = false;
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => Promise<unknown>) => {
    try {
      return await fn(prismaMock);
    } catch (erro) {
      transacaoDesfeita = true;
      throw erro;
    }
  }) as never);
  prismaMock.$queryRaw.mockResolvedValue([{ id: CLINICA }] as never);
});

function auditoria() {
  expect(prismaMock.backofficeAuditLog.create).toHaveBeenCalledOnce();
  return prismaMock.backofficeAuditLog.create.mock.calls[0]![0].data;
}

function nadaGravado() {
  expect(prismaMock.clinica.update).not.toHaveBeenCalled();
  expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
  expect(prismaMock.backofficeAuditLog.create).not.toHaveBeenCalled();
}

describe("alterarSituacaoClinica", () => {
  it.each([
    [false, "SUSPENDER_CLINICA"],
    [true, "REATIVAR_CLINICA"],
  ])("deve gravar ativa=%s e auditar %s, com a clínica travada", async (ativa, acao) => {
    prismaMock.clinica.findUniqueOrThrow.mockResolvedValue({ ativa: !ativa } as never);

    expect(await alterarSituacaoClinica(CLINICA, { ativa, motivo }, AUTOR)).toEqual({ clinicaId: CLINICA, ativa });

    expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.clinica.findUniqueOrThrow.mock.invocationCallOrder[0]!,
    );
    expect(prismaMock.clinica.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: CLINICA }, data: { ativa } }),
    );
    expect(auditoria()).toEqual({
      ...AUTOR,
      acao,
      alvoTipo: "Clinica",
      alvoId: CLINICA,
      detalhesJson: { motivo, antes: { ativa: !ativa }, depois: { ativa } },
    });
  });

  it.each([true, false])("deve responder 409 sem auditar quando ativa já é %s", async (ativa) => {
    prismaMock.clinica.findUniqueOrThrow.mockResolvedValue({ ativa } as never);

    await expect(alterarSituacaoClinica(CLINICA, { ativa, motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve desfazer a mudança se a auditoria falhar", async () => {
    prismaMock.clinica.findUniqueOrThrow.mockResolvedValue({ ativa: true } as never);
    prismaMock.backofficeAuditLog.create.mockRejectedValue(new Error("auditoria fora"));

    await expect(alterarSituacaoClinica(CLINICA, { ativa: false, motivo }, AUTOR)).rejects.toThrow("auditoria fora");
    expect(transacaoDesfeita).toBe(true);
  });

  it("deve responder 404 para clínica inexistente", async () => {
    prismaMock.$queryRaw.mockResolvedValue([] as never);

    await expect(alterarSituacaoClinica(CLINICA, { ativa: false, motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 404 });
    nadaGravado();
  });
});

describe("alterarSituacaoVinculo", () => {
  const INATIVADO_EM = new Date("2026-12-10T12:00:00.000Z");

  function vinculo(perfil: string, status: "ATIVO" | "INATIVO", tipo = "CLINICA") {
    prismaMock.clinicaUsuario.findUnique.mockResolvedValue({
      id: "v-1",
      perfil,
      status,
      motivoInativacao: status === "INATIVO" ? "DOWNGRADE_PLANO" : null,
      inativadoEm: status === "INATIVO" ? INATIVADO_EM : null,
      clinica: { tipo },
    } as never);
  }

  it("deve inativar com motivo MANUAL e a data, e auditar", async () => {
    vinculo("NUTRICIONISTA", "ATIVO");
    const antes = Date.now();

    const resposta = await alterarSituacaoVinculo(CLINICA, ALVO, { status: "INATIVO", motivo }, AUTOR);

    const { where, data } = prismaMock.clinicaUsuario.update.mock.calls[0]![0];
    const inativadoEm = data.inativadoEm as Date;
    expect(where).toEqual(chave);
    expect(data).toEqual({ status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: expect.any(Date) });
    expect(inativadoEm.getTime()).toBeGreaterThanOrEqual(antes);
    expect(resposta).toEqual({
      usuarioId: ALVO,
      perfil: "NUTRICIONISTA",
      status: "INATIVO",
      motivoInativacao: "MANUAL",
      inativadoEm: inativadoEm.toISOString(),
    });
    expect(assertQuota).not.toHaveBeenCalled();
    expect(auditoria()).toEqual({
      ...AUTOR,
      acao: "INATIVAR_VINCULO",
      alvoTipo: "ClinicaUsuario",
      alvoId: "v-1",
      detalhesJson: {
        motivo,
        clinicaId: CLINICA,
        usuarioId: ALVO,
        perfil: "NUTRICIONISTA",
        antes: { status: "ATIVO", motivoInativacao: null, inativadoEm: null },
        depois: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: inativadoEm.toISOString() },
      },
    });
  });

  it.each([
    ["ADMIN", "max_profissionais_clinicos"],
    ["NUTRICIONISTA", "max_profissionais_clinicos"],
    ["SECRETARIA", "max_secretarias"],
  ])("deve reativar %s pela cota %s, limpando motivo e data", async (perfil, cota) => {
    vinculo(perfil, "INATIVO");

    await alterarSituacaoVinculo(CLINICA, ALVO, { status: "ATIVO", motivo }, AUTOR);

    expect(assertQuota).toHaveBeenCalledExactlyOnceWith(prismaMock, CLINICA, cota);
    expect(vi.mocked(assertQuota).mock.invocationCallOrder[0]).toBeLessThan(
      prismaMock.clinicaUsuario.update.mock.invocationCallOrder[0]!,
    );
    expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: chave, data: { status: "ATIVO", motivoInativacao: null, inativadoEm: null } }),
    );
    expect(auditoria()).toMatchObject({
      acao: "REATIVAR_VINCULO",
      detalhesJson: {
        antes: { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO", inativadoEm: INATIVADO_EM.toISOString() },
        depois: { status: "ATIVO", motivoInativacao: null, inativadoEm: null },
      },
    });
  });

  it("deve recusar inativar o proprietário (403)", async () => {
    vinculo("PROPRIETARIO", "ATIVO");

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status: "INATIVO", motivo }, AUTOR)).rejects.toMatchObject({
      statusCode: 403,
      message: expect.stringMatching(/transfira a propriedade antes/i),
    });
    nadaGravado();
  });

  it("deve responder 402 ao reativar sem vaga", async () => {
    vinculo("SECRETARIA", "INATIVO");
    vi.mocked(assertQuota).mockRejectedValue(new AppError("Sem vaga", 402));

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status: "ATIVO", motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 402 });
    nadaGravado();
  });

  it("deve responder 400 ao reativar em clínica AUTONOMO, sem consultar a cota", async () => {
    vinculo("NUTRICIONISTA", "INATIVO", "AUTONOMO");

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status: "ATIVO", motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 400 });
    expect(assertQuota).not.toHaveBeenCalled();
    nadaGravado();
  });

  it("deve responder 404 para usuário de outra clínica, buscando pela chave com clinicaId", async () => {
    prismaMock.clinicaUsuario.findUnique.mockResolvedValue(null);

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status: "INATIVO", motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 404 });
    expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: chave }));
    nadaGravado();
  });

  it.each([
    ["ATIVO", "NUTRICIONISTA"],
    ["INATIVO", "NUTRICIONISTA"],
    ["ATIVO", "PROPRIETARIO"],
  ] as const)("deve responder 409 sem auditar quando já está %s (%s)", async (status, perfil) => {
    vinculo(perfil, status);

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status, motivo }, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve desfazer a mudança se a auditoria falhar", async () => {
    vinculo("SECRETARIA", "ATIVO");
    prismaMock.backofficeAuditLog.create.mockRejectedValue(new Error("auditoria fora"));

    await expect(alterarSituacaoVinculo(CLINICA, ALVO, { status: "INATIVO", motivo }, AUTOR)).rejects.toThrow("auditoria fora");
    expect(transacaoDesfeita).toBe(true);
  });
});

describe("transferirPropriedade", () => {
  const pedido = { destinoUsuarioId: ALVO, motivo };

  function vinculos(destino: { perfil: string; status: string } | null, donoId: string | null = DONO) {
    prismaMock.clinicaUsuario.findFirst.mockResolvedValue((donoId && { usuarioId: donoId }) as never);
    prismaMock.clinicaUsuario.findUnique.mockResolvedValue(destino as never);
  }

  it("deve rebaixar o dono a ADMIN antes de promover o destino, e auditar", async () => {
    vinculos({ perfil: "NUTRICIONISTA", status: "ATIVO" });

    expect(await transferirPropriedade(CLINICA, pedido, AUTOR)).toEqual({ proprietarioId: ALVO, proprietarioAnteriorId: DONO });

    expect(prismaMock.clinicaUsuario.update.mock.calls.map(([args]) => args)).toEqual([
      { where: { clinicaId_usuarioId: { clinicaId: CLINICA, usuarioId: DONO } }, data: { perfil: "ADMIN" } },
      { where: chave, data: { perfil: "PROPRIETARIO" } },
    ]);
    expect(auditoria()).toEqual({
      ...AUTOR,
      acao: "TRANSFERIR_PROPRIEDADE",
      alvoTipo: "Clinica",
      alvoId: CLINICA,
      detalhesJson: {
        motivo,
        antes: { proprietarioId: DONO, perfilDoDestino: "NUTRICIONISTA" },
        depois: { proprietarioId: ALVO, perfilDoAntigoProprietario: "ADMIN" },
      },
    });
  });

  it.each([
    ["SECRETARIA", { perfil: "SECRETARIA", status: "ATIVO" }, 400],
    ["inativo", { perfil: "ADMIN", status: "INATIVO" }, 404],
    ["de outra clínica", null, 404],
  ])("deve recusar o destino %s", async (_caso, destino, statusCode) => {
    vinculos(destino);

    await expect(transferirPropriedade(CLINICA, pedido, AUTOR)).rejects.toMatchObject({ statusCode });
    nadaGravado();
  });

  it("deve responder 409 sem auditar quando o destino já é o proprietário", async () => {
    vinculos({ perfil: "PROPRIETARIO", status: "ATIVO" }, ALVO);

    await expect(transferirPropriedade(CLINICA, pedido, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve responder 409 quando a clínica não tem proprietário", async () => {
    vinculos({ perfil: "ADMIN", status: "ATIVO" }, null);

    await expect(transferirPropriedade(CLINICA, pedido, AUTOR)).rejects.toMatchObject({ statusCode: 409 });
    nadaGravado();
  });

  it("deve desfazer a troca se a auditoria falhar", async () => {
    vinculos({ perfil: "ADMIN", status: "ATIVO" });
    prismaMock.backofficeAuditLog.create.mockRejectedValue(new Error("auditoria fora"));

    await expect(transferirPropriedade(CLINICA, pedido, AUTOR)).rejects.toThrow("auditoria fora");
    expect(transacaoDesfeita).toBe(true);
  });
});
