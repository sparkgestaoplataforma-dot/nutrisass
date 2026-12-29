import type { MembroEquipeBackoffice } from '@nutricao/shared';
import { acaoDoVinculo, destinosDaTransferencia } from './acoesClinica';

const membro = (
  usuarioId: string,
  perfil: MembroEquipeBackoffice['perfil'],
  status: MembroEquipeBackoffice['status'] = 'ATIVO',
): MembroEquipeBackoffice => ({
  usuarioId,
  nome: usuarioId,
  email: `${usuarioId}@nutri.com`,
  perfil,
  status,
  motivoInativacao: status === 'INATIVO' ? 'MANUAL' : null,
  inativadoEm: status === 'INATIVO' ? '2026-12-01T12:00:00.000Z' : null,
});

describe('acaoDoVinculo (SAASN-255)', () => {
  it('o proprietário não pode ser inativado', () => {
    expect(acaoDoVinculo(membro('dono', 'PROPRIETARIO'), 'CLINICA')).toBeNull();
    expect(acaoDoVinculo(membro('dono', 'PROPRIETARIO'), 'AUTONOMO')).toBeNull();
  });

  for (const perfil of ['ADMIN', 'NUTRICIONISTA', 'SECRETARIA'] as const) {
    it(`${perfil}: inativa quem está ativo e reativa quem está inativo`, () => {
      expect(acaoDoVinculo(membro('u', perfil), 'CLINICA')).toBe('INATIVAR');
      expect(acaoDoVinculo(membro('u', perfil, 'INATIVO'), 'CLINICA')).toBe('REATIVAR');
    });
  }

  it('no modo Autônomo a API recusa reativar, mas inativar continua valendo', () => {
    expect(acaoDoVinculo(membro('u', 'ADMIN', 'INATIVO'), 'AUTONOMO')).toBeNull();
    expect(acaoDoVinculo(membro('u', 'ADMIN'), 'AUTONOMO')).toBe('INATIVAR');
  });
});

describe('destinosDaTransferencia do operador (SAASN-255)', () => {
  const equipe = [
    membro('dono', 'PROPRIETARIO'),
    membro('admin', 'ADMIN'),
    membro('nutri', 'NUTRICIONISTA'),
    membro('secretaria', 'SECRETARIA'),
    membro('admin-inativo', 'ADMIN', 'INATIVO'),
  ];

  it('oferece só ADMIN e NUTRICIONISTA ativos', () => {
    expect(destinosDaTransferencia(equipe).map((m) => m.usuarioId)).toEqual(['admin', 'nutri']);
  });

  it('clínica sem proprietário não tem o que transferir (a API responde 409)', () => {
    expect(destinosDaTransferencia(equipe.slice(1))).toEqual([]);
  });
});
