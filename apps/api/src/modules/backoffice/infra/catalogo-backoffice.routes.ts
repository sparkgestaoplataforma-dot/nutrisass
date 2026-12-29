import { Router } from "express";
import { criarAdicionalSchema, criarPlanoSchema, editarAdicionalSchema, editarPlanoSchema } from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./catalogo-backoffice.controller";

/** `/api/backoffice/catalogo` (SAASN-246). Não há exclusão: o item sai de venda com `ativo = false`. */
const router = Router();

router.get("/", operadorMiddleware, controller.obter);
router.post("/planos", operadorMiddleware, validate(criarPlanoSchema), controller.criarPlano);
router.put("/planos/:id", operadorMiddleware, validate(editarPlanoSchema), controller.editarPlano);
router.post("/adicionais", operadorMiddleware, validate(criarAdicionalSchema), controller.criarAdicional);
router.put("/adicionais/:id", operadorMiddleware, validate(editarAdicionalSchema), controller.editarAdicional);

export { router as catalogoBackofficeRoutes };
