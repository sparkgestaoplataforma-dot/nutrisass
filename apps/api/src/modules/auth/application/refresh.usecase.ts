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
 * Renova a sessão (rotação do par de tokens na mesma sessão, novo `ctx`):
 * - o refresh token precisa ser exatamente o registrado para a sessão — após
 *   logout, rotação ou troca de clínica, o token antigo é recusado;
 * - o novo par substitui o anterior: o access token antigo deixa de autenticar;
 * - sessão com clínica e vínculo válido: mesma clínica;
 * - sessão com clínica cujo vínculo foi inativado (ou clínica desativada): a
 *   AUTENTICAÇÃO continua válida, mas sem o contexto da clínica — os tokens voltam
 *   para a fase "sem clínica" e o usuário escolhe outra clínica;
 * - identidade inexistente: a sessão é encerrada (401).
 */
export async function refreshUseCase(refreshToken: string): Promise<AuthTokens> {
  const { userId, clinicaId, sid } = verificarRefreshToken(refreshToken);

  if ((await refreshTokenRegistrado(userId, sid)) !== refreshToken) {
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  if (clinicaId && (await buscarVinculoUsuarioAtivo(userId, clinicaId))) {
    return emitirSessao(userId, clinicaId, sid);
  }

  if (!(await identidadeExiste(userId))) {
    await encerrarSessao(userId, sid);
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  // Sem clínica, ou clínica que deixou de ser autorizada: sessão sem clínica.
  return emitirSessao(userId, null, sid);
}
