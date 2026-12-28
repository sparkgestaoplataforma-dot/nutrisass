import { Router } from "express";
import { listarClinicasBackofficeQuerySchema } from "@nutricao/shared";
import { validateQuery } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./clinicas-backoffice.controller";

/** `/api/backoffice/clinicas` (SAASN-245): cadastro, equipe e contadores agregados. */
const router = Router();

router.get("/", operadorMiddleware, validateQuery(listarClinicasBackofficeQuerySchema), controller.listar);
router.get("/:clinicaId", operadorMiddleware, controller.detalhar);

export { router as clinicasBackofficeRoutes };
