import { zodResolver } from '@hookform/resolvers/zod';
import type { Resolver } from 'react-hook-form';
import { createUsuarioSchema, updateUsuarioSchema, type Perfil } from '@nutricao/shared';
import type { UsuarioDaClinica } from '@/services/usuario';
import { podeTrocarPerfil } from './permissoesUsuarios';

/**
 * Valores do formulário de usuários (SAASN-188), todos como a tela os edita. A validação
 * usa o mesmo contrato da API (`@nutricao/shared`):
 * - `criacao`: `createUsuarioSchema` (CPF obrigatório com dígitos verificadores);
 * - `edicao`: `updateUsuarioSchema` (CPF não é enviado; senha vazia mantém a atual).
 */
export interface FormularioUsuario {
  nome: string;
  email: string;
  cpf: string;
  senha: string;
  /**
   * Ausente na edição da linha do proprietário: o perfil dele não muda por aqui e o
   * `updateUsuarioSchema` recusa `PROPRIETARIO` (SAASN-200).
   */
  perfil?: Perfil | '';
  crn: string;
}

export type ModoFormularioUsuario = 'criacao' | 'edicao';

export interface ContextoFormularioUsuario {
  modo: ModoFormularioUsuario;
}

const resolverCriacao = zodResolver(createUsuarioSchema) as unknown as Resolver<FormularioUsuario>;
const resolverEdicao = zodResolver(updateUsuarioSchema) as unknown as Resolver<FormularioUsuario>;

/** Escolhe o schema pelo `context` do `useForm`, que acompanha o modo a cada render. */
export const resolverFormularioUsuario: Resolver<FormularioUsuario, ContextoFormularioUsuario> = (
  valores,
  contexto,
  opcoes,
) => (contexto?.modo === 'edicao' ? resolverEdicao : resolverCriacao)(valores, undefined, opcoes);

export function valoresNovoUsuario(perfisPermitidos: Perfil[]): FormularioUsuario {
  return {
    nome: '',
    email: '',
    cpf: '',
    senha: '',
    perfil: perfisPermitidos.includes('NUTRICIONISTA') ? 'NUTRICIONISTA' : (perfisPermitidos[0] ?? ''),
    crn: '',
  };
}

export function valoresEdicaoUsuario(usuario: UsuarioDaClinica): FormularioUsuario {
  return {
    nome: usuario.nome,
    email: usuario.email,
    cpf: '',
    senha: '',
    perfil: podeTrocarPerfil(usuario.perfil) ? usuario.perfil : undefined,
    crn: usuario.crn ?? '',
  };
}
