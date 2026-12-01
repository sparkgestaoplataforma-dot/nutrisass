import { redisGet } from "@/shared/providers/redis";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { buscarVinculoUsuarioAtivo } from "@/modules/vinculos/infra/vinculos.service";
import type { AuthTokens } from '@nutricao/shared';
import { chaveSessao, emitirSessao, encerrarSessao, verificarRefreshToken } from './sessao.js';

async function identidadeExiste(userId: string): Promise<boolean> {
  return (await prisma.usuario.findUnique({ where: { id: userId }, select: { id: true } })) !== null;
}

/**
 * Renova a sessão (rotação do refresh token, mesma sessão e mesma fase):
 * - o refresh token precisa ser exatamente o registrado para a sessão — após
 *   logout, rotação ou troca de clínica, o token antigo é recusado;
 * - sessão com clínica: o vínculo precisa continuar válido (ATIVO, clínica ativa);
 * - sessão sem clínica: a identidade precisa continuar existindo.
 * Caso contrário, a sessão é encerrada.
 */
export async function refreshUseCase(refreshToken: string): Promise<AuthTokens> {
  const { userId, clinicaId, sid } = verificarRefreshToken(refreshToken);

  const tokenRegistrado = await redisGet(chaveSessao(userId, sid));
  if (tokenRegistrado !== refreshToken) {
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  const sessaoValida = clinicaId
    ? (await buscarVinculoUsuarioAtivo(userId, clinicaId)) !== null
    : await identidadeExiste(userId);

  if (!sessaoValida) {
    await encerrarSessao(userId, sid);
    throw new AppError(
      clinicaId ? 'Acesso à clínica revogado ou inexistente' : 'Refresh token inválido ou expirado',
      401,
    );
  }

  return emitirSessao(userId, clinicaId, sid);
}
