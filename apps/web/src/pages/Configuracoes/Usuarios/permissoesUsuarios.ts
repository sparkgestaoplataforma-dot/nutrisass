import type { Perfil } from '@nutricao/shared';

/**
 * Espelho no cliente das regras de gestão de usuários (SAASN-175). Quem decide é a API
 * (`garantirPermissaoSobrePerfil` em `usuarios.service.ts`); aqui só se evita oferecer
 * ações que ela vai recusar. SECRETARIA gerencia apenas usuários SECRETARIA: conceder
 * perfil clínico ou mexer na conta de um clínico daria a ela acesso a prontuário.
 */
const TODOS_OS_PERFIS: Perfil[] = ['ADMIN', 'NUTRICIONISTA', 'SECRETARIA'];

/** Perfis que o usuário logado pode atribuir ao criar ou editar alguém. */
export function perfisConcedidosPor(perfilAtor: Perfil | undefined): Perfil[] {
  if (perfilAtor === 'ADMIN') return TODOS_OS_PERFIS;
  if (perfilAtor === 'SECRETARIA') return ['SECRETARIA'];
  return [];
}

export function podeEditarUsuario(perfilAtor: Perfil | undefined, perfilAlvo: Perfil): boolean {
  if (perfilAtor === 'ADMIN') return true;
  return perfilAtor === 'SECRETARIA' && perfilAlvo === 'SECRETARIA';
}

/** A exclusão de usuários é exclusiva do ADMIN (`roleGuard('ADMIN')`). */
export function podeExcluirUsuario(perfilAtor: Perfil | undefined): boolean {
  return perfilAtor === 'ADMIN';
}
