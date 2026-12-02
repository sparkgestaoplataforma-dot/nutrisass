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
 * clínicas diferentes — e encerramento individual no logout.
 *
 * Contexto vigente (`ctx`): todo par de tokens carrega a versão do contexto da sessão.
 * Login, seleção e saída de clínica criam um `ctx` novo; o refresh mantém o mesmo.
 * Um access token só é aceito se o `ctx` dele for o do refresh token registrado para
 * a sessão (`autenticarAccessToken`). Assim, após logout (registro removido) ou troca
 * de clínica (novo `ctx`), NENHUM access token anterior continua válido — inclusive
 * os emitidos antes de um refresh —, sem invalidar requisições em andamento a cada
 * simples rotação do refresh token.
 */

export interface SessaoClaims {
  userId: string;
  /** Clínica ativa da sessão; `null` enquanto nenhuma clínica foi selecionada. */
  clinicaId: string | null;
  sid: string;
  /** Versão do contexto (clínica) da sessão em que o token foi emitido. */
  ctx: string;
}

type TipoToken = "access" | "refresh";

const REFRESH_TTL_SEGUNDOS = 7 * 24 * 60 * 60;
const MENSAGEM_SESSAO_ENCERRADA = "Sessão encerrada. Faça login novamente.";

export function chaveSessao(userId: string, sid: string): string {
  return `refresh:${userId}:${sid}`;
}

/**
 * Emite um novo par de tokens e o registra como o vigente da sessão.
 * Sem `ctx`, inicia um novo contexto (login, seleção/saída de clínica): todos os
 * tokens do contexto anterior deixam de valer. Com `ctx`, mantém o contexto (refresh).
 */
export async function emitirSessao(
  userId: string,
  clinicaId: string | null,
  sid: string = randomUUID(),
  ctx: string = randomUUID(),
): Promise<AuthTokens> {
  const claims: SessaoClaims = { userId, clinicaId, sid, ctx };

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

/** Refresh token registrado para a sessão (`null` após logout ou expiração). */
export async function refreshTokenRegistrado(userId: string, sid: string): Promise<string | null> {
  return redisGet(chaveSessao(userId, sid));
}

/** Indica se a sessão ainda está aberta (não houve logout nem expiração do refresh). */
export async function sessaoAberta(userId: string, sid: string): Promise<boolean> {
  return (await refreshTokenRegistrado(userId, sid)) !== null;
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
    // Tokens emitidos antes do controle de contexto (sem `ctx`) são recusados.
    ctx: exigirString(decoded.ctx, mensagem),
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

/** `ctx` do refresh token registrado (valor emitido e gravado pelo próprio servidor). */
function contextoDoRegistro(registrado: string): string | null {
  const decoded = jwt.decode(registrado);
  return decoded && typeof decoded !== "string" && typeof decoded.ctx === "string"
    ? decoded.ctx
    : null;
}

/**
 * Autentica um access token: assinatura e tipo válidos E pertencente ao contexto
 * vigente da sessão (uma leitura no Redis). Token de sessão encerrada (logout) ou de
 * contexto anterior (troca de clínica) → 401.
 */
export async function autenticarAccessToken(token: string): Promise<SessaoClaims> {
  const claims = verificarAccessToken(token);

  const registrado = await refreshTokenRegistrado(claims.userId, claims.sid);
  if (!registrado || contextoDoRegistro(registrado) !== claims.ctx) {
    throw new AppError(MENSAGEM_SESSAO_ENCERRADA, 401);
  }

  return claims;
}
