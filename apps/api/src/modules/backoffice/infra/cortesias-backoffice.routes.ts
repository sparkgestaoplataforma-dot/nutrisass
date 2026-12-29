import { Router } from "express";
import { alterarCortesiaSchema, concederCortesiaSchema, encerrarCortesiaSchema } from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./cortesias-backoffice.controller";

/** Cortesias de uma clínica (SAASN-248). Montado em `/api/backoffice/clinicas`. */
const router = Router();

router.get("/:clinicaId/cortesias", operadorMiddleware, controller.listar);
router.post("/:clinicaId/cortesias", operadorMiddleware, validate(concederCortesiaSchema), controller.conceder);
router.patch("/:clinicaId/cortesias/:cortesiaId", operadorMiddleware, validate(alterarCortesiaSchema), controller.alterar);
router.post(
  "/:clinicaId/cortesias/:cortesiaId/encerrar",
  operadorMiddleware,
  validate(encerrarCortesiaSchema),
  controller.encerrar,
);

export { router as cortesiasBackofficeRoutes };
