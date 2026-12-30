import { redisAssinar, redisPublicar } from "@/shared/providers/redis";
import { getIO } from "@/shared/providers/socket";

/**
 * Derruba os sockets abertos de quem perdeu o acesso. Chame depois do commit (no
 * controller ou no service que abriu a transação): a conexão só confere o vínculo ao abrir. A ação já foi gravada, então uma falha aqui é só logada.
 */
export function derrubarSockets(sala: string): void {
  try {
    getIO().in(sala).disconnectSockets(true);
  } catch (erro) {
    console.error(`[Socket] Falha ao derrubar os sockets de ${sala}:`, erro);
  }
}

/** Canal do Redis com a sala a derrubar. */
const CANAL_DERRUBAR = "sockets:derrubar";

/**
 * Para quem roda fora da API, como o job diário (SAASN-256): os sockets são do processo da API, e
 * este pedido chega a ela pelo Redis. Mesma regra: só depois do commit.
 */
export async function pedirDerrubadaDeSockets(sala: string): Promise<void> {
  await redisPublicar(CANAL_DERRUBAR, sala);
}

/** Na API, depois do `initSocket`: atende os pedidos dos outros processos. */
export function ouvirPedidosDeDerrubada(): void {
  redisAssinar(CANAL_DERRUBAR, derrubarSockets);
}
