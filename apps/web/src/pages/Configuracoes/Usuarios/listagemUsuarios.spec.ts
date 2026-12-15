import { estadoListagemUsuarios } from './listagemUsuarios';

describe('estado da listagem de usuários (SAASN-215)', () => {
  it('falha ao listar não deve virar "Nenhum usuário cadastrado"', () => {
    expect(estadoListagemUsuarios({ carregando: false, erro: true, total: 0 })).toBe('erro');
  });

  it('enquanto carrega, não afirma que a lista está vazia', () => {
    expect(estadoListagemUsuarios({ carregando: true, erro: false, total: 0 })).toBe('carregando');
  });

  it('lista vazia só quando a API respondeu sem usuários', () => {
    expect(estadoListagemUsuarios({ carregando: false, erro: false, total: 0 })).toBe('vazia');
  });

  it('com usuários, exibe a tabela', () => {
    expect(estadoListagemUsuarios({ carregando: false, erro: false, total: 3 })).toBe('lista');
  });
});
