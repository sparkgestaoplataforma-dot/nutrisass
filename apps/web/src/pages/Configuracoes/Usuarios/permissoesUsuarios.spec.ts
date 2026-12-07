import { perfisConcedidosPor, podeEditarUsuario, podeExcluirUsuario } from './permissoesUsuarios';

describe('permissões da tela de usuários (SAASN-175)', () => {
  it('ADMIN concede qualquer perfil', () => {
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

  it('ADMIN edita qualquer usuário', () => {
    expect(podeEditarUsuario('ADMIN', 'NUTRICIONISTA')).toBe(true);
    expect(podeEditarUsuario('ADMIN', 'ADMIN')).toBe(true);
  });

  it('só ADMIN exclui usuários (a rota de exclusão é roleGuard ADMIN)', () => {
    expect(podeExcluirUsuario('ADMIN')).toBe(true);
    expect(podeExcluirUsuario('SECRETARIA')).toBe(false);
    expect(podeExcluirUsuario(undefined)).toBe(false);
  });
});
