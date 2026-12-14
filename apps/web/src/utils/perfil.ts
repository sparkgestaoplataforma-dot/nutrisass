import type { Perfil } from '@nutricao/shared';

/** Rótulo de cada perfil do vínculo para exibição na interface. */
export const ROTULOS_PERFIL: Record<Perfil, string> = {
  PROPRIETARIO: 'Proprietário',
  ADMIN: 'Administrador',
  NUTRICIONISTA: 'Nutricionista',
  SECRETARIA: 'Secretária',
};

export function rotuloPerfil(perfil: Perfil): string {
  return ROTULOS_PERFIL[perfil] ?? perfil;
}
