import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  getNotificacoesUsuario,
  limparNotificacoes,
  marcarNotificacaoComoLida,
  excluirNotificacaoUsuario,
  marcarTodasComoLidas,
  enviarNotificacaoIndividual,
  enviarNotificacaoClinica,
} from "./notificacoes.controller";
import * as notificacoesService from "./notificacoes.service";
import * as socketProvider from "@/shared/providers/socket";
import * as redisProvider from "@/shared/providers/redis";
import { SOCKET_EVENTS } from "@nutricao/shared";
import type { Notificacao } from "@nutricao/shared";

vi.mock("./notificacoes.service", async (importOriginal) => {
  const original = await importOriginal<typeof import("./notificacoes.service")>();
  return {
    // A chave/sala por usuário+clínica é a implementação real.
    caixaNotificacoes: original.caixaNotificacoes,
    listarNotificacoesUsuario: vi.fn(),
    limparNotificacoesUsuario: vi.fn(),
    marcarTodasComoLidas: vi.fn(),
  };
});

vi.mock("@/shared/providers/socket", () => ({
  getIO: vi.fn(),
}));

vi.mock("@/shared/providers/redis", () => ({
  redisSet: vi.fn(),
  redisLPush: vi.fn(),
  redisSAdd: vi.fn(),
  redisGet: vi.fn(),
  redisLRange: vi.fn(),
  redisSMembers: vi.fn(),
}));

const CAIXA_A = "usuario:user-1:clinica:clinica-1";

