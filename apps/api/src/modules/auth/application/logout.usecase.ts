import { encerrarSessao, revogarAccessToken } from './sessao.js';

/** Encerra apenas a sessão atual: remove o refresh token dela e revoga o access token. */
export async function logoutUseCase(userId: string, sid: string, accessToken: string) {
  await encerrarSessao(userId, sid);
  await revogarAccessToken(accessToken);
}
