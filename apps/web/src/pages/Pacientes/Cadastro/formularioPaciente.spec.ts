import { FORMULARIO_VAZIO, validarFormularioPaciente, type FormularioPaciente } from './formularioPaciente';

const preenchido: FormularioPaciente = {
  ...FORMULARIO_VAZIO,
  nome: 'Maria',
  whatsapp: '11999998888',
  cpf: '52998224725',
  sexo: 'FEMININO',
  dataNascimento: '1990-05-20',
  cep: '58000000',
};

describe('validarFormularioPaciente', () => {
  it('novo: envia a identidade global (CPF, sexo, nascimento) e a ficha da clínica', () => {
    const r = validarFormularioPaciente('novo', preenchido);
    expect(r.ok).toBe(true);
    if (r.ok && r.payload.modo === 'novo') {
      expect(r.payload.dados).toMatchObject({ cpf: '52998224725', sexo: 'FEMININO', dataNascimento: '1990-05-20' });
    }
  });

  it('novo: CPF inválido bloqueia o cadastro', () => {
    const r = validarFormularioPaciente('novo', { ...preenchido, cpf: '11111111111' });
    expect(r).toEqual({ ok: false, erros: [{ campo: 'cpf', mensagem: 'CPF inválido' }] });
  });

  it('vínculo: o CPF localiza a identidade; sexo e nascimento nunca são enviados', () => {
    const r = validarFormularioPaciente('vinculo', preenchido);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.dados).toMatchObject({ cpf: '52998224725', nome: 'Maria', cep: '58000000' });
      expect(r.payload.dados).not.toHaveProperty('sexo');
      expect(r.payload.dados).not.toHaveProperty('dataNascimento');
    }
  });

  it('edição: somente a ficha da clínica (CPF legado inválido não bloqueia a edição)', () => {
    const r = validarFormularioPaciente('edicao', { ...preenchido, cpf: '11111111111' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload.dados).not.toHaveProperty('cpf');
      expect(r.payload.dados).not.toHaveProperty('sexo');
      expect(r.payload.dados).not.toHaveProperty('dataNascimento');
      // Campo apagado na tela é enviado como null (limpar), sem afetar os não enviados.
      expect(r.payload.dados).toMatchObject({ nome: 'Maria', email: null });
    }
  });

  it('edição: nome e WhatsApp continuam obrigatórios', () => {
    const r = validarFormularioPaciente('edicao', { ...preenchido, nome: '', whatsapp: '' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.erros.map((e) => e.campo).sort()).toEqual(['nome', 'whatsapp']);
  });
});
