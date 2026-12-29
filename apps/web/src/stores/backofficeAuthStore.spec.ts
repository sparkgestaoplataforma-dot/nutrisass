import type { SessaoOperador } from '@nutricao/shared';
import { instalarNavegador } from '@/test/navegadorFalso';

const sessao: SessaoOperador = {
  accessToken: 'token-operador',
  operador: { id: 'op-1', nome: 'Ana Operadora', email: 'ana@plataforma.com' },
};

let navegador: ReturnType<typeof instalarNavegador>;

/** O Zustand lê o storage ao criar a store: cada caso reimporta os módulos, como um F5. */
async function carregarStores() {
  vi.resetModules();
  const { useBackofficeAuthStore } = await import('./backofficeAuthStore');
  const { useAuthStore } = await import('./authStore');
  return { backoffice: useBackofficeAuthStore, clinica: useAuthStore };
}

describe('backofficeAuthStore (SAASN-250)', () => {
  beforeEach(() => {
    navegador = instalarNavegador();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('entrar grava o token e o operador só no sessionStorage', async () => {
    const { backoffice } = await carregarStores();

    backoffice.getState().entrar(sessao);

    expect(backoffice.getState()).toMatchObject(sessao);
    expect(JSON.parse(navegador.sessionStorage.getItem('backoffice-auth')!).state).toEqual(sessao);
    expect(navegador.localStorage.getItem('backoffice-auth')).toBeNull();
  });

  it('a sessão continua depois de recarregar a página', async () => {
    (await carregarStores()).backoffice.getState().entrar(sessao);

    const { backoffice } = await carregarStores();

    expect(backoffice.getState()).toMatchObject(sessao);
  });

  it('sair descarta o token e o operador, também depois de recarregar', async () => {
    const { backoffice } = await carregarStores();
    backoffice.getState().entrar(sessao);

    backoffice.getState().sair();

    expect(backoffice.getState()).toMatchObject({ accessToken: null, operador: null });
    expect((await carregarStores()).backoffice.getState().accessToken).toBeNull();
  });

  it('entrar e sair não alteram a sessão da clínica, e o logout da clínica não derruba o operador', async () => {
    const { backoffice, clinica } = await carregarStores();
    clinica.getState().iniciarSessao({ accessToken: 'token-clinica', refreshToken: 'refresh-clinica' });
    const sessaoDaClinica = navegador.localStorage.getItem('nutricao-auth');

    backoffice.getState().entrar(sessao);
    backoffice.getState().sair();

    expect(clinica.getState().accessToken).toBe('token-clinica');
    expect(navegador.localStorage.getItem('nutricao-auth')).toBe(sessaoDaClinica);

    backoffice.getState().entrar(sessao);
    clinica.getState().logout();

    expect(backoffice.getState()).toMatchObject(sessao);
  });
});
