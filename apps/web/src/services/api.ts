import axios, { isAxiosError } from 'axios';
import type { ApiResponse } from '@nutricao/shared';
import { useAuthStore } from '@/stores/authStore';
import { queryClient } from '@/services/queryClient';
import { descartarDadosDaClinica, ehContextoDeClinicaIndisponivel } from '@/utils/sessao';

/** Mensagem de erro devolvida pela API (`{ success: false, message }`), ou o texto padrão. */
export function mensagemErroApi(error: unknown, padrao: string): string {
  if (isAxiosError<ApiResponse>(error)) return error.response?.data?.message ?? padrao;
  return padrao;
}

export const apiBaseUrl = import.meta.env.VITE_API_URL
  ? `${import.meta.env.VITE_API_URL}/api`
  : '/api';

export const api = axios.create({
  baseURL: apiBaseUrl,
});

api.interceptors.request.use((config) => {
  const token = useAuthStore.getState().accessToken;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    const isLoginRequest = originalRequest?.url?.includes('/auth/login');

    // Sessão autenticada sem clínica ativa, ou cujo vínculo com a clínica atual foi
    // inativado (403 `VINCULO_INATIVO`): remove o contexto local e descarta o cache,
    // SEM logout. As rotas protegidas redirecionam para a seleção de clínica.
    if (ehContextoDeClinicaIndisponivel(error)) {
      const { accessToken, refreshToken, user, voltarParaSelecao } = useAuthStore.getState();
      if (user && accessToken && refreshToken) {
        voltarParaSelecao({ accessToken, refreshToken });
        descartarDadosDaClinica(queryClient);
      }
      return Promise.reject(error);
    }

    if (error.response?.status === 401 && !originalRequest?._retry && !isLoginRequest) {
      originalRequest._retry = true;

      const refreshToken = useAuthStore.getState().refreshToken;

      if (refreshToken) {
        try {
          // Mesma base do cliente `api` (com VITE_API_URL, a API fica em outro host).
          const { data } = await axios.post(`${apiBaseUrl}/auth/refresh`, { refreshToken });
          const { accessToken, refreshToken: newRefresh } = data.data;

          useAuthStore.getState().setTokens(accessToken, newRefresh);
          originalRequest.headers.Authorization = `Bearer ${accessToken}`;

          return api(originalRequest);
        } catch {
          useAuthStore.getState().logout();
          if (window.location.pathname !== '/login') {
            window.location.href = '/login';
          }
        }
      } else {
        useAuthStore.getState().logout();
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
      }
    }

    return Promise.reject(error);
  },
);
