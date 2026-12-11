import {
  perfisConcedidosPor,
  podeEditarUsuario,
  podeExcluirUsuario,
  podeTrocarPerfil,
} from './permissoesUsuarios';

describe('permissões da tela de usuários (SAASN-175)', () => {
  it('ADMIN concede qualquer perfil, exceto PROPRIETARIO', () => {
    expect(perfisConcedidosPor('ADMIN')).toEqual(['ADMIN', 'NUTRICIONISTA', 'SECRETARIA']);
  });

  it('SECRETARIA só concede o perfil SECRETARIA', () => {
    expect(perfisConcedidosPor('SECRETARIA')).toEqual(['SECRETARIA']);
  });

  it('perfil desconhecido não concede nada', () => {
    expect(perfisConcedidosPor(undefined)).toEqual([]);
  });

  it('SECRETARIA só edita usuários SECRETARIA', () => {
    expect(podeEditarUsuario('SECRETARIA', 'SECRETARIA')).toBe(true);
    expect(podeEditarUsuario('SECRETARIA', 'NUTRICIONISTA')).toBe(false);
    expect(podeEditarUsuario('SECRETARIA', 'ADMIN')).toBe(false);
  });

  it('ADMIN edita qualquer usuário, menos o proprietário', () => {
    expect(podeEditarUsuario('ADMIN', 'NUTRICIONISTA')).toBe(true);
    expect(podeEditarUsuario('ADMIN', 'ADMIN')).toBe(true);
    expect(podeEditarUsuario('ADMIN', 'PROPRIETARIO')).toBe(false);
  });

  it('só ADMIN exclui usuários (a rota de exclusão é roleGuard ADMIN)', () => {
    expect(podeExcluirUsuario('ADMIN', 'NUTRICIONISTA')).toBe(true);
    expect(podeExcluirUsuario('SECRETARIA', 'SECRETARIA')).toBe(false);
    expect(podeExcluirUsuario(undefined, 'SECRETARIA')).toBe(false);
  });
});

describe('proprietário da clínica (SAASN-200)', () => {
  it('tem os poderes atuais do ADMIN: concede ADMIN, NUTRICIONISTA e SECRETARIA, nunca PROPRIETARIO', () => {
    expect(perfisConcedidosPor('PROPRIETARIO')).toEqual(['ADMIN', 'NUTRICIONISTA', 'SECRETARIA']);
  });

  it('edita e exclui os demais usuários', () => {
    expect(podeEditarUsuario('PROPRIETARIO', 'ADMIN')).toBe(true);
    expect(podeEditarUsuario('PROPRIETARIO', 'SECRETARIA')).toBe(true);
    expect(podeExcluirUsuario('PROPRIETARIO', 'ADMIN')).toBe(true);
  });

  it('não deve exibir excluir nem troca de perfil na linha do proprietário', () => {
    expect(podeExcluirUsuario('PROPRIETARIO', 'PROPRIETARIO')).toBe(false);
    expect(podeExcluirUsuario('ADMIN', 'PROPRIETARIO')).toBe(false);
    expect(podeTrocarPerfil('PROPRIETARIO')).toBe(false);
    expect(podeTrocarPerfil('ADMIN')).toBe(true);
  });

  it('só o próprio proprietário edita a linha dele (dados pessoais)', () => {
    expect(podeEditarUsuario('PROPRIETARIO', 'PROPRIETARIO', { alvoEhOAtor: true })).toBe(true);
    expect(podeEditarUsuario('PROPRIETARIO', 'PROPRIETARIO')).toBe(false);
    expect(podeEditarUsuario('SECRETARIA', 'PROPRIETARIO')).toBe(false);
  });
});
