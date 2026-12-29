import { getIO } from "@/shared/providers/socket";

/**
 * Derruba os sockets abertos de quem perdeu o acesso. Chame no controller, depois do commit: a
 * conexão só confere o vínculo ao abrir. A ação já foi gravada, então uma falha aqui é só logada.
 */
export function derrubarSockets(sala: string): void {
  try {
    getIO().in(sala).disconnectSockets(true);
  } catch (erro) {
    console.error(`[Socket] Falha ao derrubar os sockets de ${sala}:`, erro);
  }
}
