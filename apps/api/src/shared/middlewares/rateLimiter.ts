import rateLimit, { ipKeyGenerator } from "express-rate-limit";

/**
 * Regra 02, §4.4: cada rota pública tem a PRÓPRIA instância de limiter (as contagens
 * não se somam). Nunca reaproveite uma instância em outra rota: crie outra aqui.
 * O `route-authorization-matrix.spec.ts` falha se uma instância for compartilhada.
 */

/** Limite padrão das rotas públicas: 30 req/min por IP, em uma instância nova a cada chamada. */
function limiterPublicoPadrao() {
  return rateLimit({
    windowMs: 60 * 1000, // 1 minuto
    max: 30,
    standardHeaders: true, // Retorna headers RateLimit-* (RFC 6585)
    legacyHeaders: false,
    message: {
      success: false,
      message: "Muitas requisições. Tente novamente em alguns instantes.",
    },
  });
}

/** `POST /usuarios/esqueci-senha`. */
export const esqueciSenhaRateLimiter = limiterPublicoPadrao();

/** `POST /usuarios/redefinir-senha`. */
export const redefinirSenhaRateLimiter = limiterPublicoPadrao();

/** `GET /questionarios/:id` (questionário público aberto pelo paciente). */
export const questionarioPublicoRateLimiter = limiterPublicoPadrao();

/** `POST /pacientes/:id/questionarios/:questionarioId/avaliacoes` (resposta do paciente). */
export const respostaQuestionarioRateLimiter = limiterPublicoPadrao();

/** `GET /pacientes/:id/questionarios/:questionarioId/nome`: contra varredura de ids (SAASN-190). */
export const nomePacienteQuestionarioRateLimiter = limiterPublicoPadrao();

/**
 * Fluxo público de consentimento (validação de identidade, aceite, recusa e
 * revogação): limite mais restrito por IP, somado ao bloqueio por solicitação após
 * tentativas de identidade malsucedidas. ÚNICA exceção à instância por rota: uma
 * cota só para as rotas de `/consentimentos`, que são passos de um mesmo fluxo.
 */
export const consentimentoRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
  },
});

/**
 * Consulta de CPF no cadastro de pacientes (rota autenticada): limita por usuário
 * da sessão para dificultar a enumeração de CPFs.
 */
export const consultaCpfRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.userId ?? ipKeyGenerator(req.ip ?? ""),
  message: {
    success: false,
    message: "Muitas consultas de CPF. Aguarde alguns instantes.",
  },
});

/**
 * Login: contra força bruta de senha. Só tentativas malsucedidas contam
 * (10 a cada 15 min por IP); logins bem-sucedidos não consomem a cota.
 */
export const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitas tentativas de login. Aguarde alguns minutos e tente novamente.",
  },
});

/**
 * Login do operador da plataforma (`POST /backoffice/auth/login`): mesmos limites do login das
 * clínicas, com contagem própria (SAASN-239).
 */
export const backofficeLoginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitas tentativas de acesso ao painel. Aguarde alguns minutos e tente novamente.",
  },
});

/** Renovação de sessão: 30 req/min por IP, com contagem própria (não somada a outras rotas). */
export const refreshRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitas requisições. Tente novamente em alguns instantes.",
  },
});

/** Onboarding público (cadastro de clínica): 5 cadastros por hora por IP. */
export const onboardingRateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitos cadastros a partir desta rede. Tente novamente mais tarde.",
  },
});