describe("notificacoes.controller", () => {
  let mockReq: { user?: { userId: string; clinicaId: string }; params: { id?: string } };
  let mockRes: { json: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn> };
  let mockEmit: ReturnType<typeof vi.fn>;
  let mockTo: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockReq = {
      user: { userId: "user-1", clinicaId: "clinica-1" },
      params: {},
    };

    mockRes = {
      json: vi.fn().mockReturnThis(),
      status: vi.fn().mockReturnThis(),
    };

    mockEmit = vi.fn();
    mockTo = vi.fn().mockReturnValue({ emit: mockEmit });

    vi.mocked(socketProvider.getIO).mockReturnValue({
      to: mockTo,
    } as unknown as ReturnType<typeof socketProvider.getIO>);
  });

  describe("caixaNotificacoes", () => {
    it("identifica a caixa (e a sala do socket) por usuário E clínica", () => {
      expect(notificacoesService.caixaNotificacoes("user-1", "clinica-1")).toBe(CAIXA_A);
      expect(notificacoesService.caixaNotificacoes("user-1", "clinica-2")).toBe(
        "usuario:user-1:clinica:clinica-2",
      );
    });
  });

  describe("getNotificacoesUsuario", () => {
    it("deve retornar as notificacoes do usuario na clínica ativa", async () => {
      const mockNotificacoes: Notificacao[] = [
        { id: "1", tipo: "AGENDAMENTO", titulo: "Notificação 1", mensagem: "Msg 1", createdAt: "2026-01-01T00:00:00Z" },
        { id: "2", tipo: "SISTEMA", titulo: "Notificação 2", mensagem: "Msg 2", createdAt: "2026-01-01T00:00:00Z" },
      ];

      vi.mocked(notificacoesService.listarNotificacoesUsuario).mockResolvedValue(mockNotificacoes);

      await getNotificacoesUsuario(mockReq as never, mockRes as never);

      expect(notificacoesService.listarNotificacoesUsuario).toHaveBeenCalledWith("user-1", "clinica-1");
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        data: mockNotificacoes,
      });
    });

    it("deve lançar 401 se usuário não estiver autenticado", async () => {
      mockReq.user = undefined;

      await expect(getNotificacoesUsuario(mockReq as never, mockRes as never)).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(notificacoesService.listarNotificacoesUsuario).not.toHaveBeenCalled();
    });
  });

  describe("listarNotificacoesUsuario (service real)", () => {
    it("a listagem na clínica B não lê a caixa da clínica A", async () => {
      const real = await vi.importActual<typeof import("./notificacoes.service")>("./notificacoes.service");
      const notificacaoB: Notificacao = {
        id: "n-b",
        tipo: "AGENDAMENTO",
        titulo: "Clínica B",
        mensagem: "Agendamento B",
        createdAt: "2026-01-01T00:00:00Z",
      };

      vi.mocked(redisProvider.redisLRange).mockImplementation(async (key: string) =>
        key === `${CAIXA_A}:notificacoes` ? ["n-a"] : key === "usuario:user-1:clinica:clinica-2:notificacoes" ? ["n-b"] : [],
      );
      vi.mocked(redisProvider.redisSMembers).mockResolvedValue([]);
      vi.mocked(redisProvider.redisGet).mockImplementation(async (key: string) =>
        key === "notificacao:n-b" ? JSON.stringify(notificacaoB) : JSON.stringify({ id: "n-a" }),
      );

      const result = await real.listarNotificacoesUsuario("user-1", "clinica-2");

      expect(redisProvider.redisLRange).toHaveBeenCalledTimes(1);
      expect(redisProvider.redisLRange).toHaveBeenCalledWith(
        "usuario:user-1:clinica:clinica-2:notificacoes",
        0,
        20,
      );
      expect(redisProvider.redisSMembers).toHaveBeenCalledWith(
        "usuario:user-1:clinica:clinica-2:notificacoes:removidas",
      );
      expect(redisProvider.redisSMembers).toHaveBeenCalledWith(
        "usuario:user-1:clinica:clinica-2:notificacoes:lidas",
      );
      expect(redisProvider.redisGet).not.toHaveBeenCalledWith("notificacao:n-a");
      expect(result).toEqual([{ ...notificacaoB, lida: false }]);
    });
  });

  describe("limparNotificacoes", () => {
    it("deve limpar as notificacoes da clínica ativa e emitir evento na sala usuário+clínica", async () => {
      vi.mocked(notificacoesService.limparNotificacoesUsuario).mockResolvedValue(true);

      await limparNotificacoes(mockReq as never, mockRes as never);

      expect(notificacoesService.limparNotificacoesUsuario).toHaveBeenCalledWith("user-1", "clinica-1");
      expect(mockTo).toHaveBeenCalledWith(CAIXA_A);
      expect(mockEmit).toHaveBeenCalledWith(SOCKET_EVENTS.NOTIFICACOES_LIMPAR);
      expect(mockRes.json).toHaveBeenCalledWith({
        success: true,
        message: "Notificações removidas com sucesso",
      });
    });

    it("deve lançar 401 ao limpar se usuário não estiver autenticado", async () => {
      mockReq.user = undefined;

      await expect(limparNotificacoes(mockReq as never, mockRes as never)).rejects.toMatchObject({
        statusCode: 401,
      });
      expect(notificacoesService.limparNotificacoesUsuario).not.toHaveBeenCalled();
    });
  });

  describe("marcar/excluir notificação", () => {
    it("marca como lida na caixa usuário+clínica", async () => {
      mockReq.params = { id: "notif-9" };

      await marcarNotificacaoComoLida(mockReq as never, mockRes as never);

      expect(redisProvider.redisSAdd).toHaveBeenCalledWith(`${CAIXA_A}:notificacoes:lidas`, "notif-9");
    });

    it("remove da caixa usuário+clínica", async () => {
      mockReq.params = { id: "notif-9" };

      await excluirNotificacaoUsuario(mockReq as never, mockRes as never);

      expect(redisProvider.redisSAdd).toHaveBeenCalledWith(`${CAIXA_A}:notificacoes:removidas`, "notif-9");
    });

    it("marca todas como lidas na clínica ativa", async () => {
      vi.mocked(notificacoesService.marcarTodasComoLidas).mockResolvedValue(true);

      await marcarTodasComoLidas(mockReq as never, mockRes as never);

      expect(notificacoesService.marcarTodasComoLidas).toHaveBeenCalledWith("user-1", "clinica-1");
    });
  });

  describe("enviarNotificacaoIndividual", () => {
    const mockNotificacao: Notificacao = {
      id: "notif-1",
      tipo: "AGENDAMENTO",
      titulo: "Novo agendamento",
      mensagem: "Agendamento marcado",
      agendamentoId: "agend-1",
      createdAt: "2026-01-01T00:00:00Z",
    };

    it("persiste só na caixa do nutricionista NESTA clínica e emite para ambos nas salas da clínica", async () => {
      await enviarNotificacaoIndividual("notif-1", "clinica-1", "user-1", "nutri-1", mockNotificacao);

      expect(redisProvider.redisSet).toHaveBeenCalledWith(
        "notificacao:notif-1",
        JSON.stringify(mockNotificacao),
        "EX",
        2592000,
      );
      expect(redisProvider.redisLPush).toHaveBeenCalledTimes(1);
      expect(redisProvider.redisLPush).toHaveBeenCalledWith(
        "usuario:nutri-1:clinica:clinica-1:notificacoes",
        "notif-1",
      );
      expect(mockTo).toHaveBeenCalledTimes(2);
      expect(mockTo).toHaveBeenCalledWith("usuario:nutri-1:clinica:clinica-1");
      expect(mockTo).toHaveBeenCalledWith(CAIXA_A);
      expect(mockEmit).toHaveBeenCalledWith(SOCKET_EVENTS.AGENDA_NOVO, mockNotificacao);
    });

    it("envia apenas para o próprio quando userId === nutricionistaId", async () => {
      await enviarNotificacaoIndividual("notif-1", "clinica-1", "user-1", "user-1", mockNotificacao);

      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(CAIXA_A);
      expect(redisProvider.redisLPush).toHaveBeenCalledTimes(1);
      expect(redisProvider.redisLPush).toHaveBeenCalledWith(`${CAIXA_A}:notificacoes`, "notif-1");
    });

    it("o mesmo nutricionista em outra clínica recebe em outra caixa/sala", async () => {
      await enviarNotificacaoIndividual("notif-2", "clinica-2", "nutri-1", "nutri-1", mockNotificacao);

      expect(redisProvider.redisLPush).toHaveBeenCalledWith(
        "usuario:nutri-1:clinica:clinica-2:notificacoes",
        "notif-2",
      );
      expect(mockTo).toHaveBeenCalledWith("usuario:nutri-1:clinica:clinica-2");
      expect(mockTo).not.toHaveBeenCalledWith("usuario:nutri-1:clinica:clinica-1");
    });
  });

  describe("enviarNotificacaoClinica", () => {
    const mockNotificacao: Notificacao = {
      id: "notif-c1",
      tipo: "SISTEMA",
      titulo: "Aviso da clínica",
      mensagem: "Mensagem para todos",
      createdAt: "2026-01-01T00:00:00Z",
    };

    it("deve persistir no Redis e emitir para a room da clínica", async () => {
      await enviarNotificacaoClinica("notif-c1", "clinica-1", mockNotificacao);

      expect(redisProvider.redisSet).toHaveBeenCalledWith(
        "notificacao:notif-c1",
        JSON.stringify(mockNotificacao),
        "EX",
        2592000,
      );
      expect(redisProvider.redisLPush).toHaveBeenCalledWith("clinica:clinica-1:notificacoes", "notif-c1");
      expect(mockTo).toHaveBeenCalledWith("clinica:clinica-1");
      expect(mockEmit).toHaveBeenCalledWith(SOCKET_EVENTS.AGENDA_NOVO, mockNotificacao);
    });
  });
});
