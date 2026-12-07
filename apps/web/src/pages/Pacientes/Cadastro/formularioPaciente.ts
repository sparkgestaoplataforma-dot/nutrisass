import {
  createPacienteSchema,
  updatePacienteSchema,
  vincularPacienteSchema,
  type CreatePacienteInput,
  type UpdatePacienteInput,
  type VincularPacienteInput,
} from '@nutricao/shared';

/**
 * Valores do formulário de paciente (todos como texto, como a tela os edita). O
 * contrato enviado à API depende do modo:
 * - `novo`: identidade global (CPF, sexo, nascimento) + ficha desta clínica;
 * - `vinculo`: paciente existente — CPF (só para localizar) + ficha desta clínica;
 *   sexo e nascimento nunca são enviados;
 * - `edicao`: somente a ficha desta clínica (CPF, sexo e nascimento não são enviados).
 */
export interface FormularioPaciente {
  nome: string;
  email: string;
  telefone: string;
  whatsapp: string;
  sexo: '' | 'MASCULINO' | 'FEMININO';
  dataNascimento: string;
  identidade: string;
  ufIdentidade: string;
  orgaoExpedidor: string;
  cpf: string;
  cep: string;
  endereco: string;
  bairro: string;
  municipio: string;
  uf: string;
  profissao: string;
  escolaridade: string;
  nomeMae: string;
  convenioId: string;
  numeroCarteira: string;
  validadeCarteira: string;
}

export type ModoFormulario = 'novo' | 'vinculo' | 'edicao';

export const FORMULARIO_VAZIO: FormularioPaciente = {
  nome: '',
  email: '',
  telefone: '',
  whatsapp: '',
  sexo: '',
  dataNascimento: '',
  identidade: '',
  ufIdentidade: '',
  orgaoExpedidor: '',
  cpf: '',
  cep: '',
  endereco: '',
  bairro: '',
  municipio: '',
  uf: '',
  profissao: '',
  escolaridade: '',
  nomeMae: '',
  convenioId: '',
  numeroCarteira: '',
  validadeCarteira: '',
};

/** Na edição, nome e WhatsApp continuam obrigatórios na tela. */
const edicaoSchema = updatePacienteSchema.required({ nome: true, whatsapp: true });

const CAMPOS = new Set<string>(Object.keys(FORMULARIO_VAZIO));

function ehCampoDoFormulario(campo: unknown): campo is keyof FormularioPaciente {
  return typeof campo === 'string' && CAMPOS.has(campo);
}

export type ErrosFormulario = Array<{ campo: keyof FormularioPaciente; mensagem: string }>;

export type PayloadFormulario =
  | { modo: 'novo'; dados: CreatePacienteInput }
  | { modo: 'vinculo'; dados: VincularPacienteInput }
  | { modo: 'edicao'; dados: UpdatePacienteInput };

export type ResultadoValidacao = { ok: true; payload: PayloadFormulario } | { ok: false; erros: ErrosFormulario };

/** Primeiro erro de cada campo do formulário. */
function errosDe(issues: ReadonlyArray<{ path: ReadonlyArray<string | number>; message: string }>): ErrosFormulario {
  const erros: ErrosFormulario = [];
  for (const issue of issues) {
    const campo = issue.path[0];
    if (ehCampoDoFormulario(campo) && !erros.some((e) => e.campo === campo)) {
      erros.push({ campo, mensagem: issue.message });
    }
  }
  return erros;
}

/** Valida os valores da tela com o contrato do modo e monta o payload da API. */
export function validarFormularioPaciente(modo: ModoFormulario, valores: FormularioPaciente): ResultadoValidacao {
  if (modo === 'edicao') {
    // CPF, sexo e nascimento são globais: nunca seguem na edição da ficha.
    const { cpf: _cpf, sexo: _sexo, dataNascimento: _nascimento, ...ficha } = valores;
    const r = edicaoSchema.safeParse(ficha);
    return r.success ? { ok: true, payload: { modo, dados: r.data } } : { ok: false, erros: errosDe(r.error.issues) };
  }

  if (modo === 'vinculo') {
    const { sexo: _sexo, dataNascimento: _nascimento, ...ficha } = valores;
    const r = vincularPacienteSchema.safeParse(ficha);
    return r.success ? { ok: true, payload: { modo, dados: r.data } } : { ok: false, erros: errosDe(r.error.issues) };
  }

  const r = createPacienteSchema.safeParse(valores);
  return r.success ? { ok: true, payload: { modo, dados: r.data } } : { ok: false, erros: errosDe(r.error.issues) };
}
