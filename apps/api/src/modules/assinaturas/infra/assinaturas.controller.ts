import type { Request, Response } from "express";
import { getUsuarioAutenticado } from "@/shared/middlewares/auth";
import * as service from "./assinaturas.service.js";
import * as catalogo from "./catalogo.service.js";

/** `GET /api/assinaturas/meus-limites` (SAASN-209): limites e uso da clínica da sessão. */
export async function obterMeusLimites(req: Request, res: Response) {
  const { clinicaId, perfil, tipoClinica } = getUsuarioAutenticado(req);
  const dados = await service.obterMeusLimites(clinicaId, { perfil, tipoClinica });

  return res.json({
    success: true,
    data: dados,
  });
}

/** `GET /api/assinaturas/catalogo` (SAASN-236): vitrine de planos e adicionais, para todos os perfis. */
export async function obterCatalogo(_req: Request, res: Response) {
  const dados = await catalogo.obterCatalogo();

  return res.json({
    success: true,
    data: dados,
  });
}

/** `GET /api/assinaturas/minha-assinatura` (SAASN-236): preços contratados da clínica da sessão. */
export async function obterMinhaAssinatura(req: Request, res: Response) {
  const { clinicaId } = getUsuarioAutenticado(req);
  const dados = await catalogo.obterMinhaAssinatura(clinicaId);

  return res.json({
    success: true,
    data: dados,
  });
}
