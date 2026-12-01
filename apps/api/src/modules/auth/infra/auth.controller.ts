import { Request, Response } from 'express';
import type { AuthUser, SelecionarClinicaInput } from '@nutricao/shared';
import { extrairBearerToken, getSessao, getUsuarioAutenticado } from '@/shared/middlewares/auth';
import { loginUseCase } from '../application/login.usecase.js';
import { refreshUseCase } from '../application/refresh.usecase.js';
import { logoutUseCase } from '../application/logout.usecase.js';
import {
  listarClinicasDisponiveisUseCase,
  sairDaClinicaUseCase,
  selecionarClinicaUseCase,
  type ContextoSessao,
} from '../application/clinica-sessao.usecase.js';

function contextoSessao(req: Request): ContextoSessao {
  const { userId, sid } = getSessao(req);
  return { userId, sid, accessToken: extrairBearerToken(req) };
}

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
  const { userId, sid } = getSessao(req);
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

export async function listarClinicas(req: Request, res: Response) {
  const data = await listarClinicasDisponiveisUseCase(getSessao(req).userId);
  return res.json({ success: true, data });
}

export async function selecionarClinica(req: Request, res: Response) {
  const { clinicaId } = req.body as SelecionarClinicaInput;
  const tokens = await selecionarClinicaUseCase(contextoSessao(req), clinicaId);
  return res.json({ success: true, data: tokens });
}

export async function sairDaClinica(req: Request, res: Response) {
  const tokens = await sairDaClinicaUseCase(contextoSessao(req));
  return res.json({ success: true, data: tokens });
}
