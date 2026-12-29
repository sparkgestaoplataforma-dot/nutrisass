import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "@/shared/middlewares/errorHandler";
import { derrubarSockets } from "@/shared/providers/derrubar-sockets";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import { excluir } from "./usuarios.controller";
import { excluirUsuario } from "./usuarios.service";

vi.mock("./usuarios.service", () => ({ excluirUsuario: vi.fn() }));
vi.mock("@/shared/providers/derrubar-sockets", () => ({ derrubarSockets: vi.fn() }));

const req = { params: { id: "alvo" }, user: { userId: "ator", clinicaId: "c-1" } } as never;
const res = { json: vi.fn() };

beforeEach(() => vi.resetAllMocks());

describe("usuarios.controller — excluir (SAASN-251)", () => {
  it("deve derrubar os sockets da pessoa nesta clínica depois de encerrar o vínculo", async () => {
    vi.mocked(excluirUsuario).mockResolvedValue({ message: "Usuário excluído" });

    await excluir(req, res as never);

    expect(derrubarSockets).toHaveBeenCalledExactlyOnceWith(caixaNotificacoes("alvo", "c-1"));
    expect(vi.mocked(excluirUsuario).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(derrubarSockets).mock.invocationCallOrder[0]!,
    );
    expect(res.json).toHaveBeenCalledWith({ success: true, message: "Usuário excluído" });
  });

  it("não deve derrubar nada se a exclusão for recusada", async () => {
    vi.mocked(excluirUsuario).mockRejectedValue(new AppError("Sem permissão", 403));

    await expect(excluir(req, res as never)).rejects.toMatchObject({ statusCode: 403 });
    expect(derrubarSockets).not.toHaveBeenCalled();
  });
});
