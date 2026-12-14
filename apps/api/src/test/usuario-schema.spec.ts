import { describe, it, expect } from "vitest";
import { createUsuarioSchema, updateUsuarioSchema } from "@nutricao/shared";

/**
 * O perfil PROPRIETARIO só nasce no onboarding, na criação de clínica e na
 * transferência de propriedade (SAASN-200): as rotas de gestão de usuários recusam
 * o valor no payload com 422 (validação Zod).
 */
describe("schemas de gestão de usuários: perfil PROPRIETARIO", () => {
  const novoUsuario = {
    nome: "Ana",
    email: "ana@nutri.com",
    cpf: "529.982.247-25",
    senha: "segredo123",
  };

  it("deve recusar PROPRIETARIO no payload de criar usuário", () => {
    expect(createUsuarioSchema.safeParse({ ...novoUsuario, perfil: "PROPRIETARIO" }).success).toBe(false);
  });

  it("deve recusar PROPRIETARIO no payload de editar usuário", () => {
    expect(updateUsuarioSchema.safeParse({ perfil: "PROPRIETARIO" }).success).toBe(false);
  });

  it.each(["ADMIN", "NUTRICIONISTA", "SECRETARIA"])("continua aceitando %s", (perfil) => {
    expect(createUsuarioSchema.safeParse({ ...novoUsuario, perfil }).success).toBe(true);
    expect(updateUsuarioSchema.safeParse({ perfil }).success).toBe(true);
  });
});
