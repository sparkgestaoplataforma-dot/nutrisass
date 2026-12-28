import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { AppError } from "@/shared/middlewares/errorHandler";

/**
 * Token do operador da plataforma (regra 05 §5). Não se mistura com o das clínicas
 * (`auth/application/sessao.ts`): tem segredo próprio, `aud: "backoffice"` e
 * `typ: "operador"`, e cada lado recusa o token do outro mesmo se os segredos forem iguais.
 *
 * Não há refresh token nem registro no Redis: a sessão dura `JWT_BACKOFFICE_EXPIRES_IN`, e o
 * corte imediato é desativar o operador (o `operadorMiddleware` relê `ativo` a cada requisição).
 */
const AUDIENCIA = "backoffice";
const TIPO = "operador";
const ALGORITMO = "HS256";

export function emitirTokenOperador(operadorId: string): string {
  return jwt.sign({ operadorId, typ: TIPO }, env.JWT_BACKOFFICE_SECRET, {
    algorithm: ALGORITMO,
    audience: AUDIENCIA,
    expiresIn: env.JWT_BACKOFFICE_EXPIRES_IN,
    jwtid: randomUUID(),
  });
}

/** Devolve o id do operador, ou lança 401 se o token não for de operador ou não valer mais. */
export function verificarTokenOperador(token: string): string {
  let claims: string | jwt.JwtPayload;
  try {
    claims = jwt.verify(token, env.JWT_BACKOFFICE_SECRET, { audience: AUDIENCIA, algorithms: [ALGORITMO] });
  } catch {
    throw new AppError("Token inválido ou expirado", 401);
  }

  if (
    typeof claims === "string" ||
    claims.typ !== TIPO ||
    typeof claims.operadorId !== "string" ||
    claims.operadorId === ""
  ) {
    throw new AppError("Token inválido ou expirado", 401);
  }
  return claims.operadorId;
}
