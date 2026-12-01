import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import type { AuthTokens } from "@nutricao/shared";
import { env } from "@/config/env";
import { AppError } from "@/shared/middlewares/errorHandler";
import { redisDel, redisGet, redisSet } from "@/shared/providers/redis";

/**
 * Sessão = identidade global + identificador de sessão (`sid`) + clínica ativa.
 *
 * A sessão tem duas fases:
 * - `clinicaId: null`: aberta pelo login. Autentica a identidade, mas não dá acesso
 *   a dados de nenhuma clínica — serve apenas para listar e escolher a clínica.
 * - `clinicaId` preenchido: definido em `selecionarClinicaUseCase` depois de validar o
 *   vínculo. `sairDaClinicaUseCase` volta para a primeira fase na MESMA sessão.
 *
 * O JWT carrega apenas identificadores. Perfil e tipo da clínica NÃO viajam no
 * token: são resolvidos pelo `authMiddleware` a partir do vínculo ATIVO a cada
 * requisição, para que inativação/alteração de vínculo valha imediatamente.
 *
 * Cada sessão (dispositivo/login) tem seu próprio refresh token em
 * `refresh:<userId>:<sid>`, permitindo várias sessões simultâneas — inclusive em
 * clínicas diferentes — e revogação individual no logout.
 */

export interface SessaoClaims {
  userId: string;
  /** Clínica ativa da sessão; `null` enquanto nenhuma clínica foi selecionada. */
  clinicaId: string | null;
  sid: string;
}

type TipoToken = "access" | "refresh";

const REFRESH_TTL_SEGUNDOS = 7 * 24 * 60 * 60;

export function chaveSessao(userId: string, sid: string): string {
  return `refresh:${userId}:${sid}`;
}

export async function emitirSessao(
  userId: string,
  clinicaId: string | null,
  sid: string = randomUUID(),
): Promise<AuthTokens> {
  const claims: SessaoClaims = { userId, clinicaId, sid };

  // `jwtid` garante que cada emissão (inclusive rotações no mesmo segundo) gere um token único.
  const accessToken = jwt.sign({ ...claims, typ: "access" }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
    jwtid: randomUUID(),
  });
  const refreshToken = jwt.sign({ ...claims, typ: "refresh" }, env.JWT_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN,
    jwtid: randomUUID(),
  });

  // Substitui o refresh token anterior da mesma sessão (rotação/troca de clínica).
  await redisSet(chaveSessao(userId, sid), refreshToken, "EX", REFRESH_TTL_SEGUNDOS);

  return { accessToken, refreshToken };
}

export async function encerrarSessao(userId: string, sid: string): Promise<void> {
  await redisDel(chaveSessao(userId, sid));
}

/** Indica se a sessão ainda está aberta (não houve logout nem expiração do refresh). */
export async function sessaoAberta(userId: string, sid: string): Promise<boolean> {
  return (await redisGet(chaveSessao(userId, sid))) !== null;
}

function verificarToken(token: string, tipo: TipoToken, mensagem: string): jwt.JwtPayload {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(token, env.JWT_SECRET);
  } catch {
    throw new AppError(mensagem, 401);
  }

  // Tokens de outro tipo (ou do formato antigo, sem `typ`) não são aceitos.
  if (typeof decoded === "string" || decoded.typ !== tipo) {
    throw new AppError(mensagem, 401);
  }
  return decoded;
}

function exigirString(valor: unknown, mensagem: string): string {
  if (typeof valor !== "string" || valor.length === 0) throw new AppError(mensagem, 401);
  return valor;
}

function lerClaimsSessao(decoded: jwt.JwtPayload, mensagem: string): SessaoClaims {
  const { clinicaId } = decoded;
  if (clinicaId !== null && typeof clinicaId !== "string") throw new AppError(mensagem, 401);

  return {
    userId: exigirString(decoded.userId, mensagem),
    clinicaId: clinicaId || null,
    sid: exigirString(decoded.sid, mensagem),
  };
}

export function verificarAccessToken(token: string): SessaoClaims {
  const mensagem = "Token inválido ou expirado";
  return lerClaimsSessao(verificarToken(token, "access", mensagem), mensagem);
}

export function verificarRefreshToken(token: string): SessaoClaims {
  const mensagem = "Refresh token inválido ou expirado";
  return lerClaimsSessao(verificarToken(token, "refresh", mensagem), mensagem);
}

/** Coloca o access token na blacklist pelo tempo que ainda lhe resta de validade. */
export async function revogarAccessToken(token: string): Promise<void> {
  const decoded = jwt.decode(token);
  const exp = decoded && typeof decoded !== "string" ? decoded.exp : undefined;
  const restante = exp ? exp - Math.floor(Date.now() / 1000) : 0;
  if (restante > 0) {
    await redisSet(`bl:${token}`, "1", "EX", restante);
  }
}
