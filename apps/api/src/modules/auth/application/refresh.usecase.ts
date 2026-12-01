import { redisGet } from "@/shared/providers/redis";
import { AppError } from "@/shared/middlewares/errorHandler";
import { buscarVinculoUsuarioAtivo } from "@/modules/vinculos/infra/vinculos.service";
import type { AuthTokens } from '@nutricao/shared';
import { chaveSessao, emitirSessao, encerrarSessao, verificarRefreshToken } from './sessao.js';

/**
 * Renova a sessão (rotação do refresh token, mesma sessão e mesma clínica):
 * - o refresh token precisa ser exatamente o registrado para a sessão — após
 *   logout ou rotação, o token antigo é recusado;
 * - o vínculo com a clínica precisa continuar ATIVO; caso contrário a sessão é encerrada.
 */
export async function refreshUseCase(refreshToken: string): Promise<AuthTokens> {
  const { userId, clinicaId, sid } = verificarRefreshToken(refreshToken);

  const tokenRegistrado = await redisGet(chaveSessao(userId, sid));
  if (tokenRegistrado !== refreshToken) {
    throw new AppError('Refresh token inválido ou expirado', 401);
  }

  if (!(await buscarVinculoUsuarioAtivo(userId, clinicaId))) {
    await encerrarSessao(userId, sid);
    throw new AppError('Acesso à clínica revogado ou inexistente', 401);
  }

  return emitirSessao(userId, clinicaId, sid);
}
