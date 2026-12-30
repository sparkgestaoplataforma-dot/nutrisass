import { describe, it, expect, beforeEach } from "vitest";
import bcrypt from "bcryptjs";
import { ZodError } from "zod";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { criarOperador, desativarOperador, reativarOperador, redefinirSenhaOperador } from "./operadores.service";

const SENHA = "senha-bem-comprida-1";
const operador = {
  id: "op-1",
  nome: "Ana Operadora",
  email: "ana@nutrisaas.test",
  ativo: true,
  criadoEm: new Date("2026-12-28T12:00:00Z"),
};

/** Nenhuma leitura ou escrita do service pode trazer o hash de volta. */
function esperarSelectSemSenha(chamada: { select?: object | null } | undefined) {
  expect(chamada?.select).toBeDefined();
  expect(chamada?.select).not.toHaveProperty("senha");
}

describe("operadores.service (SAASN-238)", () => {
  beforeEach(() => {
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue(null);
    prismaMock.operadorPlataforma.create.mockResolvedValue(operador as never);
    prismaMock.operadorPlataforma.update.mockResolvedValue(operador as never);
  });

  describe("criarOperador", () => {
    it("deve criar o operador com a senha em hash bcrypt de custo 12, nunca em texto puro", async () => {
      await criarOperador({ nome: "Ana Operadora", email: "ana@nutrisaas.test", senha: SENHA });

      const { data } = prismaMock.operadorPlataforma.create.mock.calls[0][0];
      expect(data.senha).not.toContain(SENHA);
      expect(bcrypt.getRounds(data.senha)).toBe(12);
      expect(await bcrypt.compare(SENHA, data.senha)).toBe(true);
    });

    it("deve normalizar o nome e o e-mail antes de procurar e de gravar", async () => {
      await criarOperador({ nome: "  Ana Operadora ", email: "  ANA@NutriSaaS.test ", senha: SENHA });

      expect(prismaMock.operadorPlataforma.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@nutrisaas.test" });
      expect(prismaMock.operadorPlataforma.create.mock.calls[0][0].data).toMatchObject({
        nome: "Ana Operadora",
        email: "ana@nutrisaas.test",
      });
    });

    it("deve recusar e-mail já cadastrado com 409, sem gravar", async () => {
      prismaMock.operadorPlataforma.findUnique.mockResolvedValue(operador as never);

      await expect(criarOperador({ nome: "Ana", email: operador.email, senha: SENHA })).rejects.toMatchObject({
        statusCode: 409,
      });
      expect(prismaMock.operadorPlataforma.create).not.toHaveBeenCalled();
    });

    it("deve responder 409 quando o mesmo e-mail é criado ao mesmo tempo (P2002)", async () => {
      prismaMock.operadorPlataforma.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));

      await expect(criarOperador({ nome: "Ana", email: operador.email, senha: SENHA })).rejects.toMatchObject({
        statusCode: 409,
      });
    });

    it.each([
      ["senha com menos de 12 caracteres", { nome: "Ana", email: "ana@nutrisaas.test", senha: "12345678901" }],
      ["senha acima dos 72 bytes que o bcrypt lê", { nome: "Ana", email: "ana@nutrisaas.test", senha: "ã".repeat(37) }],
      ["e-mail inválido", { nome: "Ana", email: "ana", senha: SENHA }],
      ["nome vazio", { nome: "   ", email: "ana@nutrisaas.test", senha: SENHA }],
    ])("deve recusar %s, sem tocar no banco", async (_caso, dados) => {
      await expect(criarOperador(dados)).rejects.toBeInstanceOf(ZodError);
      expect(prismaMock.operadorPlataforma.findUnique).not.toHaveBeenCalled();
      expect(prismaMock.operadorPlataforma.create).not.toHaveBeenCalled();
    });
  });

  describe("redefinirSenhaOperador", () => {
    it("deve gravar o hash novo e invalidar os tokens já emitidos, sem mexer em mais nada", async () => {
      prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ id: "op-1" } as never);

      await redefinirSenhaOperador(" ANA@nutrisaas.test ", SENHA);

      expect(prismaMock.operadorPlataforma.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@nutrisaas.test" });
      const { where, data } = prismaMock.operadorPlataforma.update.mock.calls[0][0];
      expect(where).toEqual({ id: "op-1" });
      expect(data).toEqual({ senha: expect.any(String), versaoSessao: { increment: 1 } });
      expect(bcrypt.getRounds(data.senha as string)).toBe(12);
      expect(await bcrypt.compare(SENHA, data.senha as string)).toBe(true);
    });

    it("deve responder 404 para e-mail desconhecido, sem gravar", async () => {
      await expect(redefinirSenhaOperador("ninguem@nutrisaas.test", SENHA)).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.operadorPlataforma.update).not.toHaveBeenCalled();
    });

    it("deve recusar senha com menos de 12 caracteres", async () => {
      await expect(redefinirSenhaOperador(operador.email, "curta")).rejects.toBeInstanceOf(ZodError);
      expect(prismaMock.operadorPlataforma.update).not.toHaveBeenCalled();
    });
  });

  describe("desativarOperador", () => {
    it("deve marcar ativo = false e invalidar os tokens já emitidos, sem apagar", async () => {
      prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ id: "op-1" } as never);

      await desativarOperador(" ANA@nutrisaas.test ");

      const { where, data } = prismaMock.operadorPlataforma.update.mock.calls[0][0];
      expect(where).toEqual({ id: "op-1" });
      // Sem isto, reativar dentro da validade do token devolveria o acesso a um token vazado.
      expect(data).toEqual({ ativo: false, versaoSessao: { increment: 1 } });
      expect(prismaMock.operadorPlataforma.delete).not.toHaveBeenCalled();
      expect(prismaMock.operadorPlataforma.deleteMany).not.toHaveBeenCalled();
    });

    it("deve responder 404 para e-mail desconhecido", async () => {
      await expect(desativarOperador("ninguem@nutrisaas.test")).rejects.toMatchObject({ statusCode: 404 });
    });
  });

  describe("reativarOperador", () => {
    it("deve marcar ativo = true, sem mexer na senha", async () => {
      prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ id: "op-1" } as never);

      await reativarOperador(" ANA@nutrisaas.test ");

      expect(prismaMock.operadorPlataforma.findUnique.mock.calls[0][0].where).toEqual({ email: "ana@nutrisaas.test" });
      const { where, data } = prismaMock.operadorPlataforma.update.mock.calls[0][0];
      expect(where).toEqual({ id: "op-1" });
      expect(data).toEqual({ ativo: true });
    });

    it("deve responder 404 para e-mail desconhecido", async () => {
      await expect(reativarOperador("ninguem@nutrisaas.test")).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.operadorPlataforma.update).not.toHaveBeenCalled();
    });
  });

  it("não deve ler nem devolver o hash da senha em nenhuma operação", async () => {
    await criarOperador({ nome: "Ana", email: operador.email, senha: SENHA });
    prismaMock.operadorPlataforma.findUnique.mockResolvedValue({ id: "op-1" } as never);
    await redefinirSenhaOperador(operador.email, SENHA);
    await desativarOperador(operador.email);
    await reativarOperador(operador.email);

    for (const [args] of prismaMock.operadorPlataforma.findUnique.mock.calls) esperarSelectSemSenha(args);
    for (const [args] of prismaMock.operadorPlataforma.create.mock.calls) esperarSelectSemSenha(args);
    for (const [args] of prismaMock.operadorPlataforma.update.mock.calls) esperarSelectSemSenha(args);
  });
});
