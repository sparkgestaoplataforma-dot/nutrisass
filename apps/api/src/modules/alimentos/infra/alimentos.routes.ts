import { Router } from "express";
import { alimentoSchema } from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { authMiddleware, roleGuard } from "@/shared/middlewares/auth";
import { clinicalGuard } from "@/shared/middlewares/clinicalGuard";
import * as controller from "./alimentos.controller.js";

const router = Router();

router.use(authMiddleware);

router.get("/", controller.listar);
// Antes de "/:id". Só PROPRIETARIO e ADMIN (ou modo AUTONOMO), como GET /pacientes/inativos:
// a lista traz nomes de pacientes excluídos (SAASN-241).
router.get("/vagas-presas", roleGuard("ADMIN"), controller.listarVagasPresas);
router.post("/:id/liberar-vaga", roleGuard("ADMIN"), controller.liberarVaga);
router.get("/:id", controller.buscarPorId);
// Escrita restrita a perfis clínicos (PROPRIETARIO/ADMIN/NUTRICIONISTA; AUTONOMO libera todos).
router.post("/", clinicalGuard, validate(alimentoSchema), controller.criar);
router.put("/:id", clinicalGuard, validate(alimentoSchema), controller.atualizar);
router.delete("/:id", clinicalGuard, controller.excluir);

export { router as alimentosRoutes };
