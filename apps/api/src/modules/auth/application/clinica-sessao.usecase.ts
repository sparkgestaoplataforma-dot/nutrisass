import type { AuthTokens, ClinicasDisponiveis } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import {
  buscarVinculoUsuarioAtivo,
  listarClinicasAtivasDoUsuario,
} from "@/modules/vinculos/infra/vinculos.service";
import { emitirSessao, revogarAccessToken, sessaoAberta } from "./sessao.js";

/**
 * Escolha da clínica ativa da sessão (tela de seleção após o login).
 *
 * A clínica ativa é contexto da SESSÃO, não da identidade: selecionar ou sair de
 * uma clínica reemite os tokens no mesmo `sid`, substituindo o refresh token e
 * revogando o access token anterior — nenhum token do contexto anterior continua
 * válido. O vínculo é sempre validado no servidor; o `clinicaId` enviado pelo
 * cliente é apenas a escolha, nunca uma autorização.
 */

/** Sessão autenticada que executa a operação (resolvida pelo `authSessaoMiddleware`). */
export interface ContextoSessao {
  userId: string;
  sid: string;
  /** Access token usado na requisição; é revogado ao trocar de contexto. */
  accessToken: string;
}

export async function listarClinicasDisponiveisUseCase(userId: string): Promise<ClinicasDisponiveis> {
  const usuario = await prisma.usuario.findUnique({
    where: { id: userId },
    select: { nome: true, email: true },
  });
  if (!usuario) throw new AppError("Usuário não encontrado", 401);

  const clinicas = await listarClinicasAtivasDoUsuario(userId);
  return { usuario: { nome: usuario.nome, email: usuario.email }, clinicas };
}

async function garantirSessaoAberta({ userId, sid }: ContextoSessao) {
  if (!(await sessaoAberta(userId, sid))) {
    throw new AppError("Sessão encerrada. Faça login novamente.", 401);
  }
}

async function trocarContexto(ctx: ContextoSessao, clinicaId: string | null): Promise<AuthTokens> {
  const tokens = await emitirSessao(ctx.userId, clinicaId, ctx.sid);
  await revogarAccessToken(ctx.accessToken);
  return tokens;
}

/** Define a clínica ativa da sessão, desde que exista vínculo válido com ela. */
export async function selecionarClinicaUseCase(ctx: ContextoSessao, clinicaId: string): Promise<AuthTokens> {
  await garantirSessaoAberta(ctx);

  if (!(await buscarVinculoUsuarioAtivo(ctx.userId, clinicaId))) {
    throw new AppError("Você não possui acesso a esta clínica", 403);
  }

  return trocarContexto(ctx, clinicaId);
}

/** Encerra o contexto da clínica atual sem encerrar a autenticação. */
export async function sairDaClinicaUseCase(ctx: ContextoSessao): Promise<AuthTokens> {
  await garantirSessaoAberta(ctx);
  return trocarContexto(ctx, null);
}
