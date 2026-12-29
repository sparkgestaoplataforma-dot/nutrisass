import type * as limiters from "@/shared/middlewares/rateLimiter";

/**
 * Matriz de autorização de TODAS as rotas da API (SAASN-212).
 *
 * `route-authorization-matrix.spec.ts` percorre as rotas registradas no `app` e falha
 * se alguma não estiver declarada aqui (ou se uma declaração não existir mais no app).
 * Para cada rota, o teste confere por HTTP a decisão de acesso declarada.
 *
 * Toda rota nova precisa entrar nesta matriz, no mesmo PR, com uma decisão explícita:
 * - `publica`: sem token. Obrigatório um limiter próprio de `rateLimiter.ts` (regra 02, §4.4):
 *   uma instância por rota, exceto a cota única das rotas de `/consentimentos`.
 * - `sessao`: só exige sessão autenticada (`authSessaoMiddleware`), com ou sem clínica.
 * - `clinica`: exige clínica selecionada (`authMiddleware`); `permitidos` são os perfis
 *   que passam pelos guards em `TipoClinica.CLINICA`. Os demais recebem `403`.
 *   Fonte da decisão: tabela da regra 02, §3 (`.agents/rules/02-regras-negocio-seguranca.md`).
 *   O guard vem antes do `validate(...)`: o perfil negado é testado com corpo inválido e
 *   precisa receber `403`, nunca `422` com o formato esperado (SAASN-217).
 * - `operador`: rota do painel do operador da plataforma (`operadorMiddleware`, regra 05 §5).
 *   Toda rota de `/api/backoffice` é `operador`, menos o login, que é `publica`; o token de
 *   clínica recebe `401` nela, e o do operador recebe `401` nas rotas das clínicas (SAASN-239).
 * - `infra`: fora de `/api`, sem dado nenhum (ex.: probe de saúde). O spec falha se uma
 *   rota `infra` estiver em `/api`: lá, rota sem token é `publica` e exige limiter.
 *
 * Esta matriz só cobre as travas da ROTA (autenticação, `roleGuard`, `clinicalGuard`).
 * Restrições por alvo (ex.: ADMIN não edita outro ADMIN) e o isolamento por `clinicaId`
 * continuam testados nos specs dos services e em `clinical-authorization.spec.ts`.
 */

export type Perfil = "PROPRIETARIO" | "ADMIN" | "NUTRICIONISTA" | "SECRETARIA";
export const PERFIS: readonly Perfil[] = ["PROPRIETARIO", "ADMIN", "NUTRICIONISTA", "SECRETARIA"];

export type NomeLimiter = keyof typeof limiters;

/** Chave da rota: método HTTP + caminho completo como registrado no Express. */
export type ChaveRota = `${"GET" | "POST" | "PUT" | "PATCH" | "DELETE"} /${string}`;

export type DeclaracaoRota =
  | { acesso: "infra"; motivo: string }
  | { acesso: "publica"; limiter: NomeLimiter }
  | { acesso: "sessao" }
  | { acesso: "clinica"; permitidos: readonly Perfil[] }
  | { acesso: "operador" };

// Grupos de perfis da tabela da regra 02, §3 (o PROPRIETARIO pode tudo).
const TODOS = { acesso: "clinica", permitidos: PERFIS } as const;
/** Dados clínicos e catálogos clínicos (`clinicalGuard` / `roleGuard('ADMIN', 'NUTRICIONISTA')`). */
const CLINICOS = { acesso: "clinica", permitidos: ["PROPRIETARIO", "ADMIN", "NUTRICIONISTA"] } as const;
/** Gestão: excluir/anonimizar paciente, convênios (escrita), vagas presas (`roleGuard('ADMIN')`). */
const GESTAO = { acesso: "clinica", permitidos: ["PROPRIETARIO", "ADMIN"] } as const;
/** Gestão de usuários: listar, criar e editar (`roleGuard('ADMIN', 'SECRETARIA')`). */
const GESTAO_USUARIOS = { acesso: "clinica", permitidos: ["PROPRIETARIO", "ADMIN", "SECRETARIA"] } as const;
/** Dados e modo da clínica, transferência de propriedade (`roleGuard('PROPRIETARIO')`). */
const SO_PROPRIETARIO = { acesso: "clinica", permitidos: ["PROPRIETARIO"] } as const;
const SESSAO = { acesso: "sessao" } as const;
/** Painel do operador da plataforma (`operadorMiddleware`). */
const OPERADOR = { acesso: "operador" } as const;

