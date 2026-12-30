import { beforeEach, describe, expect, it, vi } from "vitest";
import { autenticarAccessToken } from "@/modules/auth/application/sessao";
import { buscarVinculoUsuarioAtivo } from "@/modules/vinculos/infra/vinculos.service";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import { initSocket } from "./socket";
import { derrubarSockets } from "./derrubar-sockets";

/** Conexão que ainda está abrindo quando o acesso é cortado (revisão do PR #79, SAASN-251). */
const servidor = vi.hoisted(() => ({ use: vi.fn(), on: vi.fn(), in: vi.fn() }));
vi.mock("socket.io", () => ({
  Server: class {
    use = servidor.use;
    on = servidor.on;
    in = servidor.in;
  },
}));
vi.mock("@/modules/auth/application/sessao", () => ({ autenticarAccessToken: vi.fn() }));
vi.mock("@/modules/vinculos/infra/vinculos.service", () => ({ buscarVinculoUsuarioAtivo: vi.fn() }));

const ATIVO = { usuarioId: "u-1", clinicaId: "c-1" } as never;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(autenticarAccessToken).mockResolvedValue({ userId: "u-1", clinicaId: "c-1" } as never);
});

/** Passa pelo handshake e pela conexão, como o Socket.IO faria. */
async function conectar() {
  initSocket({} as never);
  const socket = {
    id: "s-1",
    handshake: { auth: { token: "t" } },
    data: {},
    join: vi.fn(),
    on: vi.fn(),
    disconnect: vi.fn(),
  };
  const erro = await new Promise<unknown>((resolve) => servidor.use.mock.calls[0]![0](socket, resolve));
  expect(erro).toBeUndefined();
  servidor.on.mock.calls.find(([evento]) => evento === "connection")![1](socket);
  await vi.waitFor(() => expect(buscarVinculoUsuarioAtivo).toHaveBeenCalledTimes(2));
  await new Promise((resolve) => setImmediate(resolve));
  return socket;
}

describe("conexão do socket", () => {
  it("deve entrar nas salas antes de conferir o vínculo de novo, e continuar aberta se ele vale", async () => {
    vi.mocked(buscarVinculoUsuarioAtivo).mockResolvedValue(ATIVO);

    const socket = await conectar();

    expect(socket.join.mock.calls).toEqual([[caixaNotificacoes("u-1", "c-1")], ["clinica:c-1"]]);
    expect(socket.join.mock.invocationCallOrder[1]).toBeLessThan(
      vi.mocked(buscarVinculoUsuarioAtivo).mock.invocationCallOrder[1]!,
    );
    expect(socket.disconnect).not.toHaveBeenCalled();
  });

  it("deve cair se o acesso foi cortado durante o handshake", async () => {
    vi.mocked(buscarVinculoUsuarioAtivo).mockResolvedValueOnce(ATIVO).mockResolvedValueOnce(null);
    expect((await conectar()).disconnect).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("deve cair se a segunda conferência falhar", async () => {
    vi.mocked(buscarVinculoUsuarioAtivo).mockResolvedValueOnce(ATIVO).mockRejectedValueOnce(new Error("banco fora"));
    expect((await conectar()).disconnect).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe("derrubarSockets", () => {
  it("deve derrubar a sala e só logar se falhar", () => {
    initSocket({} as never);
    const disconnectSockets = vi.fn();
    servidor.in.mockReturnValue({ disconnectSockets });

    derrubarSockets("clinica:c-1");
    expect(servidor.in).toHaveBeenCalledWith("clinica:c-1");
    expect(disconnectSockets).toHaveBeenCalledWith(true);

    servidor.in.mockImplementation(() => {
      throw new Error("fora");
    });
    expect(() => derrubarSockets("x")).not.toThrow();
    expect(console.error).toHaveBeenCalled();
  });
});
