import { ehPerfilAdministrador, perfisGeridosPor, type Perfil } from '@nutricao/shared';

/**
 * Espelho no cliente da matriz de gestão de usuários (SAASN-175, SAASN-200 e SAASN-201).
 * Quem decide é a API (`usuarios.service.ts`); as duas leem a mesma tabela
 * (`perfisGeridosPor`, em `@nutricao/shared`). Aqui só se evita oferecer ações que a API
 * vai recusar.
 * - PROPRIETARIO gerencia ADMIN, NUTRICIONISTA e SECRETARIA.
 * - ADMIN gerencia NUTRICIONISTA e SECRETARIA: não concede ADMIN nem mexe em outro ADMIN.
 * - SECRETARIA gerencia apenas SECRETARIA e não exclui ninguém.
 * - A linha do proprietário é intocável: só o próprio dono edita os dados pessoais.
 */

/**
 * A aba Usuários só aparece para quem gerencia algum perfil (PROPRIETARIO, ADMIN e
 * SECRETARIA). A NUTRICIONISTA não gerencia ninguém e a API responde 403 em
 * `GET /usuarios` para ela (SAASN-215).
 */
export function podeGerenciarUsuarios(perfilAtor: Perfil | undefined): boolean {
  return perfisGeridosPor(perfilAtor).length > 0;
}

/** Perfis que o usuário logado pode atribuir ao criar ou editar alguém (nunca PROPRIETARIO). */
export function perfisConcedidosPor(perfilAtor: Perfil | undefined): Perfil[] {
  return [...perfisGeridosPor(perfilAtor)];
}

/**
 * Editar a linha: quem gerencia o perfil do alvo, ou o próprio usuário (só os dados
 * pessoais; o perfil dele fica fora do formulário quando ele não pode trocá-lo).
 */
export function podeEditarUsuario(
  perfilAtor: Perfil | undefined,
  perfilAlvo: Perfil,
  { alvoEhOAtor = false }: { alvoEhOAtor?: boolean } = {},
): boolean {
  if (alvoEhOAtor) return perfisGeridosPor(perfilAtor).length > 0;
  return perfisGeridosPor(perfilAtor).includes(perfilAlvo);
}

/** Excluir é do proprietário e do ADMIN (`roleGuard('ADMIN')`), dentro da matriz. */
export function podeExcluirUsuario(perfilAtor: Perfil | undefined, perfilAlvo: Perfil): boolean {
  return ehPerfilAdministrador(perfilAtor) && perfisGeridosPor(perfilAtor).includes(perfilAlvo);
}

/**
 * Exibir o campo de perfil na edição: só quando o ator gerencia o perfil atual do alvo.
 * O perfil do proprietário só muda pela transferência de propriedade.
 */
export function podeTrocarPerfil(perfilAtor: Perfil | undefined, perfilAlvo: Perfil): boolean {
  return perfisGeridosPor(perfilAtor).includes(perfilAlvo);
}
