import Redis from 'ioredis';
import { env } from '../../config/env.js';

let redis: Redis | null = null;

if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
  try {
    redis = new Redis(env.REDIS_URL, {
      maxRetriesPerRequest: 3,
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 200, 1000);
      },
    });

    redis.on('error', (err) => {
      console.error('[Redis] Erro de conexão:', err.message);
    });

    redis.on('connect', () => {
      console.log('[Redis] Conectado com sucesso');
    });
  } catch (err) {
    console.error('[Redis] Falha ao inicializar:', err);
    redis = null;
  }
}

export async function redisGet(key: string): Promise<string | null> {
  if (!redis) return null;
  try {
    return await redis.get(key);
  } catch (err) {
    console.error(`[Redis] Erro ao GET "${key}":`, err);
    return null;
  }
}

export async function redisLRange(key: string, inicio: number, fim: number): Promise<string[]> {
  if (!redis) return [];
  try {
    return await redis.lrange(key, inicio, fim);
  } catch (err) {
    console.error(`[Redis] Erro ao LRANGE "${key}":`, err);
    return [];
  }
}

export async function redisLPush(key: string, value: string): Promise<void> {
  if (!redis) return;
  try {
    await redis.lpush(key, value);
  } catch (err) {
    console.error(`[Redis] Erro ao LPUSH "${key}":`, err);
  }
}

export async function redisSet(key: string, value: string, mode?: string, duration?: number): Promise<void> {
  if (!redis) return;
  try {
    if (mode === 'EX' && duration) {
      await redis.set(key, value, 'EX', duration);
    } else {
      await redis.set(key, value);
    }
  } catch (err) {
    console.error(`[Redis] Erro ao SET "${key}":`, err);
  }
}

export async function redisDel(key: string): Promise<void> {
  if (!redis) return;
  try {
    await redis.del(key);
  } catch (err) {
    console.error(`[Redis] Erro ao DEL "${key}":`, err);
  }
}

export async function redisSAdd(key: string, value: string): Promise<void> {
  if (!redis) return;
  try {
    await redis.sadd(key, value);
  } catch (err) {
    console.error(`[Redis] Erro ao SADD "${key}":`, err);
  }
}

export async function redisSMembers(key: string): Promise<string[]> {
  if (!redis) return [];
  try {
    return await redis.smembers(key);
  } catch (err) {
    console.error(`[Redis] Erro ao SMEMBERS "${key}":`, err);
    return [];
  }
}

export async function redisSIsMember(key: string, value: string): Promise<number> {
  if (!redis) return 0;
  try {
    return await redis.sismember(key, value);
  } catch (err) {
    console.error(`[Redis] Erro ao SISMEMBER "${key}":`, err);
    return 0;
  }
}

/**
 * Grava com validade e informa se gravou (`false` sem Redis ou em erro). Com
 * `somenteSeNaoExistir`, grava apenas se a chave ainda não existe (SET NX). Os logs não
 * incluem a chave: ela pode conter o hash de um token.
 */
export async function redisSetComValidade(
  key: string,
  value: string,
  segundos: number,
  somenteSeNaoExistir = false,
): Promise<boolean> {
  if (!redis) return false;
  try {
    const resultado = somenteSeNaoExistir
      ? await redis.set(key, value, 'EX', segundos, 'NX')
      : await redis.set(key, value, 'EX', segundos);
    return resultado === 'OK';
  } catch (err) {
    console.error('[Redis] Erro ao SET com validade:', err instanceof Error ? err.message : err);
    return false;
  }
}

/** Lê e remove a chave atomicamente (GETDEL): garante uso único de tokens. */
export async function redisGetDel(key: string): Promise<string | null> {
  if (!redis) return null;
  try {
    return await redis.getdel(key);
  } catch (err) {
    console.error('[Redis] Erro ao GETDEL:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** Publica no canal. Sem ninguém ouvindo, a mensagem se perde. */
export async function redisPublicar(canal: string, mensagem: string): Promise<void> {
  if (!redis) return;
  try {
    await redis.publish(canal, mensagem);
  } catch (err) {
    console.error(`[Redis] Erro ao PUBLISH "${canal}":`, err instanceof Error ? err.message : err);
  }
}

/**
 * Ouve o canal enquanto o processo viver. Usa conexão própria, porque a que assina um canal não
 * aceita outros comandos, e insiste na reconexão: desistir deixaria o canal mudo até reiniciar.
 */
export function redisAssinar(canal: string, aoReceber: (mensagem: string) => void): void {
  if (!redis) return;
  const assinante = redis.duplicate({
    maxRetriesPerRequest: null,
    retryStrategy: (tentativas) => Math.min(tentativas * 500, 30_000),
  });
  assinante.on('error', (err) => console.error(`[Redis] Erro no canal "${canal}":`, err.message));
  assinante.on('message', (_canal, mensagem) => aoReceber(mensagem));
  assinante.subscribe(canal).catch((err) => console.error(`[Redis] Erro ao assinar "${canal}":`, err.message));
}

export { redis };
