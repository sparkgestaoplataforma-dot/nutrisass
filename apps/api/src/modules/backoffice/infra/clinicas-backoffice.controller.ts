import type { Request, Response } from "express";
import { clinicaBackofficeParamsSchema, type ListarClinicasBackofficeQuery } from "@nutricao/shared";
import * as clinicasService from "./clinicas-backoffice.service";

export async function listar(req: Request, res: Response) {
  // Já validada e convertida pelo `validateQuery` da rota.
  const query = req.query as unknown as ListarClinicasBackofficeQuery;
  const data = await clinicasService.listarClinicas(query);
  return res.json({ success: true, data });
}

export async function detalhar(req: Request, res: Response) {
  const { clinicaId } = clinicaBackofficeParamsSchema.parse(req.params);
  const data = await clinicasService.detalharClinica(clinicaId);
  return res.json({ success: true, data });
}
