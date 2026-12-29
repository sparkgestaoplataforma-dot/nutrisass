import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { buscarOperador, loginOperador } from '@/services/backoffice';
import { useBackofficeAuthStore } from '@/stores/backofficeAuthStore';

/** Ao gravar a sessão, a própria tela de login redireciona para o painel. */
export function useLoginOperador() {
  const entrar = useBackofficeAuthStore((s) => s.entrar);
  return useMutation({ mutationFn: loginOperador, onSuccess: entrar });
}

/**
 * Operador logado. Mostra o do login enquanto confirma com a API: ao abrir ou recarregar o
 * painel, um token vencido ou recusado leva de volta ao login.
 */
export function useOperador() {
  const operadorDoLogin = useBackofficeAuthStore((s) => s.operador);
  const { data } = useQuery({ queryKey: ['operador'], queryFn: buscarOperador });
  return data ?? operadorDoLogin;
}

/** A API não guarda a sessão do operador: sair é descartar o token e os dados em cache. */
export function useSairDoPainel() {
  const sair = useBackofficeAuthStore((s) => s.sair);
  const queryClient = useQueryClient();
  return () => {
    sair();
    queryClient.clear();
  };
}
