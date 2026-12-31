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

/**
 * JSON malformado e corpo acima do limite, pelo `type` do body-parser. Não vão para o log: o erro
 * do JSON malformado carrega o corpo recebido em `err.body` e um trecho dele na mensagem, senha
 * inclusive (SAASN-260). Os demais erros do `express.json()` não carregam o corpo e seguem como 500.
 */
const ERROS_DE_LEITURA_DO_CORPO = new Map<unknown, { status: number; message: string }>([
  ['entity.parse.failed', { status: 400, message: 'JSON inválido' }],
  ['entity.too.large', { status: 413, message: 'Requisição grande demais' }],
]);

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

  const leituraDoCorpo = ERROS_DE_LEITURA_DO_CORPO.get((err as { type?: unknown }).type);
  if (leituraDoCorpo) {
    return res
      .status(leituraDoCorpo.status)
      .json({ success: false, message: leituraDoCorpo.message });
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
