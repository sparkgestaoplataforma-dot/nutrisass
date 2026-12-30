import type { Request, Response } from "express";
import { itemCatalogoParamsSchema } from "@nutricao/shared";
import { getOperador } from "@/shared/middlewares/operadorMiddleware";
import * as catalogoService from "./catalogo-backoffice.service";

const autorDaAcao = (req: Request) => ({ operadorId: getOperador(req).id, ip: req.ip });

export async function obter(_req: Request, res: Response) {
  const data = await catalogoService.obterCatalogoBackoffice();
  return res.json({ success: true, data });
}

export async function criarPlano(req: Request, res: Response) {
  const data = await catalogoService.criarPlano(req.body, autorDaAcao(req));
  return res.status(201).json({ success: true, data });
}

export async function editarPlano(req: Request, res: Response) {
  const { id } = itemCatalogoParamsSchema.parse(req.params);
  const data = await catalogoService.editarPlano(id, req.body, autorDaAcao(req));
  return res.json({ success: true, data });
}

export async function criarAdicional(req: Request, res: Response) {
  const data = await catalogoService.criarAdicional(req.body, autorDaAcao(req));
  return res.status(201).json({ success: true, data });
}

export async function editarAdicional(req: Request, res: Response) {
  const { id } = itemCatalogoParamsSchema.parse(req.params);
  const data = await catalogoService.editarAdicional(id, req.body, autorDaAcao(req));
  return res.json({ success: true, data });
}
