import { podeExcluirExameBase } from './permissoesExamesBase';

describe('permissões da tela de exames base (SAASN-216)', () => {
  it('PROPRIETARIO e ADMIN excluem exame base', () => {
    expect(podeExcluirExameBase('PROPRIETARIO')).toBe(true);
    expect(podeExcluirExameBase('ADMIN')).toBe(true);
  });

  it('NUTRICIONISTA não exclui exame base, embora crie e edite', () => {
    expect(podeExcluirExameBase('NUTRICIONISTA')).toBe(false);
  });

  it('SECRETARIA e perfil desconhecido não excluem', () => {
    expect(podeExcluirExameBase('SECRETARIA')).toBe(false);
    expect(podeExcluirExameBase(undefined)).toBe(false);
  });
});
