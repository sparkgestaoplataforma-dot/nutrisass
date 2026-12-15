import {
  perfisConcedidosPor,
  podeEditarUsuario,
  podeExcluirUsuario,
  podeGerenciarUsuarios,
  podeTrocarPerfil,
} from './permissoesUsuarios';

describe('permissões da tela de usuários (SAASN-175)', () => {
  it('SECRETARIA só concede o perfil SECRETARIA', () => {
    expect(perfisConcedidosPor('SECRETARIA')).toEqual(['SECRETARIA']);
  });

  it('perfil desconhecido não concede nada', () => {
    expect(perfisConcedidosPor(undefined)).toEqual([]);
    expect(perfisConcedidosPor('NUTRICIONISTA')).toEqual([]);
  });

  it('SECRETARIA só edita usuários SECRETARIA e não exclui ninguém', () => {
    expect(podeEditarUsuario('SECRETARIA', 'SECRETARIA')).toBe(true);
    expect(podeEditarUsuario('SECRETARIA', 'NUTRICIONISTA')).toBe(false);
    expect(podeEditarUsuario('SECRETARIA', 'ADMIN')).toBe(false);
    expect(podeExcluirUsuario('SECRETARIA', 'SECRETARIA')).toBe(false);
    expect(podeExcluirUsuario(undefined, 'SECRETARIA')).toBe(false);
  });
});

describe('matriz de permissões: perfis concedíveis por ator seguem a matriz (SAASN-201)', () => {
  it('PROPRIETARIO concede ADMIN, NUTRICIONISTA e SECRETARIA, nunca PROPRIETARIO', () => {
    expect(perfisConcedidosPor('PROPRIETARIO')).toEqual(['ADMIN', 'NUTRICIONISTA', 'SECRETARIA']);
  });

  it('ADMIN concede só NUTRICIONISTA e SECRETARIA', () => {
    expect(perfisConcedidosPor('ADMIN')).toEqual(['NUTRICIONISTA', 'SECRETARIA']);
  });

  it('ADMIN edita e exclui NUTRICIONISTA e SECRETARIA, mas não outro ADMIN', () => {
    expect(podeEditarUsuario('ADMIN', 'NUTRICIONISTA')).toBe(true);
    expect(podeEditarUsuario('ADMIN', 'SECRETARIA')).toBe(true);
    expect(podeExcluirUsuario('ADMIN', 'NUTRICIONISTA')).toBe(true);
    expect(podeExcluirUsuario('ADMIN', 'SECRETARIA')).toBe(true);
    expect(podeEditarUsuario('ADMIN', 'ADMIN')).toBe(false);
    expect(podeExcluirUsuario('ADMIN', 'ADMIN')).toBe(false);
  });

  it('ADMIN edita os próprios dados pessoais, sem trocar o próprio perfil', () => {
    expect(podeEditarUsuario('ADMIN', 'ADMIN', { alvoEhOAtor: true })).toBe(true);
    expect(podeTrocarPerfil('ADMIN', 'ADMIN')).toBe(false);
  });

  it('PROPRIETARIO edita, troca o perfil e exclui ADMIN, NUTRICIONISTA e SECRETARIA', () => {
    for (const alvo of ['ADMIN', 'NUTRICIONISTA', 'SECRETARIA'] as const) {
      expect(podeEditarUsuario('PROPRIETARIO', alvo)).toBe(true);
      expect(podeTrocarPerfil('PROPRIETARIO', alvo)).toBe(true);
      expect(podeExcluirUsuario('PROPRIETARIO', alvo)).toBe(true);
    }
  });
});

describe('proprietário da clínica (SAASN-200)', () => {
  it('não deve exibir excluir nem troca de perfil na linha do proprietário', () => {
    expect(podeExcluirUsuario('PROPRIETARIO', 'PROPRIETARIO')).toBe(false);
    expect(podeExcluirUsuario('ADMIN', 'PROPRIETARIO')).toBe(false);
    expect(podeTrocarPerfil('PROPRIETARIO', 'PROPRIETARIO')).toBe(false);
    expect(podeTrocarPerfil('ADMIN', 'PROPRIETARIO')).toBe(false);
  });

  it('só o próprio proprietário edita a linha dele (dados pessoais)', () => {
    expect(podeEditarUsuario('PROPRIETARIO', 'PROPRIETARIO', { alvoEhOAtor: true })).toBe(true);
    expect(podeEditarUsuario('PROPRIETARIO', 'PROPRIETARIO')).toBe(false);
    expect(podeEditarUsuario('ADMIN', 'PROPRIETARIO')).toBe(false);
    expect(podeEditarUsuario('SECRETARIA', 'PROPRIETARIO')).toBe(false);
  });
});

describe('aba Usuários das configurações (SAASN-215)', () => {
  it('aparece para quem gerencia algum perfil: PROPRIETARIO, ADMIN e SECRETARIA', () => {
    expect(podeGerenciarUsuarios('PROPRIETARIO')).toBe(true);
    expect(podeGerenciarUsuarios('ADMIN')).toBe(true);
    expect(podeGerenciarUsuarios('SECRETARIA')).toBe(true);
  });

  it('não aparece para NUTRICIONISTA nem sem perfil (a API responde 403 em GET /usuarios)', () => {
    expect(podeGerenciarUsuarios('NUTRICIONISTA')).toBe(false);
    expect(podeGerenciarUsuarios(undefined)).toBe(false);
  });
});
