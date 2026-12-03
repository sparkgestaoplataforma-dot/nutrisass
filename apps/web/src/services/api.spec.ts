import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { CODIGOS_ERRO, type AuthUser } from '@nutricao/shared';
import { api, apiBaseUrl } from './api';
import { useAuthStore } from '@/stores/authStore';

/**
 * Interceptor de respostas do cliente `api`: as requisições são atendidas por adapters
 * falsos (nenhuma chamada de rede). O refresh usa o axios padrão, cujo adapter registra
 * as chamadas.
 */
const usuarioNaClinicaA: AuthUser = {
  userId: 'user-1',
  clinicaId: 'clinica-a',
  email: 'u@nutri.com',
  perfil: 'ADMIN',
  tipoClinica: 'CLINICA',
};

function resposta(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosResponse {
  return { data, status, statusText: '', headers: {}, config };
}

function falha(config: InternalAxiosRequestConfig, status: number, data: unknown): Promise<never> {
  return Promise.reject(new AxiosError('erro', 'ERR', config, null, resposta(config, status, data)));
}

interface Chamada {
  url: string | undefined;
  authorization: string | undefined;
  body: unknown;
}

let chamadasRefresh: Chamada[];

function registrar(config: InternalAxiosRequestConfig): Chamada {
  const headers = AxiosHeaders.from(config.headers);
  return {
    url: config.url,
    authorization: headers.get('Authorization')?.toString(),
    body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data,
  };
}

// Cada arquivo de teste roda isolado: os adapters e o estado são redefinidos aqui.
beforeEach(() => {
  useAuthStore.getState().logout();
  useAuthStore.getState().definirContextoDaClinica(
    { accessToken: 'access-a', refreshToken: 'refresh-a' },
    usuarioNaClinicaA,
    'Clínica A',
  );
  chamadasRefresh = [];
  const adapterRefresh: AxiosAdapter = async (config) => {
    chamadasRefresh.push(registrar(config));
    return resposta(config, 200, { success: true, data: { accessToken: 'access-novo', refreshToken: 'refresh-novo' } });
  };
  axios.defaults.adapter = adapterRefresh;
});

describe('interceptor de autenticação', () => {
  it('vínculo inativo (403 VINCULO_INATIVO): volta à seleção SEM refresh e SEM logout', async () => {
    api.defaults.adapter = (config) =>
      falha(config, 403, { success: false, codigo: CODIGOS_ERRO.VINCULO_INATIVO });

    await expect(api.get('/pacientes')).rejects.toBeInstanceOf(AxiosError);

    const estado = useAuthStore.getState();
    expect(chamadasRefresh).toHaveLength(0);
    // A autenticação continua (tokens preservados); só o contexto da clínica sai.
    expect(estado.accessToken).toBe('access-a');
    expect(estado.refreshToken).toBe('refresh-a');
    expect(estado.user).toBeNull();
    expect(estado.clinicaNome).toBeNull();
  });

  it('403 de permissão comum não remove o contexto da clínica', async () => {
    api.defaults.adapter = (config) => falha(config, 403, { success: false, message: 'Sem permissão' });

    await expect(api.get('/clinica')).rejects.toBeInstanceOf(AxiosError);

    expect(useAuthStore.getState().user).toEqual(usuarioNaClinicaA);
    expect(chamadasRefresh).toHaveLength(0);
  });

  it('401: renova pela base da API, grava os novos tokens e repete a requisição com o novo token', async () => {
    const tentativas: Chamada[] = [];
    api.defaults.adapter = (config) => {
      tentativas.push(registrar(config));
      return tentativas.length === 1
        ? falha(config, 401, { success: false, message: 'Sessão encerrada' })
        : Promise.resolve(resposta(config, 200, { success: true, data: 'ok' }));
    };

    const res = await api.get('/pacientes');

    expect(res.data).toEqual({ success: true, data: 'ok' });
    expect(chamadasRefresh).toEqual([
      { url: `${apiBaseUrl}/auth/refresh`, authorization: undefined, body: { refreshToken: 'refresh-a' } },
    ]);
    expect(tentativas.map((t) => t.authorization)).toEqual(['Bearer access-a', 'Bearer access-novo']);
    expect(useAuthStore.getState()).toMatchObject({ accessToken: 'access-novo', refreshToken: 'refresh-novo' });
  });
});
