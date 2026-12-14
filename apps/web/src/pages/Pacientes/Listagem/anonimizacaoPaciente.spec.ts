import { descricaoConfirmacaoAnonimizacao, podeAnonimizarPaciente } from './anonimizacaoPaciente';

describe('podeAnonimizarPaciente (SAASN-195)', () => {
  for (const perfil of ['PROPRIETARIO', 'ADMIN'] as const) {
    it(`permite ${perfil} em clínica (SAASN-201)`, () => {
      expect(podeAnonimizarPaciente({ perfil, tipoClinica: 'CLINICA' })).toBe(true);
    });
  }

  for (const perfil of ['SECRETARIA', 'NUTRICIONISTA'] as const) {
    it(`nega ${perfil} em clínica`, () => {
      expect(podeAnonimizarPaciente({ perfil, tipoClinica: 'CLINICA' })).toBe(false);
    });
  }

  it('permite qualquer perfil em clínica AUTONOMO', () => {
    expect(podeAnonimizarPaciente({ perfil: 'NUTRICIONISTA', tipoClinica: 'AUTONOMO' })).toBe(true);
  });

  it('nega sem clínica selecionada', () => {
    expect(podeAnonimizarPaciente(null)).toBe(false);
  });
});

describe('descricaoConfirmacaoAnonimizacao (SAASN-195)', () => {
  it('pede confirmação sem citar agendamentos quando não há futuros', () => {
    const texto = descricaoConfirmacaoAnonimizacao('Maria', 0);
    expect(texto).toContain('Tem certeza que deseja anonimizar a ficha de Maria?');
    expect(texto).not.toContain('agendamento');
  });

  it('avisa que o único agendamento futuro também será apagado', () => {
    expect(descricaoConfirmacaoAnonimizacao('Maria', 1)).toContain(
      'O agendamento futuro deste paciente também será apagado.',
    );
  });

  it('informa quantos agendamentos futuros serão apagados', () => {
    expect(descricaoConfirmacaoAnonimizacao('Maria', 3)).toContain(
      'Os 3 agendamentos futuros deste paciente também serão apagados.',
    );
  });
});
