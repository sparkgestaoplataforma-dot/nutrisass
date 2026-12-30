import { Request, Response } from "express";
import type { RedefinirSenhaInput, VerifyEmailInput } from "@nutricao/shared";
import { getClinicaId, getUsuarioAutenticado, getUsuarioId } from "@/shared/middlewares/auth";
import { derrubarSockets } from "@/shared/providers/derrubar-sockets";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import * as service from "./usuarios.service.js";

export async function meuPerfil(req: Request, res: Response) {
  const usuarioId = getUsuarioId(req);
  const clinicaId = getClinicaId(req);
  const perfil = await service.obterMeuPerfil(usuarioId, clinicaId);
  return res.json({ success: true, data: perfil });
}

export async function atualizarMeuPerfil(req: Request, res: Response) {
  const usuarioId = getUsuarioId(req);
  const clinicaId = getClinicaId(req);
  const perfil = await service.atualizarMeuPerfil(usuarioId, clinicaId, req.body);
  return res.json({ success: true, data: perfil });
}

export async function listar(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const usuarios = await service.pegarUsuarios(clinicaId);
  return res.json({ success: true, data: usuarios });
}

export async function listarNutricionistas(req: Request, res: Response) {
  const clinicaId = getClinicaId(req);
  const buscarNutricionistas = await service.pegarTodosNutricionistas(clinicaId);
  return res.json({
    success: true,
    data: buscarNutricionistas
  });
}

export async function criar(req: Request, res: Response) {
  const { clinicaId, userId } = getUsuarioAutenticado(req);
  const usuario = await service.criarUsuario(clinicaId, req.body, { usuarioId: userId });
  return res.status(201).json({ success: true, data: usuario });
}

export async function editar(req: Request<{ id: string }>, res: Response) {
  const { clinicaId, userId } = getUsuarioAutenticado(req);
  const { id } = req.params;
  const usuario = await service.editarUsuario(id, clinicaId, req.body, { usuarioId: userId });
  return res.json({ success: true, data: usuario });
}

export async function excluir(req: Request<{ id: string }>, res: Response) {
  const { clinicaId, userId } = getUsuarioAutenticado(req);
  const { id } = req.params;
  const resultado = await service.excluirUsuario(id, clinicaId, { usuarioId: userId });
  derrubarSockets(caixaNotificacoes(id, clinicaId));
  return res.json({ success: true, ...resultado });
}

/** Resposta idêntica exista ou não o e-mail: não revela quais e-mails estão cadastrados. */
export async function esqueciSenha(req: Request, res: Response) {
  const { email } = req.body as VerifyEmailInput;
  await service.solicitarRedefinicaoSenha(email);
  return res.json({
    success: true,
    message: "Se houver uma conta com este e-mail, enviaremos um link para redefinir a senha.",
  });
}

export async function redefinirSenha(req: Request, res: Response) {
  const { token, novaSenha } = req.body as RedefinirSenhaInput;
  await service.redefinirSenhaComToken(token, novaSenha);
  return res.json({ success: true, message: "Senha alterada com sucesso." });
}

