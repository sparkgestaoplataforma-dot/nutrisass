import type { AuthUser } from '@nutricao/shared';

/**
 * Perfil e modo vêm do vínculo e podem mudar com a sessão aberta (troca de perfil,
 * transferência de propriedade — SAASN-202), mas o usuário fica salvo no navegador.
 * Decide se a resposta do `/auth/me` ainda vale para a sessão atual: só quando é o
 * mesmo usuário na mesma clínica. Uma resposta que chega depois de um logout ou de
 * uma troca de clínica é descartada.
 */
export function usuarioSincronizado(atual: AuthUser | null, recebido: AuthUser): AuthUser | null {
  if (!atual || atual.userId !== recebido.userId || atual.clinicaId !== recebido.clinicaId) {
    return null;
  }
  return recebido;
}
