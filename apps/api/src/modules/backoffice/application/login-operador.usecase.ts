import bcrypt from "bcryptjs";
import type { LoginInput, SessaoOperador } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { emailOperadorSchema } from "@/modules/backoffice/domain/operador.schema";
import { registrarAuditoria } from "@/modules/backoffice/infra/auditoria";
import { emitirTokenOperador } from "./token-operador";

/**
 * Hash de uma senha aleatória descartada, com o mesmo custo dos hashes reais. É comparado
 * quando o e-mail não existe, para o tempo de resposta não revelar quais e-mails têm conta.
 */
export const HASH_SEM_OPERADOR = "$2a$12$eic/wRpSzgDmB6d/ATR0nOI8PDrH3E4.HiWSmNXoKRPjjR5ibILPG";

/**
 * Login do painel `/backoffice`. E-mail desconhecido, senha errada e operador inativo recebem
 * a mesma resposta. A auditoria vem antes do token: sem registro, não há sessão.
 */
export async function loginOperadorUseCase(input: LoginInput, ip?: string): Promise<SessaoOperador> {
  const operador = await prisma.operadorPlataforma.findUnique({
    where: { email: emailOperadorSchema.parse(input.email) },
    select: { id: true, nome: true, email: true, senha: true, ativo: true, versaoSessao: true },
  });

  const senhaConfere = await bcrypt.compare(input.senha, operador?.senha ?? HASH_SEM_OPERADOR);
  if (!operador || !senhaConfere || !operador.ativo) {
    throw new AppError("Credenciais inválidas", 401);
  }

  const { id, nome, email } = operador;
  await registrarAuditoria(prisma, {
    operadorId: id,
    acao: ACOES_BACKOFFICE.LOGIN,
    alvoTipo: "OperadorPlataforma",
    alvoId: id,
    ip,
  });

  return { accessToken: emitirTokenOperador(operador), operador: { id, nome, email } };
}
