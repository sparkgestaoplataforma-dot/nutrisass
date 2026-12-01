import bcrypt from 'bcryptjs';
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { listarClinicasAtivasDoUsuario } from "@/modules/vinculos/infra/vinculos.service";
import type { LoginInput, AuthTokens } from '@nutricao/shared';
import { emitirSessao } from './sessao.js';

/**
 * Autentica a identidade global e abre a sessão na clínica do vínculo ATIVO.
 *
 * Mantém o fluxo de login atual (sem etapa de seleção de clínica). O modelo já
 * suporta vários vínculos por usuário, mas os fluxos atuais criam apenas um; se
 * houver mais de um vínculo ativo, o login é recusado em vez de escolher uma
 * clínica arbitrariamente (a seleção de clínica será um fluxo futuro).
 */
export async function loginUseCase(input: LoginInput): Promise<AuthTokens> {
  const usuario = await prisma.usuario.findUnique({
    where: { email: input.email },
    select: { id: true, senha: true },
  });

  if (!usuario || !(await bcrypt.compare(input.senha, usuario.senha))) {
    throw new AppError('Credenciais inválidas', 401);
  }

  const clinicas = await listarClinicasAtivasDoUsuario(usuario.id);

  if (clinicas.length === 0) {
    throw new AppError('Usuário sem acesso ativo a nenhuma clínica', 403);
  }

  if (clinicas.length > 1) {
    throw new AppError(
      'Esta conta está vinculada a mais de uma clínica. O acesso a múltiplas clínicas ainda não está disponível.',
      409,
    );
  }

  return emitirSessao(usuario.id, clinicas[0].clinicaId);
}
