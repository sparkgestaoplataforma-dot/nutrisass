import { ehPerfilAdministrador, type Perfil } from '@nutricao/shared';

/**
 * Espelho no cliente do `roleGuard('ADMIN')` de `DELETE /exames/base/:id` (SAASN-216):
 * o NUTRICIONISTA cria e edita exame base, mas só a gestão (PROPRIETARIO e ADMIN) exclui.
 * Quem decide é a API; aqui só se evita oferecer uma ação que ela vai recusar com 403.
 */
export function podeExcluirExameBase(perfilAtor: Perfil | undefined): boolean {
  return ehPerfilAdministrador(perfilAtor);
}
