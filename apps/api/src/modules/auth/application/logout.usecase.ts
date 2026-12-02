import { encerrarSessao } from './sessao.js';

/**
 * Encerra apenas a sessão atual: remove o refresh token registrado. Todos os access
 * tokens dessa sessão (inclusive os emitidos antes de um refresh) deixam de valer,
 * porque a autenticação exige o registro vigente da sessão (`autenticarAccessToken`).
 */
export async function logoutUseCase(userId: string, sid: string) {
  await encerrarSessao(userId, sid);
}
