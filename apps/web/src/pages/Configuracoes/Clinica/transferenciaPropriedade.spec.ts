import type { UsuarioDaClinica } from '@/services/usuario';
import { destinosDaTransferencia } from './transferenciaPropriedade';

const usuario = (id: string, perfil: UsuarioDaClinica['perfil']): UsuarioDaClinica => ({
  id,
  nome: id,
  email: `${id}@nutri.com`,
  perfil,
  crn: null,
});

describe('destinosDaTransferencia (SAASN-202)', () => {
  const equipe = [
    usuario('dono', 'PROPRIETARIO'),
    usuario('admin', 'ADMIN'),
    usuario('nutri', 'NUTRICIONISTA'),
    usuario('secretaria', 'SECRETARIA'),
  ];

  it('deve oferecer só ADMIN e NUTRICIONISTA da equipe', () => {
    expect(destinosDaTransferencia(equipe, 'dono').map((u) => u.id)).toEqual(['admin', 'nutri']);
  });

  it('nunca deve oferecer o próprio usuário logado', () => {
    expect(destinosDaTransferencia(equipe, 'admin').map((u) => u.id)).toEqual(['nutri']);
  });

  it('deve devolver lista vazia quando não houver profissional para receber', () => {
    expect(destinosDaTransferencia([usuario('dono', 'PROPRIETARIO')], 'dono')).toEqual([]);
  });
});
