import { Router } from "express";
import { trocarAssinaturaSchema } from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./assinaturas-backoffice.controller";

/** Plano e adicionais de uma clínica (SAASN-247). Montado em `/api/backoffice/clinicas`. */
const router = Router();

router.get("/:clinicaId/assinatura", operadorMiddleware, controller.obter);
router.put("/:clinicaId/assinatura", operadorMiddleware, validate(trocarAssinaturaSchema), controller.trocar);

export { router as assinaturasBackofficeRoutes };
