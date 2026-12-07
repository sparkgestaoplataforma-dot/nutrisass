import { Router } from "express";
import {
  decidirConsentimentoSchema,
  revogarConsentimentoSchema,
  validarTokenConsentimentoSchema,
  verificarIdentidadeConsentimentoSchema,
} from "@nutricao/shared";
import { validate } from "@/shared/middlewares/validate";
import { consentimentoRateLimiter } from "@/shared/middlewares/rateLimiter";
import * as controller from "./consentimentos.controller.js";

/**
 * Fluxo PÚBLICO do termo de compartilhamento (sem login do paciente), separado das
 * rotas de questionário. Todas as rotas usam POST com o token no corpo, limite por
 * IP e validação Zod. As operações da CLÍNICA (solicitar e consultar a situação)
 * ficam em `/pacientes/:id/compartilhamento`, autenticadas.
 */
const router = Router();

router.use(consentimentoRateLimiter);

router.post("/validar", validate(validarTokenConsentimentoSchema), controller.validarToken);
router.post(
  "/identidade",
  validate(verificarIdentidadeConsentimentoSchema),
  controller.verificarIdentidade,
);
router.post("/aceitar", validate(decidirConsentimentoSchema), controller.aceitar);
router.post("/recusar", validate(decidirConsentimentoSchema), controller.recusar);
router.post(
  "/revogacao/validar",
  validate(validarTokenConsentimentoSchema),
  controller.validarTokenRevogacao,
);
router.post("/revogar", validate(revogarConsentimentoSchema), controller.revogar);

export { router as consentimentosRoutes };
