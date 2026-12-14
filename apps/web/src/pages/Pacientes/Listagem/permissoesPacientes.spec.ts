import { podeExcluirPaciente } from './permissoesPacientes';

describe('exclusão de paciente por perfil (SAASN-201)', () => {
  it('não deve exibir Excluir paciente para NUTRICIONISTA e SECRETARIA no modo CLINICA', () => {
    expect(podeExcluirPaciente('NUTRICIONISTA', false)).toBe(false);
    expect(podeExcluirPaciente('SECRETARIA', false)).toBe(false);
    expect(podeExcluirPaciente(undefined, false)).toBe(false);
  });

  it('deve exibir Excluir paciente para PROPRIETARIO e ADMIN', () => {
    expect(podeExcluirPaciente('PROPRIETARIO', false)).toBe(true);
    expect(podeExcluirPaciente('ADMIN', false)).toBe(true);
  });

  it('no modo AUTONOMO o único usuário exclui', () => {
    expect(podeExcluirPaciente('PROPRIETARIO', true)).toBe(true);
    expect(podeExcluirPaciente('NUTRICIONISTA', true)).toBe(true);
  });
});
