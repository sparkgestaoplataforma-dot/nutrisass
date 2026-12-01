import { Request, Response } from 'express';
import type { AuthUser } from '@nutricao/shared';
import { extrairBearerToken, getUsuarioAutenticado } from '@/shared/middlewares/auth';
import { loginUseCase } from '../application/login.usecase.js';
import { refreshUseCase } from '../application/refresh.usecase.js';
import { logoutUseCase } from '../application/logout.usecase.js';

export async function login(req: Request, res: Response) {
  const tokens = await loginUseCase(req.body);

  return res.json({
    success: true,
    data: tokens,
  });
}

export async function refresh(req: Request, res: Response) {
  const { refreshToken } = req.body;

  if (!refreshToken) {
    return res.status(400).json({
      success: false,
      message: 'Refresh token é obrigatório',
    });
  }

  const tokens = await refreshUseCase(refreshToken);

  return res.json({
    success: true,
    data: tokens,
  });
}

export async function logout(req: Request, res: Response) {
  const { userId, sid } = getUsuarioAutenticado(req);
  await logoutUseCase(userId, sid, extrairBearerToken(req));

  return res.json({
    success: true,
    message: 'Logout realizado com sucesso',
  });
}

export async function me(req: Request, res: Response) {
  const { userId, clinicaId, email, perfil, tipoClinica } = getUsuarioAutenticado(req);
  const data: AuthUser = { userId, clinicaId, email, perfil, tipoClinica };

  return res.json({
    success: true,
    data,
  });
}
