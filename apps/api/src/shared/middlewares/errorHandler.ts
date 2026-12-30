import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import type { CodigoErro } from '@nutricao/shared';
import { respostaErroPrisma } from '@/shared/utils/prisma-errors';

export class AppError extends Error {
  constructor(
    public message: string,
    public statusCode: number = 400,
    /** Código estável para erros que o cliente trata de forma específica. */
    public codigo?: CodigoErro,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function errorHandler(
  err: Error,
  _req: Request,
  res: Response,
  _next: NextFunction,
) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      ...(err.codigo && { codigo: err.codigo }),
    });
  }

  if (err instanceof ZodError) {
    return res.status(422).json({
      success: false,
      message: 'Erro de validação',
      errors: err.flatten().fieldErrors,
    });
  }

  const prisma = respostaErroPrisma(err);
  if (prisma) {
    // 5xx mapeado (P2028) continua no log: o mesmo código cobre tx usado depois do commit,
    // que é bug e não fila na trava (SAASN-225).
    if (prisma.status >= 500) console.error('Prisma error:', err);
    return res.status(prisma.status).json({ success: false, message: prisma.message });
  }

  console.error('Unexpected error:', err);

  return res.status(500).json({
    success: false,
    message: 'Erro interno do servidor',
  });
}
