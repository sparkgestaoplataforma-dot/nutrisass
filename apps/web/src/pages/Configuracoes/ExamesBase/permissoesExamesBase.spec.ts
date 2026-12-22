import { podeAlterarExame, podeEscreverExameBase, podeExcluirExameBase } from './permissoesExamesBase';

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

describe('criar e editar exame base (SAASN-229)', () => {
  it('podeEscreverExameBase: true para PROPRIETARIO, ADMIN e NUTRICIONISTA', () => {
    expect(podeEscreverExameBase('PROPRIETARIO')).toBe(true);
    expect(podeEscreverExameBase('ADMIN')).toBe(true);
    expect(podeEscreverExameBase('NUTRICIONISTA')).toBe(true);
  });

  it('podeEscreverExameBase: false para SECRETARIA e perfil desconhecido', () => {
    expect(podeEscreverExameBase('SECRETARIA')).toBe(false);
    expect(podeEscreverExameBase(undefined)).toBe(false);
  });

  it('podeAlterarExame: false para exame do catálogo (isBase) em qualquer perfil', () => {
    for (const perfil of ['PROPRIETARIO', 'ADMIN', 'NUTRICIONISTA', 'SECRETARIA'] as const) {
      expect(podeAlterarExame({ isBase: true }, perfil)).toBe(false);
    }
  });

  it('podeAlterarExame: exame da clínica segue o perfil', () => {
    expect(podeAlterarExame({ isBase: false }, 'NUTRICIONISTA')).toBe(true);
    expect(podeAlterarExame({ isBase: false }, 'ADMIN')).toBe(true);
    expect(podeAlterarExame({ isBase: false }, 'SECRETARIA')).toBe(false);
  });
});
