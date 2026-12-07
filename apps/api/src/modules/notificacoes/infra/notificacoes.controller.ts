import { Request, Response } from "express";
import { redisSet, redisLPush } from "@/shared/providers/redis";
import { getIO } from "@/shared/providers/socket";
import { caixaNotificacoes, listarNotificacoesUsuario, limparNotificacoesUsuario as limparService, marcarTodasComoLidas as marcarTodasService } from "./notificacoes.service.js";
import { getClinicaId, getUsuarioId } from "@/shared/middlewares/auth";
import type { Notificacao } from "@nutricao/shared";
import { SOCKET_EVENTS } from "@nutricao/shared";

export async function getNotificacoesUsuario(req: Request, res: Response) {
    const userId = getUsuarioId(req);
    const clinicaId = getClinicaId(req);
    const notificacoes = await listarNotificacoesUsuario(userId, clinicaId);
    return res.json({
        success: true,
        data: notificacoes
    });
}

export async function enviarNotificacaoIndividual(
    notificacaoId: string,
    clinicaId: string,
    userId: string,
    nutricionistaId: string,
    data: Notificacao
): Promise<void> {
    // 1. Persistência da notificação global (com TTL)
    await redisSet(`notificacao:${notificacaoId}`, JSON.stringify(data), 'EX', 2592000);

    // 2. Persistir na caixa do nutricionista alvo NESTA clínica
    await redisLPush(`${caixaNotificacoes(nutricionistaId, clinicaId)}:notificacoes`, notificacaoId);

    // 3. Emitir evento realtime somente para as sessões abertas nesta clínica
    getIO().to(caixaNotificacoes(nutricionistaId, clinicaId)).emit(SOCKET_EVENTS.AGENDA_NOVO, data);
    if (userId !== nutricionistaId) {
        // Quem criou também recebe o popup
        getIO().to(caixaNotificacoes(userId, clinicaId)).emit(SOCKET_EVENTS.AGENDA_NOVO, data);
    }
}

export async function enviarNotificacaoClinica(
    notificacaoId: string,
    clinicaId: string,
    data: Notificacao
): Promise<void> {
    await redisSet(`notificacao:${notificacaoId}`, JSON.stringify(data), 'EX', 2592000);
    await redisLPush(`clinica:${clinicaId}:notificacoes`, notificacaoId);

    getIO()
        .to(`clinica:${clinicaId}`)
        .emit(SOCKET_EVENTS.AGENDA_NOVO, data);
}

export async function limparNotificacoes(req: Request, res: Response) {
    const userId = getUsuarioId(req);
    const clinicaId = getClinicaId(req);

    await limparService(userId, clinicaId);

    getIO().to(caixaNotificacoes(userId, clinicaId)).emit(SOCKET_EVENTS.NOTIFICACOES_LIMPAR);

    return res.json({
        success: true,
        message: "Notificações removidas com sucesso"
    });
}

import { redisSAdd } from "@/shared/providers/redis.js";

export async function marcarNotificacaoComoLida(req: Request, res: Response) {
    const userId = getUsuarioId(req);
    const clinicaId = getClinicaId(req);
    const id = req.params.id;

    await redisSAdd(`${caixaNotificacoes(userId, clinicaId)}:notificacoes:lidas`, String(id));

    return res.json({
        success: true,
        message: "Notificação marcada como lida"
    });
}

export async function excluirNotificacaoUsuario(req: Request, res: Response) {
    const userId = getUsuarioId(req);
    const clinicaId = getClinicaId(req);
    const id = req.params.id;

    await redisSAdd(`${caixaNotificacoes(userId, clinicaId)}:notificacoes:removidas`, String(id));

    return res.json({
        success: true,
        message: "Notificação removida com sucesso"
    });
}

export async function marcarTodasComoLidas(req: Request, res: Response) {
    const userId = getUsuarioId(req);
    const clinicaId = getClinicaId(req);

    await marcarTodasService(userId, clinicaId);

    return res.json({
        success: true,
        message: "Todas as notificações marcadas como lidas"
    });
}
