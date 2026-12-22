import { ehPerfilAdministrador, ehPerfilClinico, type Perfil } from '@nutricao/shared';

/*
 * Espelho no cliente dos guards de `/exames/base`. Quem decide é a API; aqui só se evita
 * oferecer uma ação que ela vai recusar com 403.
 */

/**
 * `DELETE /exames/base/:id` é `roleGuard('ADMIN')` (SAASN-216): o NUTRICIONISTA cria e edita
 * exame base, mas só a gestão (PROPRIETARIO e ADMIN) exclui.
 */
export function podeExcluirExameBase(perfilAtor: Perfil | undefined): boolean {
  return ehPerfilAdministrador(perfilAtor);
}

/**
 * `POST` e `PUT /exames/base` são `roleGuard('ADMIN', 'NUTRICIONISTA')` (SAASN-229):
 * PROPRIETARIO, ADMIN e NUTRICIONISTA. A SECRETARIA só consulta (catálogo clínico, regra 02).
 */
export function podeEscreverExameBase(perfilAtor: Perfil | undefined): boolean {
  return ehPerfilClinico(perfilAtor);
}

/**
 * Editar um exame da lista: exame do catálogo (`isBase`) não é editado por ninguém
 * ("Exames base não podem ser editados", 403 na API); o da clínica segue o perfil.
 * Só cobre editar: o botão Excluir usa `!exame.isBase && podeExcluirExameBase(perfil)`,
 * porque o NUTRICIONISTA edita exame da clínica, mas não exclui.
 */
export function podeAlterarExame(exame: { isBase: boolean }, perfilAtor: Perfil | undefined): boolean {
  return !exame.isBase && podeEscreverExameBase(perfilAtor);
}
