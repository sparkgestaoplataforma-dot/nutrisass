import type { AuthUser } from '@nutricao/shared';
import { useAuthStore } from './authStore';

const usuarioNaClinicaA: AuthUser = {
  userId: 'user-1',
  clinicaId: 'clinica-a',
  email: 'u@nutri.com',
  perfil: 'ADMIN',
  tipoClinica: 'CLINICA',
};

const estado = () => useAuthStore.getState();

describe('authStore: autenticação x clínica ativa', () => {
  beforeEach(() => {
    estado().logout();
  });

  it('o login abre a sessão autenticada SEM clínica ativa', () => {
    estado().iniciarSessao({ accessToken: 'a1', refreshToken: 'r1' });

    expect(estado().isAuthenticated()).toBe(true);
    expect(estado().user).toBeNull();
    expect(estado().clinicaNome).toBeNull();
  });

  it('entrar na clínica define o contexto ativo (vínculo resolvido pela API)', () => {
    estado().iniciarSessao({ accessToken: 'a1', refreshToken: 'r1' });
    estado().setTokens('a2', 'r2');

    estado().entrarNaClinica(usuarioNaClinicaA, 'Clínica A');

    expect(estado().user).toEqual(usuarioNaClinicaA);
    expect(estado().clinicaNome).toBe('Clínica A');
    expect(estado().accessToken).toBe('a2');
  });

  it('voltar à seleção remove o contexto da clínica e preserva a autenticação', () => {
    estado().iniciarSessao({ accessToken: 'a1', refreshToken: 'r1' });
    estado().entrarNaClinica(usuarioNaClinicaA, 'Clínica A');

    estado().voltarParaSelecao({ accessToken: 'a3', refreshToken: 'r3' });

    expect(estado().isAuthenticated()).toBe(true);
    expect(estado().accessToken).toBe('a3');
    expect(estado().refreshToken).toBe('r3');
    expect(estado().user).toBeNull();
    expect(estado().clinicaNome).toBeNull();
  });

  it('troca de clínica atômica: tokens e contexto da nova clínica gravados juntos', () => {
    estado().iniciarSessao({ accessToken: 'a1', refreshToken: 'r1' });
    estado().entrarNaClinica(usuarioNaClinicaA, 'Clínica A');
    const usuarioNaClinicaB: AuthUser = { ...usuarioNaClinicaA, clinicaId: 'clinica-b', perfil: 'SECRETARIA' };

    estado().definirContextoDaClinica({ accessToken: 'b1', refreshToken: 'rb1' }, usuarioNaClinicaB, 'Clínica B');

    expect(estado()).toMatchObject({
      accessToken: 'b1',
      refreshToken: 'rb1',
      user: usuarioNaClinicaB,
      clinicaNome: 'Clínica B',
    });
  });

  it('logout encerra a autenticação e o contexto', () => {
    estado().iniciarSessao({ accessToken: 'a1', refreshToken: 'r1' });
    estado().entrarNaClinica(usuarioNaClinicaA, 'Clínica A');

    estado().logout();

    expect(estado().isAuthenticated()).toBe(false);
    expect(estado().user).toBeNull();
    expect(estado().clinicaNome).toBeNull();
  });
});
