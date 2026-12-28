import { describe, it, expect } from "vitest";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { emitirTokenOperador, verificarTokenOperador } from "./token-operador";

const OPERADOR = { id: "op-1", versaoSessao: 3 };
const claims = { operadorId: "op-1", versao: 3, typ: "operador" };
const assinar = (payload: object, opcoes: jwt.SignOptions = {}, segredo = env.JWT_BACKOFFICE_SECRET) =>
  jwt.sign(payload, segredo, { audience: "backoffice", expiresIn: "8h", ...opcoes });

/** `none` (sem assinatura): o `jwt.sign` não gera um com segredo, então é montado à mão. */
function tokenSemAssinatura() {
  const parte = (valor: object) => Buffer.from(JSON.stringify(valor)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${parte({ alg: "none", typ: "JWT" })}.${parte({ ...claims, aud: "backoffice", exp })}.`;
}

describe("token do operador (SAASN-239)", () => {
  it("deve emitir com aud backoffice, typ operador, HS256, jti próprio e a validade do env", () => {
    const token = emitirTokenOperador(OPERADOR);
    const { header, payload } = jwt.verify(token, env.JWT_BACKOFFICE_SECRET, { complete: true });
    const { iat, exp, ...resto } = payload as jwt.JwtPayload;

    expect(header.alg).toBe("HS256");
    expect(resto).toEqual({ ...claims, aud: "backoffice", jti: expect.any(String) });
    expect(exp! - iat!).toBe(8 * 60 * 60);
    expect((jwt.decode(emitirTokenOperador(OPERADOR)) as jwt.JwtPayload).jti).not.toBe(resto.jti);
  });

  it("deve devolver o id do operador e a versão da sessão de um token válido", () => {
    expect(verificarTokenOperador(emitirTokenOperador(OPERADOR))).toEqual({ operadorId: "op-1", versao: 3 });
  });

  it.each([
    ["texto que não é um JWT", "abc"],
    ["assinado com o segredo das clínicas", assinar(claims, {}, env.JWT_SECRET)],
    ["sem aud", jwt.sign(claims, env.JWT_BACKOFFICE_SECRET)],
    ["com outra aud", assinar(claims, { audience: "clinica" })],
    ["expirado", assinar(claims, { expiresIn: -1 })],
    ["com typ de clínica", assinar({ ...claims, typ: "access" })],
    ["sem typ", assinar({ operadorId: "op-1", versao: 3 })],
    ["sem operadorId", assinar({ typ: "operador", versao: 3 })],
    ["com operadorId vazio", assinar({ ...claims, operadorId: "" })],
    ["com operadorId que não é string", assinar({ ...claims, operadorId: { not: "" } })],
    ["sem versão da sessão", assinar({ operadorId: "op-1", typ: "operador" })],
    ["com versão que não é número", assinar({ ...claims, versao: "3" })],
    ["com outro algoritmo", assinar(claims, { algorithm: "HS512" })],
    ["sem assinatura (alg none)", tokenSemAssinatura()],
  ])("deve recusar com 401 o token %s", (_caso, token) => {
    expect(() => verificarTokenOperador(token)).toThrow(
      expect.objectContaining({ statusCode: 401, message: "Token inválido ou expirado" }),
    );
  });
});
