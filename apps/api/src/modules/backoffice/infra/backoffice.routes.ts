import { Router } from "express";
import { loginSchema } from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import { backofficeLoginRateLimiter } from "@/shared/middlewares/rateLimiter";
import * as authController from "./backoffice-auth.controller";
import { catalogoBackofficeRoutes } from "./catalogo-backoffice.routes";
import { assinaturasBackofficeRoutes } from "./assinaturas-backoffice.routes";
import { clinicasBackofficeRoutes } from "./clinicas-backoffice.routes";
import { metricasBackofficeRoutes } from "./metricas-backoffice.routes";
import { cortesiasBackofficeRoutes } from "./cortesias-backoffice.routes";

/**
 * Painel do operador da plataforma (regra 05 §5). Não usa o `authMiddleware` das clínicas:
 * fora o login, toda rota daqui exige o `operadorMiddleware`.
 */
const router = Router();

router.post("/auth/login", backofficeLoginRateLimiter, validate(loginSchema), authController.login);
router.get("/auth/me", operadorMiddleware, authController.me);
router.use("/clinicas", assinaturasBackofficeRoutes);
router.use("/clinicas", clinicasBackofficeRoutes);
router.use("/metricas", metricasBackofficeRoutes);
router.use("/clinicas", cortesiasBackofficeRoutes);
router.use("/catalogo", catalogoBackofficeRoutes);

export { router as backofficeRoutes };
