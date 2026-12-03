import { Router } from "express";
import { leituraHistoricoQuerySchema } from "@nutricao/shared";
import { authMiddleware } from "@/shared/middlewares/auth";
import { clinicalGuard } from "@/shared/middlewares/clinicalGuard";
import { validateQuery } from "@/shared/middlewares/validate";
import * as controller from "./avaliacoes.controller.js";

const router = Router();

router.use(authMiddleware);
router.use(clinicalGuard);

router.get("/:id", validateQuery(leituraHistoricoQuerySchema), controller.buscarPorId);
router.get("/:id/questionario", validateQuery(leituraHistoricoQuerySchema), controller.buscarComRespostas);

router.delete("/:id", controller.excluir);
export { router as avaliacoesRoutes };
