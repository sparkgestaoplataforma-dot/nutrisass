import type { Request, Response } from "express";
import { getOperador } from "@/shared/middlewares/operadorMiddleware";
import { loginOperadorUseCase } from "@/modules/backoffice/application/login-operador.usecase";

export async function login(req: Request, res: Response) {
  const data = await loginOperadorUseCase(req.body, req.ip);
  return res.json({ success: true, data });
}

export function me(req: Request, res: Response) {
  return res.json({ success: true, data: getOperador(req) });
}
