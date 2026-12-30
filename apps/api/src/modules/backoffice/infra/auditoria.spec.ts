import { describe, it, expect } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import type { Prisma } from "@/shared/providers/prisma";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { registrarAuditoria } from "./auditoria";

const base = { operadorId: "op-1", acao: ACOES_BACKOFFICE.LOGIN, alvoTipo: "Clinica" } as const;

/** Grava por um `tx` próprio e devolve o `data` do create. */
async function gravar(dados: Partial<Parameters<typeof registrarAuditoria>[1]> = {}) {
  const tx = mockDeep<Prisma.TransactionClient>();
  await registrarAuditoria(tx, { ...base, ...dados });
  expect(tx.backofficeAuditLog.create).toHaveBeenCalledTimes(1);
  return tx.backofficeAuditLog.create.mock.calls[0][0].data;
}

describe("registrarAuditoria (SAASN-239)", () => {
  it("deve gravar pelo tx recebido, nunca pelo prisma global", async () => {
    const data = await gravar({ alvoId: "clinica-1", detalhes: { motivo: "pedido" }, ip: "203.0.113.7" });

    expect(data).toEqual({
      operadorId: "op-1",
      acao: "LOGIN",
      alvoTipo: "Clinica",
      alvoId: "clinica-1",
      detalhesJson: { motivo: "pedido" },
      ip: "203.0.113.7",
    });
    expect(prismaMock.backofficeAuditLog.create).not.toHaveBeenCalled();
  });

  it("deve aceitar auditoria sem alvoId, detalhes e ip", async () => {
    expect(await gravar()).toEqual({ ...base });
  });

  it("deve retirar dos detalhes as chaves de senha, token e hash, em qualquer nível e sem diferenciar maiúsculas", async () => {
    const data = await gravar({
      detalhes: {
        senha: "x",
        novaSenha: "x",
        SENHA_ANTIGA: "x",
        token: "x",
        accessToken: "x",
        hash: "x",
        Hash: "x",
        passwordHash: "x",
        hash_antigo: "x",
        nome: "Clínica",
        antes: { senhaHash: "x", valor: 1 },
        itens: [{ refresh_token: "x", id: "a" }, "texto"],
      },
    });

    expect(data.detalhesJson).toEqual({
      nome: "Clínica",
      antes: { valor: 1 },
      itens: [{ id: "a" }, "texto"],
    });
  });

  it("deve manter valores nulos e chaves que não são segredo, sem alterar o objeto recebido", async () => {
    const detalhes = { validoAte: null, quantidade: 0, senha: "x" };

    const data = await gravar({ detalhes });

    expect(data.detalhesJson).toEqual({ validoAte: null, quantidade: 0 });
    expect(detalhes).toEqual({ validoAte: null, quantidade: 0, senha: "x" });
  });
});
