import { Response, Request } from "express";
import type { LeituraHistoricoQuery } from "@nutricao/shared";
import { getClinicaId } from "@/shared/middlewares/auth.js";
import * as service from "./avaliacoes.service.js";

export async function buscarPorId(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const id = req.params.id;
  const { pacienteId } = req.query as LeituraHistoricoQuery;

  const avaliacao = await service.pegarAvaliacaoPorId(id, clinicaId, pacienteId);

  return res.json({ success: true, data: avaliacao });
}

export async function buscarComRespostas(
  req: Request<{ id: string }>,
  res: Response,
) {
  const clinicaId = getClinicaId(req);
  const id = req.params.id;
  const { pacienteId } = req.query as LeituraHistoricoQuery;

  const avaliacao = await service.pegarAvaliacaoComRespostas(id, clinicaId, pacienteId);

  return res.json({ success: true, data: avaliacao });
}

export async function excluir(req: Request<{ id: string }>, res: Response) {
  const clinicaId = getClinicaId(req);
  const id = req.params.id;

  await service.excluirAvaliacao(id, clinicaId);

  return res.status(204).send();
}
