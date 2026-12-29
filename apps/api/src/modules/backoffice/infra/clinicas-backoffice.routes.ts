import { Router } from "express";
import {
  alterarSituacaoClinicaSchema,
  alterarSituacaoVinculoSchema,
  listarClinicasBackofficeQuerySchema,
  transferirPropriedadeBackofficeSchema,
} from "@nutricao/shared";
import { validate, validateQuery } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./clinicas-backoffice.controller";

/** `/api/backoffice/clinicas` (SAASN-245 e SAASN-251): consulta e ações do operador. */
const router = Router();

router.get("/", operadorMiddleware, validateQuery(listarClinicasBackofficeQuerySchema), controller.listar);
router.get("/:clinicaId", operadorMiddleware, controller.detalhar);
router.patch(
  "/:clinicaId/situacao",
  operadorMiddleware,
  validate(alterarSituacaoClinicaSchema),
  controller.alterarSituacaoClinica,
);
router.patch(
  "/:clinicaId/usuarios/:usuarioId/situacao",
  operadorMiddleware,
  validate(alterarSituacaoVinculoSchema),
  controller.alterarSituacaoVinculo,
);
router.post(
  "/:clinicaId/transferir-propriedade",
  operadorMiddleware,
  validate(transferirPropriedadeBackofficeSchema),
  controller.transferirPropriedade,
);

export { router as clinicasBackofficeRoutes };
