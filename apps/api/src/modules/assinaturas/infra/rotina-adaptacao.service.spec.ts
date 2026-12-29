import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TipoEmail } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { enviarEmail } from "@/shared/providers/email";
import { pedirDerrubadaDeSockets } from "@/shared/providers/derrubar-sockets";
import { invalidarEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import {
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
  recomecarPrazo,
  type PeriodoAberto,
} from "@/modules/assinaturas/infra/adaptacao.service";
import { executarRotinaDeAdaptacao } from "./rotina-adaptacao.service";

/** Rotina diária do período de adaptação (SAASN-256). */
vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn() }));
vi.mock("@/shared/providers/derrubar-sockets", () => ({ pedirDerrubadaDeSockets: vi.fn() }));
vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({ invalidarEntitlements: vi.fn() }));
vi.mock("@/modules/assinaturas/infra/adaptacao.service", () => ({
  aplicarDowngradeSuave: vi.fn(),
  avaliarAdaptacao: vi.fn(),
  encerrarAdaptacao: vi.fn(),
  recomecarPrazo: vi.fn(),
}));

const HOJE = new Date("2026-12-29T09:00:00.000Z");
const daqui = (dias: number) => new Date(HOJE.getTime() + dias * 24 * 60 * 60 * 1000);
const NUNCA_AVISADO = { avisoInicioEm: null, aviso30Em: null, aviso7Em: null, aviso1Em: null };

const periodo = (dias: number, avisos: Partial<PeriodoAberto> = {}): PeriodoAberto => ({
  id: "p1",
  fimEm: daqui(dias),
  excedentes: { max_profissionais_clinicos: 2, max_secretarias: 0 },
  ...NUNCA_AVISADO,
  ...avisos,
});

let erros: ReturnType<typeof vi.spyOn>;
const logs = () => erros.mock.calls.flat().map(String).join("\n");

/** Clínicas não suspensas, devolvidas em lotes pelo cursor. */
function comClinicas(...ids: string[]) {
  prismaMock.clinica.findMany.mockImplementation((({ take, cursor }: any) => {
    const inicio = cursor ? ids.indexOf(cursor.id) + 1 : 0;
    return Promise.resolve(ids.slice(inicio, inicio + take).map((id) => ({ id })));
  }) as never);
}

beforeEach(() => {
  vi.resetAllMocks();
  erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
  prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) => fn(prismaMock)) as never);
  prismaMock.$queryRaw.mockResolvedValue([{ id: "c1" }] as never);
  prismaMock.clinica.findUnique.mockResolvedValue({ nome: "Vida", ativa: true } as never);
  prismaMock.clinicaUsuario.findFirst.mockResolvedValue({ usuario: { nome: "Dona", email: "dona@clinica.test" } } as never);
  vi.mocked(enviarEmail).mockResolvedValue(true);
  comClinicas("c1");
});
afterEach(() => erros.mockRestore());

