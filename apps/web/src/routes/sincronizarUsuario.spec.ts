import type { AuthUser } from '@nutricao/shared';
import { usuarioSincronizado } from './sincronizarUsuario';

const usuario = (extras: Partial<AuthUser> = {}): AuthUser => ({
  userId: 'user-1',
  clinicaId: 'clinica-1',
  email: 'dono@nutri.com',
  perfil: 'PROPRIETARIO',
  tipoClinica: 'CLINICA',
  ...extras,
});

describe('usuarioSincronizado (SAASN-202)', () => {
  it('deve aplicar o perfil vindo do /auth/me para o mesmo usuário e a mesma clínica', () => {
    const recebido = usuario({ perfil: 'ADMIN' });
    expect(usuarioSincronizado(usuario(), recebido)).toEqual(recebido);
  });

  it('não deve aplicar a resposta quando a clínica da sessão mudou enquanto a chamada estava pendente', () => {
    expect(usuarioSincronizado(usuario({ clinicaId: 'clinica-2' }), usuario())).toBeNull();
  });

  it('não deve aplicar a resposta quando a sessão saiu da clínica (logout ou volta à seleção)', () => {
    expect(usuarioSincronizado(null, usuario())).toBeNull();
  });

  it('não deve aplicar a resposta de outro usuário', () => {
    expect(usuarioSincronizado(usuario(), usuario({ userId: 'user-2' }))).toBeNull();
  });
});
