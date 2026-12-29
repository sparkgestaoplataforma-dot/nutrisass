import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { MensagemEmail } from "./email";

/**
 * Provider de e-mail (Resend). O SDK é mockado: nenhuma chamada real à API do Resend.
 * Cada teste recarrega o módulo para que o cliente (criado sob demanda) e a configuração
 * sejam os do cenário.
 */
const { envMock, enviar, construtor, gravarArquivo, executar } = vi.hoisted(() => ({
  executar: vi.fn(),
  envMock: { NODE_ENV: "test", RESEND_API_KEY: "", EMAIL_REMETENTE: "" },
  enviar: vi.fn(),
  construtor: vi.fn(),
  gravarArquivo: vi.fn(),
}));

vi.mock("@/config/env", () => ({ env: envMock }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: enviar };
    constructor(chave: string) {
      construtor(chave);
    }
  },
}));
// O contador de envios roda de verdade, sobre um banco simulado.
vi.mock("@/shared/providers/prisma", () => ({ prisma: { $executeRaw: executar } }));
vi.mock("node:fs/promises", () => ({ mkdir: vi.fn(), writeFile: gravarArquivo }));

const CHAVE = "re_chave_secreta_de_teste";
const mensagem: MensagemEmail = {
  para: "paciente@exemplo.com",
  assunto: "Assunto",
  texto: "Acesse: https://app.exemplo/consentimento/TOKEN-SECRETO",
  html: "<p>link</p>",
  chaveIdempotencia: "consentimento-solicitacao/aceite-1",
};

async function carregarProvider() {
  vi.resetModules();
  return import("./email");
}

let erros: ReturnType<typeof vi.spyOn>;
let avisos: ReturnType<typeof vi.spyOn>;
let infos: ReturnType<typeof vi.spyOn>;

/** Tudo o que foi registrado no console durante o teste. */
function logs(): string {
  return [erros, avisos, infos].flatMap((spy) => spy.mock.calls.flat()).map(String).join("\n");
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(envMock, { NODE_ENV: "test", RESEND_API_KEY: CHAVE, EMAIL_REMETENTE: "NutriSaaS <nao-responda@exemplo.com>" });
  executar.mockResolvedValue(1);
  enviar.mockResolvedValue({ data: { id: "email-1" }, error: null, headers: null });
  erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
  avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  infos = vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("enviarEmail (Resend)", () => {
  it("configurado: inicializa o SDK com a chave e envia remetente, destinatário, conteúdo e chave de idempotência", async () => {
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(true);

    expect(construtor).toHaveBeenCalledWith(CHAVE);
    expect(enviar).toHaveBeenCalledWith(
      {
        from: "NutriSaaS <nao-responda@exemplo.com>",
        to: ["paciente@exemplo.com"],
        subject: "Assunto",
        html: "<p>link</p>",
        text: mensagem.texto,
      },
      { idempotencyKey: "consentimento-solicitacao/aceite-1" },
    );
  });

  it("reaproveita o mesmo cliente do SDK entre envios", async () => {
    const { enviarEmail } = await carregarProvider();

    await enviarEmail(mensagem, "CONSENTIMENTO");
    await enviarEmail({ ...mensagem, chaveIdempotencia: undefined }, "CONSENTIMENTO");

    expect(construtor).toHaveBeenCalledOnce();
    expect(enviar.mock.calls[1][1]).toBeUndefined();
  });

  it("falha devolvida pelo Resend: retorna false e registra só o tipo do erro (sem chave, destinatário ou link)", async () => {
    enviar.mockResolvedValue({
      data: null,
      error: { name: "validation_error", statusCode: 422, message: "Invalid `to` field: paciente@exemplo.com" },
      headers: null,
    });
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(false);

    expect(logs()).toContain("validation_error");
    expect(logs()).toContain("422");
    expect(logs()).not.toContain(CHAVE);
    expect(logs()).not.toContain("paciente@exemplo.com");
    expect(logs()).not.toContain("TOKEN-SECRETO");
  });

  it("exceção do SDK (ex.: rede): retorna false sem propagar o erro nem expor a mensagem", async () => {
    enviar.mockRejectedValue(new Error(`falha de rede com ${CHAVE}`));
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(false);
    expect(logs()).not.toContain(CHAVE);
  });

  it("sem RESEND_API_KEY fora de desenvolvimento: não inicializa o SDK e retorna false", async () => {
    envMock.RESEND_API_KEY = "";
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(false);
    expect(construtor).not.toHaveBeenCalled();
    expect(enviar).not.toHaveBeenCalled();
    expect(gravarArquivo).not.toHaveBeenCalled();
  });

  it("chave sem EMAIL_REMETENTE: não envia (retorna false)", async () => {
    envMock.EMAIL_REMETENTE = "";
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(false);
    expect(enviar).not.toHaveBeenCalled();
  });

  it("sem RESEND_API_KEY em desenvolvimento: grava a mensagem localmente, sem imprimir o link no console", async () => {
    Object.assign(envMock, { NODE_ENV: "development", RESEND_API_KEY: "" });
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(true);

    expect(construtor).not.toHaveBeenCalled();
    expect(gravarArquivo).toHaveBeenCalledOnce();
    expect(String(gravarArquivo.mock.calls[0][1])).toContain("TOKEN-SECRETO");
    expect(logs()).not.toContain("TOKEN-SECRETO");
  });
});

describe("contador de e-mails (SAASN-249)", () => {
  /** [competência, tipo, enviados, falhas] passados ao banco. */
  const contado = () => executar.mock.calls.map(([, ...valores]) => valores);

  it("deve incrementar enviados ou falhas conforme o retorno do envio", async () => {
    const { enviarEmail } = await carregarProvider();

    await enviarEmail(mensagem, "REDEFINICAO_SENHA");
    enviar.mockRejectedValueOnce(new Error("rede"));
    await enviarEmail(mensagem, "CONSENTIMENTO");

    const mes = expect.stringMatching(/^\d{4}-\d{2}$/);
    expect(contado()).toEqual([
      [mes, "REDEFINICAO_SENHA", 1, 0],
      [mes, "CONSENTIMENTO", 0, 1],
    ]);
  });

  it("deve devolver o mesmo resultado de envio quando o contador falhar, sem expor o destinatário", async () => {
    executar.mockRejectedValue(new Error("banco fora: paciente@exemplo.com"));
    const { enviarEmail } = await carregarProvider();

    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(true);
    enviar.mockRejectedValueOnce(new Error("rede"));
    await expect(enviarEmail(mensagem, "CONSENTIMENTO")).resolves.toBe(false);

    expect(logs()).toContain("Falha ao contar");
    expect(logs()).not.toContain("paciente@exemplo.com");
  });

  it("nunca deve passar destinatário, assunto ou conteúdo ao contador", async () => {
    const { enviarEmail } = await carregarProvider();

    await enviarEmail(mensagem, "CONSENTIMENTO");

    const gravado = JSON.stringify(contado());
    for (const dado of [mensagem.para, mensagem.assunto, "TOKEN-SECRETO"]) expect(gravado).not.toContain(dado);
  });
});