describe("executarRotinaDeAdaptacao", () => {
  it("deve percorrer só as clínicas não suspensas, em lotes, até a última", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `c${i}`);
    comClinicas(...ids);
    vi.mocked(avaliarAdaptacao).mockResolvedValue(null);

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 250, falhas: 0 });

    expect(vi.mocked(avaliarAdaptacao).mock.calls.map(([, id]) => id)).toEqual(ids);
    for (const [args] of prismaMock.clinica.findMany.mock.calls) expect(args!.where).toEqual({ ativa: true });
    expect(prismaMock.clinica.findMany.mock.calls.length).toBeGreaterThan(1);
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it("não deve tocar na clínica suspensa depois da listagem", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ nome: "Vida", ativa: false } as never);

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 0 });
    expect(avaliarAdaptacao).not.toHaveBeenCalled();
  });

  it("deve avisar o proprietário depois do commit e só então gravar a coluna do aviso", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(60));
    let commitou = false;
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) => {
      const resultado = await fn(prismaMock);
      commitou = true;
      return resultado;
    }) as never);
    vi.mocked(enviarEmail).mockImplementation(async () => {
      expect(commitou).toBe(true);
      expect(prismaMock.periodoAdaptacaoClinica.updateMany).not.toHaveBeenCalled();
      return true;
    });

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 0 });

    expect(enviarEmail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ para: "dona@clinica.test", chaveIdempotencia: "adaptacao:p1:INICIO" }),
      TipoEmail.PERIODO_ADAPTACAO,
    );
    expect(prismaMock.clinicaUsuario.findFirst.mock.calls[0]![0]!.where).toEqual({
      clinicaId: "c1",
      perfil: "PROPRIETARIO",
      status: "ATIVO",
    });
    expect(prismaMock.periodoAdaptacaoClinica.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: "p1", clinicaId: "c1" },
      data: { avisoInicioEm: HOJE },
    });
  });

  it("deve mandar só o aviso mais urgente depois de dias parado", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(5));

    await executarRotinaDeAdaptacao(HOJE);

    expect(enviarEmail).toHaveBeenCalledOnce();
    expect(prismaMock.periodoAdaptacaoClinica.updateMany.mock.calls[0]![0].data).toEqual({ aviso7Em: HOJE });
  });

  it("não deve enviar de novo o aviso já entregue", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(59, { avisoInicioEm: HOJE }));

    await executarRotinaDeAdaptacao(HOJE);

    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it("deve deixar a coluna vazia e contar a falha quando o envio falhar, para tentar no dia seguinte", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(60));
    vi.mocked(enviarEmail).mockResolvedValue(false);

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 1 });

    expect(prismaMock.periodoAdaptacaoClinica.updateMany).not.toHaveBeenCalled();
    expect(logs()).toContain("c1");
    expect(logs()).not.toMatch(/dona/i);
  });

  it("deve contar falha, sem desfazer o período, na clínica sem proprietário ativo", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(60));
    prismaMock.clinicaUsuario.findFirst.mockResolvedValue(null);

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 1 });
    await expect(prismaMock.$transaction.mock.results[0]!.value).resolves.toBeDefined();
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it("deve aplicar o downgrade no dia seguinte ao fim e derrubar o cache e os sockets depois do commit", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(-1, { aviso1Em: daqui(-2) }));
    vi.mocked(aplicarDowngradeSuave).mockResolvedValue([{ id: "v1", usuarioId: "u1" }]);

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 0 });

    expect(aplicarDowngradeSuave).toHaveBeenCalledWith(prismaMock, "c1", HOJE);
    expect(encerrarAdaptacao).toHaveBeenCalledWith(prismaMock, "c1", "DOWNGRADE_APLICADO", HOJE);
    expect(invalidarEntitlements).toHaveBeenCalledWith("c1");
    expect(pedirDerrubadaDeSockets).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("u1"));
    expect(enviarEmail).not.toHaveBeenCalled();
  });

  it("não deve aplicar o downgrade no último dia, que o e-mail promete inteiro", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(0, { aviso1Em: daqui(-1) }));

    await executarRotinaDeAdaptacao(HOJE);

    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
  });

  it("não deve aplicar o downgrade sem nenhum aviso entregue: recomeça o prazo e avisa", async () => {
    vi.mocked(avaliarAdaptacao).mockResolvedValue(periodo(-3));
    vi.mocked(recomecarPrazo).mockResolvedValue(daqui(60));

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 1, falhas: 0 });

    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(recomecarPrazo).toHaveBeenCalledWith(prismaMock, "c1", HOJE);
    expect(vi.mocked(enviarEmail).mock.calls[0]![0]).toMatchObject({
      chaveIdempotencia: "adaptacao:p1:INICIO",
      texto: expect.stringContaining("27/02/2027"),
    });
    expect(logs()).toContain("c1");
  });

  it("deve continuar nas outras clínicas quando uma falha, logando só o id", async () => {
    comClinicas("c1", "c2", "c3");
    vi.mocked(avaliarAdaptacao).mockImplementation(async (_tx, id) => {
      if (id === "c2") throw new Error("dado sensível no texto do erro");
      return null;
    });

    expect(await executarRotinaDeAdaptacao(HOJE)).toEqual({ clinicas: 3, falhas: 1 });

    expect(vi.mocked(avaliarAdaptacao).mock.calls.map(([, id]) => id)).toEqual(["c1", "c2", "c3"]);
    expect(logs()).toContain("c2");
    expect(logs()).not.toContain("sensível");
  });
});
