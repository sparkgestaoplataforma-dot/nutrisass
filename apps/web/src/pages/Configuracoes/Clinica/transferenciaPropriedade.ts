import { PERFIS_RECEBEM_PROPRIEDADE } from '@nutricao/shared';
import type { UsuarioDaClinica } from '@/services/usuario';

/**
 * Quem pode receber a propriedade da clínica (SAASN-202): ADMIN ou NUTRICIONISTA ativo
 * da equipe, nunca o próprio usuário logado. Quem decide é a API; aqui só se evita
 * oferecer um destino que ela vai recusar.
 */
export function destinosDaTransferencia(
  usuarios: UsuarioDaClinica[],
  atorId: string | undefined,
): UsuarioDaClinica[] {
  const perfis: readonly string[] = PERFIS_RECEBEM_PROPRIEDADE;
  return usuarios.filter((u) => u.id !== atorId && perfis.includes(u.perfil));
}
