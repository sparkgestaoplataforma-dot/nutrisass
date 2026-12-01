import type { Perfil, TipoClinica } from "../constants/enums.js";
import type { CodigoErro } from "../constants/erros.js";

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  /** Código estável para erros que o cliente precisa tratar de forma específica. */
  codigo?: CodigoErro;
  errors?: Record<string, string[]>;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/**
 * Contexto autenticado de uma sessão: identidade global (`userId`, `email`)
 * operando em UMA clínica ativa. `perfil` e `tipoClinica` são resolvidos pelo
 * servidor a partir do vínculo `ClinicaUsuario` ATIVO — nunca do JWT nem do cliente.
 * É o formato devolvido por `GET /auth/me`, disponível somente depois que uma
 * clínica é selecionada (`POST /auth/selecionar-clinica`).
 */
export interface AuthUser {
  userId: string;
  clinicaId: string;
  email: string;
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

/** @deprecated Use `AuthUser`. Mantido enquanto o frontend migra para o novo contrato. */
export type TokenPayload = AuthUser;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

/** Clínica em que o usuário possui vínculo válido (vínculo ATIVO e clínica ativa). */
export interface ClinicaDisponivel {
  clinicaId: string;
  nome: string;
  logomarca: string | null;
  /** Perfil do usuário NAQUELA clínica (pode variar entre clínicas). */
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

/** Resposta de `GET /auth/clinicas`: quem está autenticado e onde pode entrar. */
export interface ClinicasDisponiveis {
  usuario: { nome: string; email: string };
  clinicas: ClinicaDisponivel[];
}


export type NotificationType = "AGENDAMENTO" | "SISTEMA" | "USUARIO";

export interface Notificacao {
  id: string;
  tipo: NotificationType;
  titulo: string;
  mensagem: string;
  agendamentoId?: string;
  pacienteId?: string;
  createdAt: string;
  lida?: boolean;
}
