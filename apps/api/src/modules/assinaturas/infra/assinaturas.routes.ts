import { Router } from "express";
import { authMiddleware } from "@/shared/middlewares/auth";
import { obterMeusLimites } from "./assinaturas.controller.js";

/**
 * Rotas da assinatura da clínica (SAASN-209).
 *
 * `meus-limites` vale para todos os perfis (a SECRETARIA precisa saber se pode cadastrar
 * outra secretária) e não traz dado financeiro. Rotas com preço ou cobrança (Fases 2 e 4)
 * entram com `roleGuard("PROPRIETARIO")`.
 */
const assinaturasRoutes = Router();

assinaturasRoutes.use(authMiddleware);
assinaturasRoutes.get("/meus-limites", obterMeusLimites);

export { assinaturasRoutes };
