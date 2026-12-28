import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import bcrypt from "bcryptjs";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { CUSTO_BCRYPT } from "@/modules/backoffice/infra/operadores.service";
import { HASH_SEM_OPERADOR, loginOperadorUseCase } from "./login-operador.usecase";
import { verificarTokenOperador } from "./token-operador";

const SENHA = "senha-bem-comprida-1";
const IP = "203.0.113.7";
let hash: string;

beforeAll(async () => {
  hash = await bcrypt.hash(SENHA, 4);
});

const registro = () => ({ id: "op-1", nome: "Ana Operadora", email: "ana@nutrisaas.test", senha: hash, ativo: true, versaoSessao: 3 });

describe("loginOperadorUseCase (SAASN-239)", () => {
  beforeEach(() => {
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(registro() as never);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("deve devolver o token com a versão da sessão e os dados do operador, sem hash nem ativo", async () => {
    const sessao = await loginOperadorUseCase({ email: "ana@nutrisaas.test", senha: SENHA }, IP);

    expect(sessao).toEqual({
      accessToken: expect.any(String),
      operador: { id: "op-1", nome: "Ana Operadora", email: "ana@nutrisaas.test" },
    });
    expect(verificarTokenOperador(sessao.accessToken)).toEqual({ operadorId: "op-1", versao: 3 });
  });

  it("deve auditar o LOGIN com o IP", async () => {
    await loginOperadorUseCase({ email: "ana@nutrisaas.test", senha: SENHA }, IP);

    expect(prismaMock.backofficeAuditLog.create).toHaveBeenCalledTimes(1);
    expect(prismaMock.backofficeAuditLog.create.mock.calls[0][0].data).toMatchObject({
      operadorId: "op-1",
      acao: "LOGIN",
      alvoTipo: "OperadorPlataforma",
      alvoId: "op-1",
      ip: IP,
    });
  });

  it("não deve entregar o token quando a auditoria falha", async () => {
    prismaMock.backofficeAuditLog.create.mockRejectedValue(new Error("banco fora"));

    await expect(loginOperadorUseCase({ email: "ana@nutrisaas.test", senha: SENHA }, IP)).rejects.toThrow("banco fora");
  });

  it("deve procurar pelo e-mail normalizado, como o CLI grava", async () => {
    await loginOperadorUseCase({ email: "ANA@NutriSaaS.test", senha: SENHA }, IP);

    expect(prismaMock.operadorPlataforma.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@nutrisaas.test" });
  });

  it.each([
    ["e-mail desconhecido", () => null, SENHA],
    ["senha errada", registro, "senha-errada-qualquer"],
    ["operador inativo com a senha certa", () => ({ ...registro(), ativo: false }), SENHA],
  ])("deve responder o mesmo 401 para %s, sem auditar", async (_caso, operador, senha) => {
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(operador() as never);

    const erro = await loginOperadorUseCase({ email: "ana@nutrisaas.test", senha }, IP).catch((e) => e);

    expect({ status: erro.statusCode, mensagem: erro.message, codigo: erro.codigo }).toEqual({
      status: 401,
      mensagem: "Credenciais inválidas",
      codigo: undefined,
    });
    expect(prismaMock.backofficeAuditLog.create).not.toHaveBeenCalled();
  });

  it("deve comparar a senha também quando o e-mail não existe e quando o operador está inativo", async () => {
    const compare = vi.spyOn(bcrypt, "compare");

    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(null);
    await loginOperadorUseCase({ email: "ninguem@nutrisaas.test", senha: SENHA }, IP).catch(() => {});
    expect(compare).toHaveBeenLastCalledWith(SENHA, HASH_SEM_OPERADOR);

    prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ ...registro(), ativo: false } as never);
    await loginOperadorUseCase({ email: "ana@nutrisaas.test", senha: SENHA }, IP).catch(() => {});
    expect(compare).toHaveBeenLastCalledWith(SENHA, hash);
  });

  it("o hash fixo deve ter o mesmo custo dos hashes reais (senão o tempo revela o e-mail)", () => {
    expect(bcrypt.getRounds(HASH_SEM_OPERADOR)).toBe(CUSTO_BCRYPT);
  });
});
