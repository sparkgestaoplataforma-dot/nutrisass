import type { ResolverOptions } from 'react-hook-form';
import {
  resolverFormularioUsuario,
  valoresEdicaoUsuario,
  valoresNovoUsuario,
  type FormularioUsuario,
} from './formularioUsuario';

const opcoes = { fields: {}, shouldUseNativeValidation: false } as ResolverOptions<FormularioUsuario>;

const novoValido: FormularioUsuario = {
  nome: 'Ana Souza',
  email: 'ana@clinica.com',
  cpf: '52998224725',
  senha: 'segredo1',
  perfil: 'NUTRICIONISTA',
  crn: '',
};

async function validar(modo: 'criacao' | 'edicao', valores: FormularioUsuario) {
  return resolverFormularioUsuario(valores, { modo }, opcoes);
}

describe('resolverFormularioUsuario — criação (createUsuarioSchema)', () => {
  it('aceita um cadastro completo e válido', async () => {
    const r = await validar('criacao', novoValido);
    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ nome: 'Ana Souza', email: 'ana@clinica.com', cpf: '52998224725' });
  });

  it('acusa nome curto, e-mail inválido e senha curta com as mensagens do contrato', async () => {
    const r = await validar('criacao', { ...novoValido, nome: 'A', email: 'ana', senha: '123' });
    expect(r.errors.nome?.message).toBe('Nome deve ter no mínimo 2 caracteres');
    expect(r.errors.email?.message).toBe('E-mail inválido');
    expect(r.errors.senha?.message).toBe('Senha deve ter no mínimo 6 caracteres');
  });

  it('exige CPF válido (dígitos verificadores)', async () => {
    const r = await validar('criacao', { ...novoValido, cpf: '11111111111' });
    expect(r.errors.cpf?.message).toBe('CPF inválido');
  });

  it('recusa formulário sem perfil (ator sem perfis permitidos)', async () => {
    const r = await validar('criacao', { ...novoValido, perfil: '' });
    expect(r.errors.perfil).toBeDefined();
  });

  it('limita o CRN a 30 caracteres', async () => {
    const r = await validar('criacao', { ...novoValido, crn: 'X'.repeat(31) });
    expect(r.errors.crn?.message).toBe('CRN deve ter no máximo 30 caracteres');
  });
});

describe('resolverFormularioUsuario — edição (updateUsuarioSchema)', () => {
  const edicao: FormularioUsuario = { ...novoValido, cpf: '', senha: '' };

  it('senha vazia mantém a atual e o CPF não é enviado', async () => {
    const r = await validar('edicao', edicao);
    expect(r.errors).toEqual({});
    expect(r.values).not.toHaveProperty('cpf');
    expect(r.values).toMatchObject({ senha: '' });
  });

  it('senha preenchida continua exigindo 6 caracteres', async () => {
    const r = await validar('edicao', { ...edicao, senha: '123' });
    expect(r.errors.senha?.message).toBe('Senha deve ter no mínimo 6 caracteres');
  });

  it('nome e e-mail apagados não passam', async () => {
    const r = await validar('edicao', { ...edicao, nome: '', email: '' });
    expect(r.errors.nome).toBeDefined();
    expect(r.errors.email).toBeDefined();
  });
});

describe('valores iniciais do formulário', () => {
  it('novo usuário: NUTRICIONISTA quando permitido, senão o primeiro perfil permitido', () => {
    expect(valoresNovoUsuario(['ADMIN', 'NUTRICIONISTA', 'SECRETARIA']).perfil).toBe('NUTRICIONISTA');
    expect(valoresNovoUsuario(['SECRETARIA']).perfil).toBe('SECRETARIA');
    expect(valoresNovoUsuario([]).perfil).toBe('');
    expect(valoresNovoUsuario(['SECRETARIA'])).toMatchObject({ nome: '', email: '', cpf: '', senha: '', crn: '' });
  });

  it('edição: carrega o usuário com senha vazia e CRN nulo como texto vazio', () => {
    const valores = valoresEdicaoUsuario({
      id: 'u1',
      nome: 'Bia',
      email: 'bia@clinica.com',
      perfil: 'SECRETARIA',
      crn: null,
    }, 'ADMIN');
    expect(valores).toEqual({
      nome: 'Bia',
      email: 'bia@clinica.com',
      cpf: '',
      senha: '',
      perfil: 'SECRETARIA',
      crn: '',
    });
  });
});

describe('edição da linha do proprietário (SAASN-200)', () => {
  const proprietario = {
    id: 'dono',
    nome: 'Dona Clínica',
    email: 'dona@clinica.com',
    perfil: 'PROPRIETARIO' as const,
    crn: 'CRN-3 1',
  };

  it('deve salvar a edição da linha do proprietário sem enviar o perfil', async () => {
    const valores = valoresEdicaoUsuario(proprietario, 'PROPRIETARIO');
    expect(valores.perfil).toBeUndefined();

    const r = await validar('edicao', { ...valores, nome: 'Dona Clínica Silva' });

    expect(r.errors).toEqual({});
    expect(r.values).toMatchObject({ nome: 'Dona Clínica Silva', email: 'dona@clinica.com' });
    expect((r.values as Partial<FormularioUsuario>).perfil).toBeUndefined();
  });

  it('o contrato de edição continua recusando o perfil PROPRIETARIO no payload', async () => {
    const r = await validar('edicao', { ...novoValido, cpf: '', senha: '', perfil: 'PROPRIETARIO' });
    expect(r.errors.perfil).toBeDefined();
  });
});

describe('edição do próprio cadastro pelo ADMIN (SAASN-201)', () => {
  it('não carrega o perfil: o ADMIN não troca o próprio perfil, só os dados pessoais', () => {
    const valores = valoresEdicaoUsuario(
      { id: 'adm', nome: 'Gestor', email: 'gestor@clinica.com', perfil: 'ADMIN', crn: null },
      'ADMIN',
    );
    expect(valores.perfil).toBeUndefined();
  });
});
