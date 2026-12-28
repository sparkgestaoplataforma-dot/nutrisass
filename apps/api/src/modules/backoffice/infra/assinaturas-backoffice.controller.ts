import type { Request, Response } from "express";
import { assinaturaBackofficeParamsSchema } from "@nutricao/shared";
import { getOperador } from "@/shared/middlewares/operadorMiddleware";
import * as service from "./assinaturas-backoffice.service";

export async function obter(req: Request, res: Response) {
  const { clinicaId } = assinaturaBackofficeParamsSchema.parse(req.params);
  const data = await service.obterAssinatura(clinicaId);
  return res.json({ success: true, data });
}

export async function trocar(req: Request, res: Response) {
  const { clinicaId } = assinaturaBackofficeParamsSchema.parse(req.params);
  const data = await service.trocarAssinatura(clinicaId, req.body, { operadorId: getOperador(req).id, ip: req.ip });
  return res.json({ success: true, data });
}
