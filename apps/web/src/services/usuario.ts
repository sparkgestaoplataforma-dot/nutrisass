import type {
  ApiResponse,
  CreateUsuarioInput,
  UpdateUsuarioInput,
  UpdateMeuPerfilInput,
  Perfil,
} from "@nutricao/shared";
import { api } from "./api";

export interface nutricionista {
  id: string;
  clinicaId: string;
  nome: string;
  email: string;
  senha: string;
  perfil: string;
  crn?: string | null;
  criadoEm: string;
  atualizadoEm: string;
}

export interface MeuPerfil {
  id: string;
  nome: string;
  email: string;
  perfil: string;
  crn: string | null;
}

export async function obterMeuPerfil(): Promise<MeuPerfil> {
  const { data } = await api.get<ApiResponse<MeuPerfil>>("/usuarios/meu-perfil");
  return data.data!;
}

export async function atualizarMeuPerfil(payload: UpdateMeuPerfilInput): Promise<MeuPerfil> {
  const { data } = await api.put<ApiResponse<MeuPerfil>>("/usuarios/meu-perfil", payload);
  return data.data!;
}

/**
 * Solicita o link de redefinição de senha. A API responde a mesma mensagem exista ou não
 * uma conta com o e-mail.
 */
export async function esqueciSenha(email: string): Promise<string> {
  const { data: res } = await api.post<ApiResponse>("/usuarios/esqueci-senha", { email });
  return res.message ?? "";
}

/** Redefine a senha com o token do link recebido por e-mail (uso único). */
export async function redefinirSenha(token: string, novaSenha: string): Promise<string> {
  const { data: res } = await api.post<ApiResponse>("/usuarios/redefinir-senha", { token, novaSenha });
  return res.message ?? "";
}

export async function listarApenasNutricionistas(clinicaId: string) {
  const { data: res } = await api.get<ApiResponse<nutricionista[]>>(
    `/usuarios/nutricionistas/clinicaId/${clinicaId!}`,
  );
  return res.data!;
}

/** Usuário com vínculo ativo na clínica, como `GET /usuarios` devolve. */
export interface UsuarioDaClinica {
  id: string;
  nome: string;
  email: string;
  perfil: Perfil;
  crn: string | null;
}

export async function listarUsuarios(): Promise<UsuarioDaClinica[]> {
  const { data } = await api.get<ApiResponse<UsuarioDaClinica[]>>("/usuarios");
  return data.data ?? [];
}

export async function criarUsuario(payload: CreateUsuarioInput) {
  const { data } = await api.post("/usuarios", payload);
  return data.data;
}

export async function editarUsuario(id: string, payload: UpdateUsuarioInput) {
  const { data } = await api.put(`/usuarios/${id}`, payload);
  return data.data;
}

export async function excluirUsuario(id: string) {
  const { data } = await api.delete(`/usuarios/${id}`);
  return data;
}
