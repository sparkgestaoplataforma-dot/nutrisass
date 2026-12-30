import type { MotivoInativacao, Perfil, StatusAssinatura, StatusVinculo, TipoClinica } from "../constants/enums.js";
import type { CodigoErro } from "../constants/erros.js";
import type { ChaveCota, ChaveRecurso, CotasClinica, EfeitoAdicional, RecursosClinica } from "../constants/limites.js";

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

/** Operador da plataforma logado: resposta de `GET /backoffice/auth/me` (SAASN-239). */
export interface OperadorAutenticado {
  id: string;
  nome: string;
  email: string;
}

/** Resposta de `POST /backoffice/auth/login`. Sem refresh token: expirou, faz login de novo. */
export interface SessaoOperador {
  accessToken: string;
  operador: OperadorAutenticado;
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

/** Limite e uso atual de uma cota da clínica. `limite: null` = ilimitado. */
export interface UsoCota {
  limite: number | null;
  uso: number;
}

/**
 * Resposta de `GET /api/assinaturas/meus-limites` (SAASN-209): limites efetivos e uso
 * atual da clínica da sessão, para a interface antecipar o `402`. Lida por todos os
 * perfis, por isso não traz preço nem gateway, e a cobrança só aparece ao PROPRIETARIO.
 */
export interface MeusLimites {
  /**
   * Status da assinatura. Para quem não é PROPRIETARIO (também no modo AUTONOMO),
   * `EM_TOLERANCIA` e `CANCELAMENTO_AGENDADO` chegam como `ATIVA`.
   */
  status: StatusAssinatura;
  /** Plano que vale para a clínica agora (o Gratuito quando `status` é `GRATUITO`). */
  plano: { codigo: string; nome: string };
  /** ISO 8601; só para o PROPRIETARIO, quando a assinatura está `EM_TOLERANCIA`. */
  toleranciaAte: string | null;
  quotas: Record<ChaveCota, UsoCota>;
  features: Record<ChaveRecurso, boolean>;
}

/** Plano da vitrine (`GET /api/assinaturas/catalogo`, SAASN-236), com o preço de tabela atual. */
export interface PlanoCatalogo {
  codigo: string;
  nome: string;
  descricao: string;
  precoCentavos: number;
  ordemExibicao: number;
  /** Plano em destaque na vitrine (âncora de preço). */
  destaqueAncora: boolean;
  /** `null` = ilimitado. */
  cotas: CotasClinica;
  recursos: RecursosClinica;
}

/** Adicional da vitrine (SAASN-236). Indisponível aparece como "em breve", sem preço. */
export interface AdicionalCatalogo {
  codigo: string;
  nome: string;
  descricao: string;
  multiplicavel: boolean;
  efeito: EfeitoAdicional;
  disponivel: boolean;
  /** `null` quando `disponivel` é `false`. */
  precoCentavos: number | null;
}

/** Resposta de `GET /api/assinaturas/catalogo` (SAASN-236): lida por todos os perfis. */
export interface CatalogoAssinaturas {
  /** Só os planos ativos, na ordem de exibição. */
  planos: PlanoCatalogo[];
  adicionais: AdicionalCatalogo[];
}

/** Adicional contratado pela clínica, com o preço da contratação (SAASN-236). */
export interface AdicionalDaAssinatura {
  codigo: string;
  nome: string;
  quantidade: number;
  precoUnitarioContratadoCentavos: number;
  /** Sai da assinatura no fim do ciclo atual (ainda é cobrado neste ciclo). */
  removerNoFimDoCiclo: boolean;
}

/**
 * Resposta de `GET /api/assinaturas/minha-assinatura` (SAASN-236): a assinatura da clínica
 * da sessão com os preços contratados (*grandfathering*), nunca os do catálogo. Dado
 * financeiro: só o PROPRIETARIO lê, também no modo AUTONOMO.
 */
export interface MinhaAssinatura {
  status: StatusAssinatura;
  plano: { codigo: string; nome: string; precoContratadoCentavos: number };
  adicionais: AdicionalDaAssinatura[];
  /** Plano contratado + Σ quantidade × preço unitário contratado dos adicionais. */
  totalMensalCentavos: number;
  /** Dia do mês da cobrança (1 a 28); `null` no Gratuito. */
  diaVencimento: number | null;
  /** ISO 8601: fim do ciclo atual; `null` no Gratuito. */
  proximoVencimento: string | null;
  /** ISO 8601; preenchido só quando a assinatura está `EM_TOLERANCIA`. */
  toleranciaAte: string | null;
}

/**
 * Item de `GET /api/backoffice/clinicas` (SAASN-245). Só dados cadastrais e a assinatura da
 * clínica: o painel do operador nunca recebe dado de paciente (regra 05 §5).
 */
export interface ClinicaBackoffice {
  id: string;
  nome: string;
  cnpj: string | null;
  tipo: TipoClinica;
  /** `false` = clínica suspensa. */
  ativa: boolean;
  /** ISO 8601. */
  criadoEm: string;
  /** Plano contratado; o Gratuito quando a clínica não tem assinatura. */
  plano: { codigo: string; nome: string };
  status: StatusAssinatura;
  proprietario: { usuarioId: string; nome: string; email: string } | null;
}

/** Pessoa da equipe no detalhe da clínica: sem CPF e sem os vínculos dela com outras clínicas. */
export interface MembroEquipeBackoffice {
  usuarioId: string;
  nome: string;
  email: string;
  perfil: Perfil;
  status: StatusVinculo;
  /** Preenchidos só com o vínculo `INATIVO`. */
  motivoInativacao: MotivoInativacao | null;
  /** ISO 8601. */
  inativadoEm: string | null;
}

/** Uso da clínica em números. Nunca nomes nem registros individuais (LGPD, regra 05 §5). */
export interface ContadoresClinicaBackoffice {
  pacientesAtivos: number;
  pacientesInativos: number;
  agendamentos: number;
  /** Planos alimentares de pacientes, sem os modelos. */
  planosAlimentares: number;
  modelosPlanoAlimentar: number;
  questionariosAtivos: number;
}

/** Resposta de `GET /api/backoffice/clinicas/:clinicaId` (SAASN-245). */
export interface ClinicaDetalheBackoffice extends ClinicaBackoffice {
  telefone: string | null;
  email: string | null;
  endereco: string | null;
  equipe: MembroEquipeBackoffice[];
  contadores: ContadoresClinicaBackoffice;
  /** Os mesmos limites que o proprietário vê em `/assinaturas/meus-limites`. */
  limites: MeusLimites;
}
