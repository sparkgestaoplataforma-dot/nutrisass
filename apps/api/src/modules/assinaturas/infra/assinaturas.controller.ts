import type { Request, Response } from "express";
import { getClinicaId } from "@/shared/middlewares/auth";
import * as service from "./assinaturas.service.js";

/** `GET /api/assinaturas/meus-limites` (SAASN-209): limites e uso da clínica da sessão. */
export async function obterMeusLimites(req: Request, res: Response) {
  const dados = await service.obterMeusLimites(getClinicaId(req));

  return res.json({
    success: true,
    data: dados,
  });
}
