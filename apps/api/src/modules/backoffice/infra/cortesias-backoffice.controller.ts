import type { Request, Response } from "express";
import { cortesiaBackofficeParamsSchema, cortesiasBackofficeParamsSchema } from "@nutricao/shared";
import { getOperador } from "@/shared/middlewares/operadorMiddleware";
import * as cortesiasService from "./cortesias-backoffice.service";

const autorDaAcao = (req: Request) => ({ operadorId: getOperador(req).id, ip: req.ip });

export async function listar(req: Request, res: Response) {
  const { clinicaId } = cortesiasBackofficeParamsSchema.parse(req.params);
  const data = await cortesiasService.listarCortesias(clinicaId);
  return res.json({ success: true, data });
}

export async function conceder(req: Request, res: Response) {
  const { clinicaId } = cortesiasBackofficeParamsSchema.parse(req.params);
  const data = await cortesiasService.concederCortesia(clinicaId, req.body, autorDaAcao(req));
  return res.status(201).json({ success: true, data });
}

export async function alterar(req: Request, res: Response) {
  const { clinicaId, cortesiaId } = cortesiaBackofficeParamsSchema.parse(req.params);
  const data = await cortesiasService.alterarCortesia(clinicaId, cortesiaId, req.body, autorDaAcao(req));
  return res.json({ success: true, data });
}

export async function encerrar(req: Request, res: Response) {
  const { clinicaId, cortesiaId } = cortesiaBackofficeParamsSchema.parse(req.params);
  const data = await cortesiasService.encerrarCortesia(clinicaId, cortesiaId, req.body, autorDaAcao(req));
  return res.json({ success: true, data });
}
