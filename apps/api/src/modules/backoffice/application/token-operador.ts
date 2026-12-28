import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "@/config/env";
import { AppError } from "@/shared/middlewares/errorHandler";

/**
 * Token do operador da plataforma (regra 05 §5). Não se mistura com o das clínicas
 * (`auth/application/sessao.ts`): tem segredo próprio, `aud: "backoffice"` e
 * `typ: "operador"`, e cada lado recusa o token do outro mesmo se os segredos forem iguais.
 *
 * Não há refresh token nem registro no Redis: a sessão dura `JWT_BACKOFFICE_EXPIRES_IN`. Para
 * cortá-la antes, o token leva a `versaoSessao` do operador, que sobe ao trocar a senha e ao
 * desativar: o `operadorMiddleware` recusa o token de outra versão.
 */
const AUDIENCIA = "backoffice";
const TIPO = "operador";
const ALGORITMO = "HS256";

interface ClaimsOperador {
  operadorId: string;
  /** `OperadorPlataforma.versaoSessao` no login. */
  versao: number;
}

export function emitirTokenOperador({ id, versaoSessao }: { id: string; versaoSessao: number }): string {
  const claims: ClaimsOperador = { operadorId: id, versao: versaoSessao };
  return jwt.sign({ ...claims, typ: TIPO }, env.JWT_BACKOFFICE_SECRET, {
    algorithm: ALGORITMO,
    audience: AUDIENCIA,
    expiresIn: env.JWT_BACKOFFICE_EXPIRES_IN,
    jwtid: randomUUID(),
  });
}

/**
 * Confere assinatura, validade e tipo, ou lança 401. Não vai ao banco: comparar a `versao` com a
 * do operador cabe ao `operadorMiddleware`.
 */
export function verificarTokenOperador(token: string): ClaimsOperador {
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
    claims.operadorId === "" ||
    typeof claims.versao !== "number"
  ) {
    throw new AppError("Token inválido ou expirado", 401);
  }
  return { operadorId: claims.operadorId, versao: claims.versao };
}
