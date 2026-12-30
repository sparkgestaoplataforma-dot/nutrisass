import { beforeEach, describe, expect, it, vi } from "vitest";
import { getIO } from "@/shared/providers/socket";
import { redisAssinar, redisPublicar } from "@/shared/providers/redis";
import { ouvirPedidosDeDerrubada, pedirDerrubadaDeSockets } from "./derrubar-sockets";

/** O job diário roda fora da API e não alcança os sockets dela: o pedido vai pelo Redis (SAASN-256). */
vi.mock("@/shared/providers/socket", () => ({ getIO: vi.fn() }));
vi.mock("@/shared/providers/redis", () => ({ redisAssinar: vi.fn(), redisPublicar: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

describe("derrubada de sockets a pedido de outro processo", () => {
  it("deve derrubar na API a sala publicada pelo job, no mesmo canal", async () => {
    const disconnectSockets = vi.fn();
    const sala = vi.fn(() => ({ disconnectSockets }));
    vi.mocked(getIO).mockReturnValue({ in: sala } as never);
    ouvirPedidosDeDerrubada();
    const [canalOuvido, aoReceber] = vi.mocked(redisAssinar).mock.calls[0]!;

    await pedirDerrubadaDeSockets("usuario:u1:clinica:c1");
    const [canalPublicado, mensagem] = vi.mocked(redisPublicar).mock.calls[0]!;
    expect(canalPublicado).toBe(canalOuvido);
    aoReceber(mensagem);

    expect(sala).toHaveBeenCalledWith("usuario:u1:clinica:c1");
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });
});
