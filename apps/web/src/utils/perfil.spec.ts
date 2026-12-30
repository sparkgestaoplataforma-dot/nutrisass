import { rotuloPerfil } from './perfil';

describe('rotuloPerfil', () => {
  it('traduz cada perfil para o rótulo exibido na tela', () => {
    expect(rotuloPerfil('PROPRIETARIO')).toBe('Proprietário');
    expect(rotuloPerfil('ADMIN')).toBe('Administrador');
    expect(rotuloPerfil('NUTRICIONISTA')).toBe('Nutricionista');
    expect(rotuloPerfil('SECRETARIA')).toBe('Secretária');
  });
});
