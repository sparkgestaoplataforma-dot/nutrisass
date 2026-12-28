import type { Request, Response, NextFunction } from "express";
import type { OperadorAutenticado } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { extrairBearerToken } from "@/shared/middlewares/auth";
import { verificarTokenOperador } from "@/modules/backoffice/application/token-operador";

declare global {
  namespace Express {
    interface Request {
      /** Operador da plataforma (somente após `operadorMiddleware`). */
      operador?: OperadorAutenticado;
    }
  }
}

/**
 * Autentica o operador da plataforma nas rotas `/api/backoffice/*` (regra 05 §5). O operador é
 * relido do banco a cada requisição: desativá-lo ou trocar a senha pelo CLI corta o acesso na
 * hora, e o token antigo (outra `versaoSessao`) não volta a valer ao reativar.
 */
export async function operadorMiddleware(req: Request, _res: Response, next: NextFunction) {
  const { operadorId, versao } = verificarTokenOperador(extrairBearerToken(req));

  const operador = await prisma.operadorPlataforma.findUnique({
    where: { id: operadorId },
    select: { id: true, nome: true, email: true, ativo: true, versaoSessao: true },
  });
  if (!operador?.ativo || operador.versaoSessao !== versao) {
    throw new AppError("Token inválido ou expirado", 401);
  }

  req.operador = { id: operador.id, nome: operador.nome, email: operador.email };
  next();
}

export function getOperador(req: Request): OperadorAutenticado {
  if (!req.operador) throw new AppError("Não autenticado", 401);
  return req.operador;
}
