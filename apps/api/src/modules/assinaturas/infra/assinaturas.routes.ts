import { Router } from "express";
import { authMiddleware, proprietarioGuard } from "@/shared/middlewares/auth";
import { obterCatalogo, obterMeusLimites, obterMinhaAssinatura } from "./assinaturas.controller.js";

/**
 * Rotas da assinatura da clínica.
 *
 * - `meus-limites` (SAASN-209) vale para todos os perfis (a SECRETARIA precisa saber se pode
 *   cadastrar outra secretária) e não traz dado financeiro.
 * - `catalogo` (SAASN-236) é a vitrine: preço de tabela, igual para todo mundo.
 * - Rotas com preço contratado ou cobrança (`minha-assinatura`, SAASN-236, e as da Fase 4)
 *   entram com `proprietarioGuard`: só o PROPRIETARIO, também no modo AUTONOMO (o
 *   `roleGuard` liberaria qualquer perfil nesse modo).
 */
const assinaturasRoutes = Router();

assinaturasRoutes.use(authMiddleware);
assinaturasRoutes.get("/meus-limites", obterMeusLimites);
assinaturasRoutes.get("/catalogo", obterCatalogo);
assinaturasRoutes.get("/minha-assinatura", proprietarioGuard, obterMinhaAssinatura);

export { assinaturasRoutes };
