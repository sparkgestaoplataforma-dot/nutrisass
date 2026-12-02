import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { AuthTokens, ClinicaDisponivel, LoginInput } from '@nutricao/shared';
import * as authService from '@/services/auth';
import { useAuthStore } from '@/stores/authStore';
import { descartarDadosDaClinica, selecionarClinicaComContexto } from '@/utils/sessao';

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

/**
 * Entra na clínica escolhida de forma ATÔMICA: os tokens da nova clínica só são
 * gravados junto com o contexto carregado com eles. Se o contexto não puder ser
 * carregado depois que a API já trocou a sessão, a sessão continua autenticada SEM
 * clínica (tela de seleção) — nunca com tokens de uma clínica e usuário de outra.
 */
export function useSelecionarClinica() {
  const definirContextoDaClinica = useAuthStore((s) => s.definirContextoDaClinica);
  const voltarParaSelecao = useAuthStore((s) => s.voltarParaSelecao);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (clinica: ClinicaDisponivel) => {
      const resultado = await selecionarClinicaComContexto(clinica.clinicaId, {
        selecionarClinica: authService.selecionarClinica,
        buscarContexto: authService.buscarContextoComToken,
      });
      if (!resultado.ok) {
        if (resultado.tokens) {
          voltarParaSelecao(resultado.tokens);
          descartarDadosDaClinica(queryClient);
        }
        throw resultado.erro;
      }
      return { ...resultado, clinica };
    },
    onSuccess: ({ tokens, contexto, clinica }) => {
      // Dados de outra clínica (inclusive a seleção anterior) nunca são reaproveitados.
      descartarDadosDaClinica(queryClient);
      definirContextoDaClinica(tokens, contexto, clinica.nome);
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
