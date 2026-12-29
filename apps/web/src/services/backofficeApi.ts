import axios, { AxiosHeaders, isAxiosError } from 'axios';
import { apiBaseUrl } from '@/services/apiBaseUrl';
import { useBackofficeAuthStore } from '@/stores/backofficeAuthStore';

export const ROTA_LOGIN_API = '/auth/login';
const TELA_LOGIN = '/backoffice/login';

/** Cliente HTTP do painel do operador. Não usa o `api` nem a sessão das clínicas. */
export const backofficeApi = axios.create({
  baseURL: `${apiBaseUrl}/backoffice`,
});

const bearer = (token: string) => `Bearer ${token}`;

backofficeApi.interceptors.request.use((config) => {
  const { accessToken } = useBackofficeAuthStore.getState();
  if (accessToken) config.headers.Authorization = bearer(accessToken);
  return config;
});

backofficeApi.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (isAxiosError(error) && error.response?.status === 401 && error.config?.url !== ROTA_LOGIN_API) {
      const { accessToken, sair } = useBackofficeAuthStore.getState();
      const enviado = AxiosHeaders.from(error.config?.headers).get('Authorization');

      // Só encerra a sessão que a API recusou: a resposta atrasada de um token antigo não
      // derruba o login feito depois dele.
      if (accessToken && enviado === bearer(accessToken)) {
        sair();
        // Recarrega a página, o que também descarta o cache do QueryClient do painel.
        window.location.href = TELA_LOGIN;
      }
    }
    return Promise.reject(error);
  },
);
