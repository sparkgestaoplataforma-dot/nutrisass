import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { buscarVinculoUsuarioAtivo } from "@/modules/vinculos/infra/vinculos.service";
import type { AuthTokens } from '@nutricao/shared';
import {
  emitirSessao,
  encerrarSessao,
  refreshTokenRegistrado,
  verificarRefreshToken,
} from './sessao.js';

async function identidadeExiste(userId: string): Promise<boolean> {
  return (await prisma.usuario.findUnique({ where: { id: userId }, select: { id: true } })) !== null;
}

/**
 * Renova a sessão (rotação do refresh token na mesma sessão):
 * - o refresh token precisa ser exatamente o registrado para a sessão — após
 *   logout, rotação ou troca de clínica, o token antigo é recusado;
 * - sessão com clínica e vínculo válido: mesmo contexto (`ctx`) e mesma clínica;
 * - sessão com clínica cujo vínculo foi inativado (ou clínica desativada): a
 *   AUTENTICAÇÃO continua válida, mas sem o contexto da clínica — os tokens voltam
 *   para a fase "sem clínica" (novo `ctx`) e o usuário escolhe outra clínica;
 * - identidade inexistente: a sessão é encerrada (401).
 */
export async function refreshUseCase(refreshToken: string): Promise<AuthTokens> {
  const { userId, clinicaId, sid, ctx } = verificarRefreshToken(refreshToken);

  if ((await refreshTokenRegistrado(userId, sid)) !== refreshToken) {
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  if (clinicaId && (await buscarVinculoUsuarioAtivo(userId, clinicaId))) {
    return emitirSessao(userId, clinicaId, sid, ctx);
  }

  if (!(await identidadeExiste(userId))) {
    await encerrarSessao(userId, sid);
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  // Sessão já sem clínica: mantém o contexto. Clínica que deixou de ser autorizada:
  // novo contexto sem clínica (os tokens daquela clínica deixam de valer).
  return clinicaId ? emitirSessao(userId, null, sid) : emitirSessao(userId, null, sid, ctx);
}
