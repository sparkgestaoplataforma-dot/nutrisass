import { Router } from 'express';
import { onboardingSchema, updateClinicaSchema, alterarTipoSchema } from '@nutricao/shared';
import { validate } from "@/shared/middlewares/validate";
import { authMiddleware, roleGuard } from "@/shared/middlewares/auth";
import { onboardingRateLimiter } from "@/shared/middlewares/rateLimiter";
import * as controller from './clinica.controller.js';

const clinicaRoutes = Router();

clinicaRoutes.post('/onboarding', onboardingRateLimiter, validate(onboardingSchema), controller.onboarding);
clinicaRoutes.get('/', authMiddleware, controller.getClinica);
clinicaRoutes.put('/', authMiddleware, roleGuard('ADMIN'), validate(updateClinicaSchema), controller.atualizarClinica);
clinicaRoutes.put('/tipo', authMiddleware, roleGuard('ADMIN'), validate(alterarTipoSchema), controller.alterarTipoClinica);

export { clinicaRoutes };
