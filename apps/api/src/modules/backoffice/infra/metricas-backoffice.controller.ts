import type { Request, Response } from "express";
import { obterMetricas } from "./metricas-backoffice.service";

export async function obter(_req: Request, res: Response) {
  const data = await obterMetricas();
  return res.json({ success: true, data });
}
