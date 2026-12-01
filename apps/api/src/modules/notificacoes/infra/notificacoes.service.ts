import { redisGet, redisLRange, redisSMembers, redisSAdd } from "@/shared/providers/redis.js";
import type { Notificacao } from "@nutricao/shared";

/**
 * Caixa de notificações de um usuário EM UMA clínica. Usuários globais podem atuar
 * em várias clínicas: notificações de uma clínica não aparecem no contexto de outra
 * (nem após o encerramento do vínculo). Também é o nome da sala do Socket.IO.
 */
export function caixaNotificacoes(userId: string, clinicaId: string): string {
    return `usuario:${userId}:clinica:${clinicaId}`;
}

export async function limparNotificacoesUsuario(userId: string, clinicaId: string): Promise<boolean> {
    const caixa = caixaNotificacoes(userId, clinicaId);
    const idNotificacoes = await redisLRange(`${caixa}:notificacoes`, 0, -1);
    
    if (idNotificacoes.length > 0) {
        for (const id of idNotificacoes) {
            await redisSAdd(`${caixa}:notificacoes:removidas`, id);
        }
    }

    return true;
}

export async function marcarTodasComoLidas(userId: string, clinicaId: string): Promise<boolean> {
    const caixa = caixaNotificacoes(userId, clinicaId);
    const idNotificacoes = await redisLRange(`${caixa}:notificacoes`, 0, -1);
    
    if (idNotificacoes.length > 0) {
        for (const id of idNotificacoes) {
            await redisSAdd(`${caixa}:notificacoes:lidas`, id);
        }
    }

    return true;
}

export async function listarNotificacoesUsuario(userId: string, clinicaId: string): Promise<Notificacao[]> {
    const caixa = caixaNotificacoes(userId, clinicaId);
    const idNotificacoes = await redisLRange(`${caixa}:notificacoes`, 0, 20);

    const removidas = new Set(await redisSMembers(`${caixa}:notificacoes:removidas`));
    const lidas = new Set(await redisSMembers(`${caixa}:notificacoes:lidas`));

    const notificacoes = await Promise.all(
        idNotificacoes
            .filter(id => !removidas.has(id))
            .map(async (notificacaoId) => {
                const raw = await redisGet(`notificacao:${notificacaoId}`);
                if (!raw) return null;

                const parsed = JSON.parse(raw) as Notificacao;
                parsed.lida = lidas.has(notificacaoId);
                return parsed;
            })
    );

    return notificacoes.filter((n): n is Notificacao => n !== null);
}