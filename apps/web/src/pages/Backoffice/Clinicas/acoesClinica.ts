import { PERFIS_RECEBEM_PROPRIEDADE, type MembroEquipeBackoffice, type TipoClinica } from '@nutricao/shared';

/** Ação do operador sobre a clínica, à espera do motivo e da confirmação no modal. */
export type AcaoClinica =
  | { tipo: 'SUSPENDER_CLINICA' }
  | { tipo: 'REATIVAR_CLINICA' }
  | { tipo: 'INATIVAR_VINCULO' | 'REATIVAR_VINCULO'; membro: MembroEquipeBackoffice }
  | { tipo: 'TRANSFERIR_PROPRIEDADE' };

/**
 * O que o operador pode fazer com o vínculo. Quem decide é a API; aqui só se evita oferecer o
 * que ela sempre recusa: inativar o proprietário e reativar alguém no modo Autônomo.
 */
export function acaoDoVinculo(
  { perfil, status }: MembroEquipeBackoffice,
  tipoClinica: TipoClinica,
): 'INATIVAR' | 'REATIVAR' | null {
  if (status === 'INATIVO') return tipoClinica === 'AUTONOMO' ? null : 'REATIVAR';
  return perfil === 'PROPRIETARIO' ? null : 'INATIVAR';
}

/** Quem pode receber a propriedade. Sem proprietário atual não há o que transferir. */
export function destinosDaTransferencia(equipe: MembroEquipeBackoffice[]): MembroEquipeBackoffice[] {
  if (!equipe.some((m) => m.perfil === 'PROPRIETARIO')) return [];
  const perfis: readonly string[] = PERFIS_RECEBEM_PROPRIEDADE;
  return equipe.filter((m) => m.status === 'ATIVO' && perfis.includes(m.perfil));
}