function publica(limiter: NomeLimiter): DeclaracaoRota {
  return { acesso: "publica", limiter };
}

export const MATRIZ_ROTAS: Record<ChaveRota, DeclaracaoRota> = {
  // ----- Infra -----
  "GET /health": { acesso: "infra", motivo: "Probe de saúde do deploy: sem dados, sem autenticação." },

  // ----- Auth -----
  "POST /api/auth/login": publica("loginRateLimiter"),
  "POST /api/auth/refresh": publica("refreshRateLimiter"),
  "POST /api/auth/logout": SESSAO,
  "GET /api/auth/clinicas": SESSAO,
  "POST /api/auth/selecionar-clinica": SESSAO,
  "POST /api/auth/sair-clinica": SESSAO,
  "GET /api/auth/me": TODOS,

  // ----- Clínica -----
  "POST /api/clinica/onboarding": publica("onboardingRateLimiter"),
  "GET /api/clinica": TODOS,
  "PUT /api/clinica": SO_PROPRIETARIO,
  "PUT /api/clinica/tipo": SO_PROPRIETARIO,
  "POST /api/clinica/proprietario": SO_PROPRIETARIO,

  // ----- Dashboard e relatórios (sem relações clínicas para a SECRETARIA) -----
  "GET /api/dashboard": TODOS,
  "GET /api/relatorios": TODOS,

  // ----- Agenda -----
  "GET /api/agendamentos": TODOS,
  "GET /api/agendamentos/:id/guia-tiss": TODOS,
  "POST /api/agendamentos": TODOS,
  "PUT /api/agendamentos/:id": TODOS,
  "PATCH /api/agendamentos/:id/status": TODOS,
  "DELETE /api/agendamentos/:id": TODOS,

  // ----- Pacientes -----
  "POST /api/pacientes/:id/questionarios/:questionarioId/avaliacoes": publica("respostaQuestionarioRateLimiter"),
  "GET /api/pacientes/:id/questionarios/:questionarioId/nome": publica("nomePacienteQuestionarioRateLimiter"),
  "GET /api/pacientes": TODOS,
  "GET /api/pacientes/inativos": GESTAO,
  "POST /api/pacientes/verificar-cpf": TODOS,
  "POST /api/pacientes/vincular": TODOS,
  "GET /api/pacientes/:id/avaliacoes": CLINICOS,
  "GET /api/pacientes/:id": TODOS,
  "POST /api/pacientes": TODOS,
  "PUT /api/pacientes/:id": TODOS,
  "PATCH /api/pacientes/:id/identidade": TODOS,
  "GET /api/pacientes/:id/compartilhamento": TODOS,
  "POST /api/pacientes/:id/compartilhamento/solicitar": TODOS,
  "DELETE /api/pacientes/:id": GESTAO,
  "GET /api/pacientes/:id/anonimizacao/previa": GESTAO,
  "POST /api/pacientes/:id/anonimizar": GESTAO,

  // ----- Convênios (SECRETARIA só lê) -----
  "GET /api/convenios": TODOS,
  "POST /api/convenios": GESTAO,
  "PUT /api/convenios/:id": GESTAO,
  "DELETE /api/convenios/:id": GESTAO,

  // ----- Prontuário (clinicalGuard) -----
  "GET /api/prontuario/:pacienteId/evolucoes": CLINICOS,
  "POST /api/prontuario/:pacienteId/evolucoes": CLINICOS,
  "PUT /api/prontuario/evolucoes/:id": CLINICOS,
  "DELETE /api/prontuario/evolucoes/:id": CLINICOS,
  "GET /api/prontuario/:pacienteId/medidas": CLINICOS,
  "POST /api/prontuario/:pacienteId/medidas": CLINICOS,
  "PUT /api/prontuario/medidas/:id": CLINICOS,
  "DELETE /api/prontuario/medidas/:id": CLINICOS,

  // ----- Exames -----
  "GET /api/exames/base": TODOS,
  "POST /api/exames/base": CLINICOS,
  "PUT /api/exames/base/:id": CLINICOS,
  // Exceção à linha "Catálogos clínicos" da regra 02, §3 (SAASN-216): o NUTRICIONISTA
  // cria e edita exame base, mas excluir é só da gestão (roleGuard('ADMIN')).
  "DELETE /api/exames/base/:id": GESTAO,
  "GET /api/exames/paciente/:pacienteId": CLINICOS,
  "POST /api/exames/paciente/:pacienteId": CLINICOS,
  "POST /api/exames/paciente/:pacienteId/externo": CLINICOS,
  "DELETE /api/exames/:id": CLINICOS,
  "POST /api/exames/resultado": CLINICOS,

  // ----- Usuários -----
  "POST /api/usuarios/esqueci-senha": publica("esqueciSenhaRateLimiter"),
  "POST /api/usuarios/redefinir-senha": publica("redefinirSenhaRateLimiter"),
  "GET /api/usuarios/meu-perfil": TODOS,
  "PUT /api/usuarios/meu-perfil": TODOS,
  "GET /api/usuarios/nutricionistas/clinicaId/:clinicaId": TODOS,
  "GET /api/usuarios": GESTAO_USUARIOS,
  "POST /api/usuarios": GESTAO_USUARIOS,
  "PUT /api/usuarios/:id": GESTAO_USUARIOS,
  "DELETE /api/usuarios/:id": GESTAO,

  // ----- Questionários (estrutura é catálogo clínico) -----
  "GET /api/questionarios/:id": publica("questionarioPublicoRateLimiter"),
  "GET /api/questionarios": TODOS,
  "POST /api/questionarios": CLINICOS,
  "POST /api/questionarios/default": CLINICOS,
  "POST /api/questionarios/:questionarioId/modulos": CLINICOS,
  "POST /api/questionarios/:questionarioId/regras": CLINICOS,
  "GET /api/questionarios/:id/titulos-escolha": CLINICOS,
  "POST /api/questionarios/:id/titulos-escolha": CLINICOS,
  "PUT /api/questionarios/:id/titulos-escolha/:nota": CLINICOS,
  "DELETE /api/questionarios/:id/titulos-escolha/:nota": CLINICOS,
  "PUT /api/questionarios/:id": CLINICOS,
  "DELETE /api/questionarios/:id": CLINICOS,

  // ----- Módulos de questionário -----
  "POST /api/modulos/:moduloId/perguntas": CLINICOS,
  "PUT /api/modulos/:moduloId": CLINICOS,
  "DELETE /api/modulos/:moduloId": CLINICOS,
  "PUT /api/modulos/:moduloId/perguntas/:perguntaId": CLINICOS,
  "DELETE /api/modulos/:moduloId/perguntas/:perguntaId": CLINICOS,

  // ----- Avaliações respondidas (clinicalGuard) -----
  "GET /api/avaliacoes/:id": CLINICOS,
  "GET /api/avaliacoes/:id/questionario": CLINICOS,
  "DELETE /api/avaliacoes/:id": CLINICOS,

  // ----- Planos alimentares (clinicalGuard) -----
  "GET /api/planos-alimentares": CLINICOS,
  "GET /api/planos-alimentares/:id": CLINICOS,
  "POST /api/planos-alimentares": CLINICOS,
  "PUT /api/planos-alimentares/:id": CLINICOS,
  "DELETE /api/planos-alimentares/:id": CLINICOS,

  // ----- Alimentos (leitura livre; escrita é catálogo clínico) -----
  "GET /api/alimentos": TODOS,
  // Traz nomes de pacientes excluídos: mesmo grupo de GET /pacientes/inativos (SAASN-241).
  "GET /api/alimentos/vagas-presas": GESTAO,
  "POST /api/alimentos/:id/liberar-vaga": GESTAO,
  "GET /api/alimentos/:id": TODOS,
  "POST /api/alimentos": CLINICOS,
  "PUT /api/alimentos/:id": CLINICOS,
  "DELETE /api/alimentos/:id": CLINICOS,

  // ----- Assinatura da clínica: limites e uso sem dado financeiro (SAASN-209), vitrine de -----
  // ----- planos para todos e preço contratado só para o proprietário (SAASN-236)        -----
  "GET /api/assinaturas/meus-limites": TODOS,
  "GET /api/assinaturas/catalogo": TODOS,
  "GET /api/assinaturas/minha-assinatura": SO_PROPRIETARIO,

  // ----- Notificações do próprio usuário -----
  "GET /api/notificacoes/usuario": TODOS,
  "DELETE /api/notificacoes/usuario": TODOS,
  "PATCH /api/notificacoes/usuario/lidas": TODOS,
  "PATCH /api/notificacoes/usuario/:id/lida": TODOS,
  "DELETE /api/notificacoes/usuario/:id": TODOS,

  // ----- Consentimento do paciente (fluxo público por token) -----
  "POST /api/consentimentos/validar": publica("consentimentoRateLimiter"),
  "POST /api/consentimentos/identidade": publica("consentimentoRateLimiter"),
  "POST /api/consentimentos/aceitar": publica("consentimentoRateLimiter"),
  "POST /api/consentimentos/recusar": publica("consentimentoRateLimiter"),
  "POST /api/consentimentos/revogacao/validar": publica("consentimentoRateLimiter"),
  "POST /api/consentimentos/revogar": publica("consentimentoRateLimiter"),

  // ----- Painel do operador da plataforma (SAASN-239, SAASN-245) -----
  "POST /api/backoffice/auth/login": publica("backofficeLoginRateLimiter"),
  "GET /api/backoffice/auth/me": OPERADOR,
  "GET /api/backoffice/clinicas/:clinicaId/assinatura": OPERADOR,
  "PUT /api/backoffice/clinicas/:clinicaId/assinatura": OPERADOR,
  "GET /api/backoffice/clinicas": OPERADOR,
  "GET /api/backoffice/clinicas/:clinicaId": OPERADOR,
  "GET /api/backoffice/metricas": OPERADOR,
  "GET /api/backoffice/clinicas/:clinicaId/cortesias": OPERADOR,
  "POST /api/backoffice/clinicas/:clinicaId/cortesias": OPERADOR,
  "PATCH /api/backoffice/clinicas/:clinicaId/cortesias/:cortesiaId": OPERADOR,
  "POST /api/backoffice/clinicas/:clinicaId/cortesias/:cortesiaId/encerrar": OPERADOR,
  "GET /api/backoffice/catalogo": OPERADOR,
  "POST /api/backoffice/catalogo/planos": OPERADOR,
  "PUT /api/backoffice/catalogo/planos/:id": OPERADOR,
  "POST /api/backoffice/catalogo/adicionais": OPERADOR,
  "PUT /api/backoffice/catalogo/adicionais/:id": OPERADOR,
  "PATCH /api/backoffice/clinicas/:clinicaId/situacao": OPERADOR,
  "PATCH /api/backoffice/clinicas/:clinicaId/usuarios/:usuarioId/situacao": OPERADOR,
  "POST /api/backoffice/clinicas/:clinicaId/transferir-propriedade": OPERADOR,
};
