import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { AuthTokens, ClinicaDisponivel, LoginInput } from '@nutricao/shared';
import * as authService from '@/services/auth';
import { getMe } from '@/services/clinica';
import { useAuthStore } from '@/stores/authStore';
import { descartarDadosDaClinica } from '@/utils/sessao';

/** Login → sempre segue para a seleção de clínica, mesmo com uma única clínica. */
export function useLogin() {
  const iniciarSessao = useAuthStore((s) => s.iniciarSessao);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: LoginInput) => authService.login(input),
    onSuccess: (tokens) => {
      // Nova sessão: nenhum dado em cache de uma sessão/clínica anterior pode ser reaproveitado.
      descartarDadosDaClinica(queryClient);
      iniciarSessao(tokens);
      navigate('/selecionar-clinica', { replace: true });
    },
  });
}

/** Entra na clínica escolhida: tokens da clínica + contexto devolvido pela API. */
export function useSelecionarClinica() {
  const setTokens = useAuthStore((s) => s.setTokens);
  const entrarNaClinica = useAuthStore((s) => s.entrarNaClinica);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (clinica: ClinicaDisponivel) => {
      const tokens = await authService.selecionarClinica(clinica.clinicaId);
      setTokens(tokens.accessToken, tokens.refreshToken);
      const contexto = await getMe();
      return { contexto, clinica };
    },
    onSuccess: ({ contexto, clinica }) => {
      // Dados de outra clínica (inclusive a seleção anterior) nunca são reaproveitados.
      descartarDadosDaClinica(queryClient);
      entrarNaClinica(contexto, clinica.nome);
      navigate('/dashboard', { replace: true });
    },
  });
}

/**
 * Volta à seleção de clínica sem encerrar a autenticação: a API invalida os tokens
 * da clínica atual, o cache é descartado e a navegação exige nova seleção.
 */
export function useTrocarClinica() {
  const voltarParaSelecao = useAuthStore((s) => s.voltarParaSelecao);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  function sairLocalmente(tokens: AuthTokens) {
    navigate('/selecionar-clinica', { replace: true });
    voltarParaSelecao(tokens);
    descartarDadosDaClinica(queryClient);
  }

  return useMutation({
    mutationFn: () => authService.sairDaClinica(),
    onSuccess: sairLocalmente,
    onError: () => {
      // Falha de rede/servidor: o contexto da clínica é removido mesmo assim. Uma
      // nova seleção reemite os tokens; sessão expirada é tratada pelo interceptor.
      const { accessToken, refreshToken } = useAuthStore.getState();
      if (accessToken && refreshToken) sairLocalmente({ accessToken, refreshToken });
    },
  });
}

export function useLogout() {
  const { logout } = useAuthStore();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: () => authService.logout(),
    onSettled: () => {
      logout();
      // Dados de pacientes/histórico da clínica não podem permanecer em memória após o logout.
      descartarDadosDaClinica(queryClient);
      navigate('/login');
    },
  });
}
