import { PERFIS_ATRIBUIVEIS, ehPerfilAdministrador, type Perfil } from '@nutricao/shared';

/**
 * Espelho no cliente das regras de gestão de usuários (SAASN-175 e SAASN-200). Quem
 * decide é a API (`usuarios.service.ts`); aqui só se evita oferecer ações que ela vai
 * recusar.
 * - SECRETARIA gerencia apenas usuários SECRETARIA: conceder perfil clínico ou mexer na
 *   conta de um clínico daria a ela acesso a prontuário.
 * - PROPRIETARIO tem os poderes do ADMIN. A linha do proprietário é intocável: ninguém a
 *   exclui nem troca o perfil dela; só o próprio dono edita os dados pessoais.
 */

/** Perfis que o usuário logado pode atribuir ao criar ou editar alguém (nunca PROPRIETARIO). */
export function perfisConcedidosPor(perfilAtor: Perfil | undefined): Perfil[] {
  if (ehPerfilAdministrador(perfilAtor)) return [...PERFIS_ATRIBUIVEIS];
  if (perfilAtor === 'SECRETARIA') return ['SECRETARIA'];
  return [];
}

export function podeEditarUsuario(
  perfilAtor: Perfil | undefined,
  perfilAlvo: Perfil,
  { alvoEhOAtor = false }: { alvoEhOAtor?: boolean } = {},
): boolean {
  if (perfilAlvo === 'PROPRIETARIO') return alvoEhOAtor;
  if (ehPerfilAdministrador(perfilAtor)) return true;
  return perfilAtor === 'SECRETARIA' && perfilAlvo === 'SECRETARIA';
}

/** Excluir é do proprietário e do ADMIN (`roleGuard('ADMIN')`); o proprietário nunca é excluído. */
export function podeExcluirUsuario(perfilAtor: Perfil | undefined, perfilAlvo: Perfil): boolean {
  return perfilAlvo !== 'PROPRIETARIO' && ehPerfilAdministrador(perfilAtor);
}

/** O perfil do proprietário só muda pela transferência de propriedade. */
export function podeTrocarPerfil(perfilAlvo: Perfil): boolean {
  return perfilAlvo !== 'PROPRIETARIO';
}
