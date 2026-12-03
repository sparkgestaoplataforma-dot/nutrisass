import { Router } from 'express';
import { loginSchema, selecionarClinicaSchema } from '@nutricao/shared';
import { validate } from "@/shared/middlewares/validate";
import { authMiddleware, authSessaoMiddleware } from "@/shared/middlewares/auth";
import { loginRateLimiter, refreshRateLimiter } from "@/shared/middlewares/rateLimiter";
import * as controller from './auth.controller.js';

const router = Router();

router.post('/login', loginRateLimiter, validate(loginSchema), controller.login);
router.post('/refresh', refreshRateLimiter, controller.refresh);

// Rotas da própria sessão: funcionam com ou sem clínica ativa.
router.post('/logout', authSessaoMiddleware, controller.logout);
router.get('/clinicas', authSessaoMiddleware, controller.listarClinicas);
router.post(
  '/selecionar-clinica',
  authSessaoMiddleware,
  validate(selecionarClinicaSchema),
  controller.selecionarClinica,
);
router.post('/sair-clinica', authSessaoMiddleware, controller.sairDaClinica);

// Contexto da clínica ativa (exige clínica selecionada).
router.get('/me', authMiddleware, controller.me);

export { router as authRoutes };
