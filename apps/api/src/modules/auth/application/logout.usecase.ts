import { encerrarSessao, revogarAccessToken } from './sessao.js';

/**
 * Encerra apenas a sessão atual: remove o refresh token registrado — nenhum access
 * token dessa sessão continua válido, inclusive os emitidos antes de um refresh — e
 * coloca o access token apresentado na blacklist.
 */
export async function logoutUseCase(userId: string, sid: string, accessToken: string) {
  await encerrarSessao(userId, sid);
  await revogarAccessToken(accessToken);
}
