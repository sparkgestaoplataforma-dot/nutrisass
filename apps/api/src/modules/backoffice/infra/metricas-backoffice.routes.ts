import { Router } from "express";
import { operadorMiddleware } from "@/shared/middlewares/operadorMiddleware";
import * as controller from "./metricas-backoffice.controller";

/** `/api/backoffice/metricas` (SAASN-249): só números agregados da plataforma. */
const router = Router();

router.get("/", operadorMiddleware, controller.obter);

export { router as metricasBackofficeRoutes };
