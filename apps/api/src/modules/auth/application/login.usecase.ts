import bcrypt from 'bcryptjs';
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import type { LoginInput, AuthTokens } from '@nutricao/shared';
import { emitirSessao } from './sessao.js';

/**
 * Autentica a identidade global (e-mail + senha) e abre uma sessão SEM clínica
 * ativa. A clínica é sempre escolhida em seguida, na tela de seleção
 * (`selecionarClinicaUseCase`), mesmo quando o usuário possui apenas uma.
 */
export async function loginUseCase(input: LoginInput): Promise<AuthTokens> {
  const usuario = await prisma.usuario.findUnique({
    where: { email: input.email },
    select: { id: true, senha: true },
  });

  if (!usuario || !(await bcrypt.compare(input.senha, usuario.senha))) {
    throw new AppError('Credenciais inválidas', 401);
  }

  return emitirSessao(usuario.id, null);
}
