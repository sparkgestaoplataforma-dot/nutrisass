import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { buscarAssinatura, buscarCatalogo, detalharClinica, listarClinicas, listarCortesias } from '@/services/backoffice';
import type { FiltrosClinicas } from './filtrosClinicas';

/** Prefixo da lista e dos detalhes: toda ação sobre uma clínica pode mudar os dois. */
const CHAVE_CLINICAS = ['clinicas'] as const;

export const chaveClinica = (clinicaId: string) => [...CHAVE_CLINICAS, 'detalhe', clinicaId] as const;

/** A clínica muda por fora do painel: relê a cada abertura, mostrando o cache enquanto isso. */
const SEMPRE_ATUAL = { staleTime: 0 } as const;

export function useClinicas(filtros: FiltrosClinicas) {
  return useQuery({
    queryKey: [...CHAVE_CLINICAS, 'lista', filtros],
    queryFn: () => listarClinicas(filtros),
    placeholderData: keepPreviousData,
    ...SEMPRE_ATUAL,
  });
}

export function useClinica(clinicaId: string) {
  return useQuery({
    queryKey: chaveClinica(clinicaId),
    queryFn: () => detalharClinica(clinicaId),
    ...SEMPRE_ATUAL,
  });
}

/** Dentro da chave da clínica: toda ação sobre ela relê também a assinatura e as cortesias. */
export const chaveAssinatura = (clinicaId: string) => [...chaveClinica(clinicaId), 'assinatura'] as const;
export const chaveCortesias = (clinicaId: string) => [...chaveClinica(clinicaId), 'cortesias'] as const;
export const CHAVE_CATALOGO = ['catalogo'] as const;

export function useAssinatura(clinicaId: string) {
  return useQuery({
    queryKey: chaveAssinatura(clinicaId),
    queryFn: () => buscarAssinatura(clinicaId),
    ...SEMPRE_ATUAL,
  });
}

export function useCortesias(clinicaId: string) {
  return useQuery({
    queryKey: chaveCortesias(clinicaId),
    queryFn: () => listarCortesias(clinicaId),
    ...SEMPRE_ATUAL,
  });
}

/** Relido a cada abertura: os preços daqui vão para a venda. */
export function useCatalogo() {
  return useQuery({ queryKey: CHAVE_CATALOGO, queryFn: () => buscarCatalogo(), ...SEMPRE_ATUAL });
}

/** Executa uma ação e relê a clínica. No erro também: o 409 indica que a tela estava desatualizada. */
export function useAcaoClinica<T, R>(executar: (dados: T) => Promise<R>) {
  const queryClient = useQueryClient();
  const reler = () => queryClient.invalidateQueries({ queryKey: CHAVE_CLINICAS });
  return useMutation({
    mutationFn: executar,
    // Com `return`, o modal só fecha depois de a tela mostrar o resultado.
    onSuccess: () => reler(),
    onError: () => {
      void reler();
    },
  });
}
