import type { TokenPayload } from '@nutricao/shared';
import { canAccessClinical } from './useClinicalAccess';

function usuario(perfil: TokenPayload['perfil'], tipoClinica: TokenPayload['tipoClinica'] = 'CLINICA') {
  return { userId: 'u1', clinicaId: 'c1', perfil, tipoClinica } as TokenPayload;
}

describe('canAccessClinical', () => {
  const perfisClinicos: TokenPayload['perfil'][] = ['PROPRIETARIO', 'ADMIN', 'NUTRICIONISTA'];
  for (const perfil of perfisClinicos) {
    it(`libera ${perfil} no modo CLINICA`, () => {
      expect(canAccessClinical(usuario(perfil))).toBe(true);
    });
  }

  it('bloqueia SECRETARIA no modo CLINICA', () => {
    expect(canAccessClinical(usuario('SECRETARIA'))).toBe(false);
  });

  it('libera qualquer perfil no modo AUTONOMO', () => {
    expect(canAccessClinical(usuario('SECRETARIA', 'AUTONOMO'))).toBe(true);
  });

  it('nega sem usuário autenticado', () => {
    expect(canAccessClinical(null)).toBe(false);
  });
});
