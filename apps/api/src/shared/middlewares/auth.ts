import { Request, Response, NextFunction } from 'express';
import { CODIGOS_ERRO, type AuthUser, type Perfil } from '@nutricao/shared';
import { redisGet } from '@/shared/providers/redis';
import { AppError } from '@/shared/middlewares/errorHandler';
import { verificarAccessToken, type SessaoClaims } from '@/modules/auth/application/sessao';
import { buscarVinculoUsuarioAtivo } from '@/modules/vinculos/infra/vinculos.service';

/** Contexto autenticado da requisição: vínculo ATIVO + identificador da sessão. */
export interface RequestUser extends AuthUser {
  sid: string;
}

declare global {
  namespace Express {
    interface Request {
      /** Contexto de clínica (somente após `authMiddleware`). */
      user?: RequestUser;
      /** Sessão autenticada, com ou sem clínica ativa (após `authSessaoMiddleware`). */
      sessao?: SessaoClaims;
    }
  }
}

export function extrairBearerToken(req: Request): string {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError('Token não fornecido', 401);
  }
  return authHeader.slice('Bearer '.length);
}

/** Access token presente, não revogado e assinado: devolve os identificadores da sessão. */
async function autenticarToken(req: Request): Promise<SessaoClaims> {
  const token = extrairBearerToken(req);

  if (await redisGet(`bl:${token}`)) {
    throw new AppError('Token inválido', 401);
  }

  return verificarAccessToken(token);
}

/**
 * Autentica apenas a SESSÃO (com ou sem clínica ativa). Exclusivo das rotas que
 * operam sobre a própria sessão: listar/selecionar/sair da clínica e logout.
 * Não dá acesso a dados de clínica.
 */
export async function authSessaoMiddleware(req: Request, _res: Response, next: NextFunction) {
  req.sessao = await autenticarToken(req);
  next();
}

/**
 * Autentica a sessão e resolve o contexto da clínica ativa a partir do banco:
 * - o token identifica apenas usuário, clínica ativa e sessão;
 * - sessão sem clínica selecionada não acessa dados (403 `CLINICA_NAO_SELECIONADA`);
 * - `perfil` e `tipoClinica` vêm do vínculo `ClinicaUsuario` ATIVO;
 * - vínculo inativo/inexistente ou clínica desativada invalida a sessão mesmo com
 *   token válido (401).
 */
export async function authMiddleware(req: Request, _res: Response, next: NextFunction) {
  const sessao = await autenticarToken(req);
  const { userId, clinicaId, sid } = sessao;

  if (!clinicaId) {
    throw new AppError(
      'Selecione uma clínica para continuar',
      403,
      CODIGOS_ERRO.CLINICA_NAO_SELECIONADA,
    );
  }

  const vinculo = await buscarVinculoUsuarioAtivo(userId, clinicaId);
  if (!vinculo) {
    throw new AppError('Acesso à clínica revogado ou inexistente', 401);
  }

  req.sessao = sessao;
  req.user = {
    userId,
    clinicaId,
    sid,
    email: vinculo.email,
    perfil: vinculo.perfil,
    tipoClinica: vinculo.tipoClinica,
  };
  next();
}

export function getClinicaId(req: Request): string {
  if (!req.user?.clinicaId) throw new AppError('Clínica não identificada', 401);
  return req.user.clinicaId;
}

export function getUsuarioId(req: Request): string {
  if (!req.user?.userId) throw new AppError('Usuário não identificado', 401);
  return req.user.userId;
}

export function getUsuarioAutenticado(req: Request): RequestUser {
  if (!req.user) throw new AppError('Não autenticado', 401);
  return req.user;
}

/** Sessão autenticada (com ou sem clínica ativa). */
export function getSessao(req: Request): SessaoClaims {
  if (!req.sessao) throw new AppError('Não autenticado', 401);
  return req.sessao;
}

/**
 * Restringe a rota aos perfis informados, usando o perfil do vínculo ATIVO na
 * clínica da sessão (resolvido pelo `authMiddleware`). Não valida vínculo: deve
 * ser usado sempre após `authMiddleware`.
 */
export function roleGuard(...roles: Perfil[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new AppError('Não autenticado', 401);
    }

    if (req.user.tipoClinica === 'AUTONOMO') {
      return next();
    }

    if (!roles.includes(req.user.perfil)) {
      throw new AppError('Sem permissão para acessar este recurso', 403);
    }

    next();
  };
}
