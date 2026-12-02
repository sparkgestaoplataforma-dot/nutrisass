import { Request, Response } from "express";
import type {
  DecidirConsentimentoInput,
  RevogarConsentimentoInput,
  ValidarTokenConsentimentoInput,
  VerificarIdentidadeConsentimentoInput,
} from "@nutricao/shared";
import * as service from "./consentimentos.service.js";

/**
 * Rotas PÚBLICAS do paciente. O token chega sempre no corpo (nunca na URL da API)
 * e nunca é devolvido nem registrado.
 */

function origem(req: Request): service.OrigemRequisicao {
  return { ip: req.ip ?? null, userAgent: req.get("user-agent") ?? null };
}

export async function validarToken(req: Request, res: Response) {
  const { token } = req.body as ValidarTokenConsentimentoInput;
  const data = await service.validarTokenConsentimento(token);
  return res.json({ success: true, data });
}

export async function verificarIdentidade(req: Request, res: Response) {
  const data = await service.verificarIdentidadeConsentimento(
    req.body as VerificarIdentidadeConsentimentoInput,
  );
  return res.json({ success: true, data });
}

export async function aceitar(req: Request, res: Response) {
  const data = await service.decidirConsentimento(
    req.body as DecidirConsentimentoInput,
    "ACEITO",
    origem(req),
  );
  return res.json({ success: true, data });
}

export async function recusar(req: Request, res: Response) {
  const data = await service.decidirConsentimento(
    req.body as DecidirConsentimentoInput,
    "RECUSADO",
    origem(req),
  );
  return res.json({ success: true, data });
}

export async function validarTokenRevogacao(req: Request, res: Response) {
  const { token } = req.body as ValidarTokenConsentimentoInput;
  const data = await service.validarTokenRevogacao(token);
  return res.json({ success: true, data });
}

export async function revogar(req: Request, res: Response) {
  const data = await service.revogarConsentimento(req.body as RevogarConsentimentoInput);
  return res.json({ success: true, data });
}
