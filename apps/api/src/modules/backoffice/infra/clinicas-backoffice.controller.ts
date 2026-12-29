import type { Request, Response } from "express";
import {
  clinicaBackofficeParamsSchema,
  vinculoBackofficeParamsSchema,
  type ListarClinicasBackofficeQuery,
} from "@nutricao/shared";
import { getOperador } from "@/shared/middlewares/operadorMiddleware";
import { derrubarSockets } from "@/shared/providers/derrubar-sockets";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import * as clinicasService from "./clinicas-backoffice.service";

function autorDaAcao(req: Request) {
  return { operadorId: getOperador(req).id, ip: req.ip };
}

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

export async function alterarSituacaoClinica(req: Request, res: Response) {
  const { clinicaId } = clinicaBackofficeParamsSchema.parse(req.params);
  const data = await clinicasService.alterarSituacaoClinica(clinicaId, req.body, autorDaAcao(req));
  if (!data.ativa) derrubarSockets(`clinica:${clinicaId}`);
  return res.json({ success: true, data });
}

export async function alterarSituacaoVinculo(req: Request, res: Response) {
  const { clinicaId, usuarioId } = vinculoBackofficeParamsSchema.parse(req.params);
  const data = await clinicasService.alterarSituacaoVinculo(clinicaId, usuarioId, req.body, autorDaAcao(req));
  if (data.status === "INATIVO") derrubarSockets(caixaNotificacoes(usuarioId, clinicaId));
  return res.json({ success: true, data });
}

export async function transferirPropriedade(req: Request, res: Response) {
  const { clinicaId } = clinicaBackofficeParamsSchema.parse(req.params);
  const data = await clinicasService.transferirPropriedade(clinicaId, req.body, autorDaAcao(req));
  return res.json({ success: true, data });
}
