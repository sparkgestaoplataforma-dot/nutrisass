import { useQuery } from '@tanstack/react-query';
import type { ChaveCota, ChaveRecurso, MeusLimites } from '@nutricao/shared';
import { buscarMeusLimites } from '@/services/assinaturas';
import { useAuthStore } from '@/stores/authStore';

/**
 * Limites e uso da clínica no front (SAASN-209, regra 05). A interface usa para
 * desabilitar botões e mostrar "2 de 2 templates" antes de o usuário bater no `402`.
 *
 * A trava de verdade é a API (`assertQuota`/`featureGuard`): enquanto os limites não
 * chegam (ou se a leitura falhar), nada é bloqueado aqui, e um eventual `402` segue para
 * o modal de upgrade (F2.4). Telas que não podem piscar usam `carregando`.
 *
 * A chave sai junto com todo o cache em `descartarDadosDaClinica` ao trocar de clínica.
 * Depois de criar ou excluir algo que conta na cota, invalide `CHAVE_MEUS_LIMITES`.
 */
export const CHAVE_MEUS_LIMITES = ['assinaturas', 'meus-limites'] as const;

const VALIDADE_MS = 60_000;

/** `sempreAtual`: busca de novo a cada abertura da tela, sem esperar a validade do cache. */
export function opcoesMeusLimites(clinicaId: string | undefined, sempreAtual = false) {
  return {
    queryKey: CHAVE_MEUS_LIMITES,
    queryFn: buscarMeusLimites,
    staleTime: VALIDADE_MS,
    refetchOnMount: sempreAtual ? ('always' as const) : true,
    // Sem clínica selecionada a API responde 403 e o interceptor volta para a seleção.
    enabled: Boolean(clinicaId),
  };
}

/** Limite da cota (`null` = ilimitado); `undefined` enquanto os limites não chegaram. */
export function limiteDe(dados: MeusLimites | undefined, chave: ChaveCota): number | null | undefined {
  return dados?.quotas[chave]?.limite;
}

/** Uso atual da cota; `undefined` enquanto os limites não chegaram. */
export function usoDe(dados: MeusLimites | undefined, chave: ChaveCota): number | undefined {
  return dados?.quotas[chave]?.uso;
}

/** Cabe mais um item na cota: `uso < limite`, ou limite `null`. Sem dados, não bloqueia. */
export function podeCriar(dados: MeusLimites | undefined, chave: ChaveCota): boolean {
  const cota = dados?.quotas[chave];
  if (!cota) return true;
  return cota.limite === null || cota.uso < cota.limite;
}

/** O recurso está no plano da clínica. Sem dados, não bloqueia. */
export function temFeature(dados: MeusLimites | undefined, chave: ChaveRecurso): boolean {
  if (!dados) return true;
  return dados.features[chave] === true;
}

export function useEntitlements({ sempreAtual = false }: { sempreAtual?: boolean } = {}) {
  const clinicaId = useAuthStore((s) => s.user?.clinicaId);
  const consulta = useQuery(opcoesMeusLimites(clinicaId, sempreAtual));
  const dados = consulta.data;

  return {
    dados,
    carregando: consulta.isLoading,
    erro: consulta.isError,
    recarregar: consulta.refetch,
    podeCriar: (chave: ChaveCota) => podeCriar(dados, chave),
    temFeature: (chave: ChaveRecurso) => temFeature(dados, chave),
    limite: (chave: ChaveCota) => limiteDe(dados, chave),
    uso: (chave: ChaveCota) => usoDe(dados, chave),
  };
}
