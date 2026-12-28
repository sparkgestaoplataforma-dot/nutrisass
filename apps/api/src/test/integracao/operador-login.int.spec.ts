import { afterAll, describe, expect, it, vi } from "vitest";
import type { Request, Response } from "express";
import { prisma } from "@/shared/providers/prisma";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import { loginOperadorUseCase } from "@/modules/backoffice/application/login-operador.usecase";
import {
  criarOperador,
  desativarOperador,
  reativarOperador,
  redefinirSenhaOperador,
} from "@/modules/backoffice/infra/operadores.service";
import { emailUnico } from "./fixtures";

/** SAASN-239: o que o CLI muda no operador vale para os tokens que o painel já emitiu. */

const SENHA = "senha-de-integracao";
const SENHA_NOVA = "senha-de-integracao-nova";

afterAll(async () => {
  await prisma.$disconnect();
});

async function novoOperador() {
  const { id, email } = await criarOperador({ nome: "Operador", email: emailUnico("login"), senha: SENHA });
  const entrar = async (senha = SENHA) => (await loginOperadorUseCase({ email, senha }, "203.0.113.7")).accessToken;
  return { id, email, entrar };
}

/** 200 quando o painel aceita o token; senão, o status do erro. */
async function statusNoPainel(token: string): Promise<number> {
  const req = { headers: { authorization: `Bearer ${token}` } } as Request;
  return operadorMiddleware(req, {} as Response, vi.fn()).then(
    () => 200,
    (err) => err.statusCode,
  );
}

describe("sessão do operador no banco", () => {
  it("o login deve gravar a auditoria com o IP e abrir o painel", async () => {
    const { id, entrar } = await novoOperador();

    expect(await statusNoPainel(await entrar())).toBe(200);
    await expect(prisma.backofficeAuditLog.findMany({ where: { operadorId: id } })).resolves.toMatchObject([
      { acao: "LOGIN", alvoTipo: "OperadorPlataforma", alvoId: id, ip: "203.0.113.7", detalhesJson: null },
    ]);
  });

  it("trocar a senha deve derrubar o token antigo e aceitar o do login novo", async () => {
    const { email, entrar } = await novoOperador();
    const antigo = await entrar();

    await redefinirSenhaOperador(email, SENHA_NOVA);

    expect(await statusNoPainel(antigo)).toBe(401);
    expect(await statusNoPainel(await entrar(SENHA_NOVA))).toBe(200);
  });

  it("desativar deve derrubar o token, que não volta a valer ao reativar", async () => {
    const { email, entrar } = await novoOperador();
    const antigo = await entrar();

    await desativarOperador(email);
    expect(await statusNoPainel(antigo)).toBe(401);

    await reativarOperador(email);
    expect(await statusNoPainel(antigo)).toBe(401);
    expect(await statusNoPainel(await entrar())).toBe(200);
  });
});
