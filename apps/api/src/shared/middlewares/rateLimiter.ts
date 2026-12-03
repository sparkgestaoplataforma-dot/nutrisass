import rateLimit, { ipKeyGenerator } from "express-rate-limit";

/**
 * Rate limiter para endpoints públicos sensíveis (30 req/min por IP).
 * Aplicar apenas em rotas sem authMiddleware.
 */
export const publicRateLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minuto
  max: 30,
  standardHeaders: true, // Retorna headers RateLimit-* (RFC 6585)
  legacyHeaders: false,
  message: {
    success: false,
    message: "Muitas requisições. Tente novamente em alguns instantes.",
  },
});

/**
 * Fluxo público de consentimento (validação de identidade, aceite, recusa e
 * revogação): limite mais restrito por IP, somado ao bloqueio por solicitação após
 * tentativas de identidade malsucedidas.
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
