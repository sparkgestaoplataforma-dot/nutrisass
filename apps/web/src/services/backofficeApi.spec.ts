import {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import type { SessaoOperador } from '@nutricao/shared';
import { instalarNavegador } from '@/test/navegadorFalso';

/** As requisições são atendidas por adapters falsos: nenhuma chamada de rede. */
const sessao: SessaoOperador = {
  accessToken: 'token-operador',
  operador: { id: 'op-1', nome: 'Ana Operadora', email: 'ana@plataforma.com' },
};

function resposta(config: InternalAxiosRequestConfig, status: number, data: unknown): AxiosResponse {
  return { data, status, statusText: '', headers: {}, config };
}

function falhar(status: number, aoReceber?: () => void): AxiosAdapter {
  return (config) => {
    aoReceber?.();
    const corpo = { success: false, message: 'Token inválido ou expirado' };
    return Promise.reject(new AxiosError('erro', 'ERR', config, null, resposta(config, status, corpo)));
  };
}

let navegador: ReturnType<typeof instalarNavegador>;

async function carregar() {
  vi.resetModules();
  const { backofficeApi } = await import('./backofficeApi');
  const { useBackofficeAuthStore } = await import('@/stores/backofficeAuthStore');
  const { useAuthStore } = await import('@/stores/authStore');
  const servico = await import('./backoffice');
  useAuthStore.getState().iniciarSessao({ accessToken: 'token-clinica', refreshToken: 'refresh-clinica' });
  return {
    backofficeApi,
    servico,
    operador: () => useBackofficeAuthStore.getState(),
    clinica: () => useAuthStore.getState(),
  };
}

describe('backofficeApi (SAASN-250)', () => {
  beforeEach(() => {
    navegador = instalarNavegador('/backoffice/clinicas');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('envia só o token do operador, na base /backoffice da API', async () => {
    const { backofficeApi, servico, operador } = await carregar();
    const enviadas: InternalAxiosRequestConfig[] = [];
    backofficeApi.defaults.adapter = async (config) => {
      enviadas.push(config);
      return resposta(config, 200, { success: true, data: sessao.operador });
    };

    await servico.buscarOperador();
    operador().entrar(sessao);
    const encontrado = await servico.buscarOperador();

    expect(encontrado).toEqual(sessao.operador);
    // Sem operador logado, o token da clínica não é usado no lugar.
    expect(enviadas.map((c) => AxiosHeaders.from(c.headers).get('Authorization') ?? null)).toEqual([
      null,
      'Bearer token-operador',
    ]);
    expect(backofficeApi.getUri(enviadas[1])).toBe('/api/backoffice/auth/me');
  });

  it('401 limpa a sessão do operador, leva ao login do painel e não toca na da clínica', async () => {
    const { backofficeApi, servico, operador, clinica } = await carregar();
    operador().entrar(sessao);
    backofficeApi.defaults.adapter = falhar(401);

    await expect(servico.buscarOperador()).rejects.toMatchObject({ response: { status: 401 } });

    expect(operador()).toMatchObject({ accessToken: null, operador: null });
    expect(navegador.location.href).toBe('/backoffice/login');
    expect(clinica()).toMatchObject({ accessToken: 'token-clinica', refreshToken: 'refresh-clinica' });
  });

  it('401 do login é só repassado: não redireciona nem limpa sessão', async () => {
    const { backofficeApi, servico, operador } = await carregar();
    operador().entrar(sessao);
    backofficeApi.defaults.adapter = falhar(401);

    await expect(servico.loginOperador({ email: 'ana@plataforma.com', senha: 'errada' })).rejects.toMatchObject({
      response: { status: 401 },
    });

    expect(operador()).toMatchObject(sessao);
    expect(navegador.location.href).toBe('/backoffice/clinicas');
  });

  it('401 atrasado de um token antigo não derruba a sessão aberta depois dele', async () => {
    const { backofficeApi, servico, operador } = await carregar();
    operador().entrar(sessao);
    const sessaoNova = { ...sessao, accessToken: 'token-novo' };
    backofficeApi.defaults.adapter = falhar(401, () => operador().entrar(sessaoNova));

    await expect(servico.buscarOperador()).rejects.toMatchObject({ response: { status: 401 } });

    expect(operador()).toMatchObject(sessaoNova);
    expect(navegador.location.href).toBe('/backoffice/clinicas');
  });

  for (const status of [403, 429, 500]) it(`${status} mantém a sessão`, async () => {
    const { backofficeApi, servico, operador } = await carregar();
    operador().entrar(sessao);
    backofficeApi.defaults.adapter = falhar(status);

    await expect(servico.buscarOperador()).rejects.toMatchObject({ response: { status } });

    expect(operador()).toMatchObject(sessao);
    expect(navegador.location.href).toBe('/backoffice/clinicas');
  });
});
