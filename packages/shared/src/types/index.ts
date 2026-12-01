import type { Perfil, TipoClinica } from "../constants/enums.js";

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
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
 * É o formato devolvido por `GET /auth/me`.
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
