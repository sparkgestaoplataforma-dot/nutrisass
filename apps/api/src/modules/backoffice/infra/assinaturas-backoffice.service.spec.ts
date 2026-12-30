import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrocarAssinaturaInput } from "@nutricao/shared";
import { prismaMock } from "@/shared/providers/__mocks__/prisma";
import { invalidarEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import {
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
  reativarVinculosDeDowngrade,
} from "@/modules/assinaturas/infra/adaptacao.service";
import { derrubarSockets } from "@/shared/providers/derrubar-sockets";
import { obterAssinatura, trocarAssinatura } from "./assinaturas-backoffice.service";

vi.mock("@/modules/assinaturas/infra/entitlements.service", async (original) => ({
  ...(await original<typeof import("@/modules/assinaturas/infra/entitlements.service")>()),
  invalidarEntitlements: vi.fn(),
}));
// As regras de quem sai e quem volta têm spec própria; aqui, só qual delas a troca chama.
vi.mock("@/modules/assinaturas/infra/adaptacao.service", () => ({
  aplicarDowngradeSuave: vi.fn(),
  avaliarAdaptacao: vi.fn(),
  encerrarAdaptacao: vi.fn(),
  reativarVinculosDeDowngrade: vi.fn(),
}));
vi.mock("@/shared/providers/derrubar-sockets", () => ({ derrubarSockets: vi.fn() }));

const CLINICA = "11111111-1111-4111-8111-111111111111";
const VERSAO = new Date("2026-12-01T12:00:00.000Z");
const AGORA = new Date("2026-12-28T15:00:00.000Z");
const INICIO = new Date("2026-12-10T03:00:00.000Z");
const FIM = new Date("2027-01-10T03:00:00.000Z");
const AUTOR = { operadorId: "op-1", ip: "203.0.113.7" };

const cotas = (assentos: number, demais: number | null) => ({
  max_profissionais_clinicos: assentos,
  max_secretarias: 1,
  max_templates_plano: demais,
  max_questionarios: demais,
  max_alimentos_custom: demais,
});
const PLANOS: Record<string, Record<string, unknown>> = {
  GRATUITO: { id: "p-gratuito", nome: "Gratuito", precoCentavos: 0, ativo: true, cotasJson: cotas(1, 2), recursosJson: {} },
  PRO: { id: "p-pro", nome: "Pro", precoCentavos: 10990, ativo: true, cotasJson: cotas(5, null), recursosJson: { relatorios_completos: true } },
  ANTIGO: { id: "p-antigo", nome: "Antigo", precoCentavos: 5000, ativo: false, cotasJson: cotas(2, 2), recursosJson: {} },
};
const ADICIONAIS = [
  { id: "a-prof", codigo: "PACOTE_PROFISSIONAIS", nome: "Pacote de profissionais", precoCentavos: 2990, multiplicavel: true, ativo: true, efeitoJson: { tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 5 } },
  { id: "a-temp", codigo: "TEMPLATES_ILIMITADOS", nome: "Templates ilimitados", precoCentavos: 0, multiplicavel: false, ativo: false, efeitoJson: { tipo: "COTA_ILIMITADA", cota: "max_templates_plano" } },
];

type Contratado = { codigo: string; quantidade: number; preco: number; removerNoFimDoCiclo?: boolean };

/** Assinatura gravada no banco antes da troca; `null` = clínica sem assinatura. */
function noBanco(atual: ({ plano: string; adicionais?: Contratado[] } & Record<string, unknown>) | null) {
  const { plano, adicionais = [], ...campos } = atual ?? { plano: "GRATUITO" };
  prismaMock.assinaturaClinica.findUnique.mockResolvedValue(
    (atual && {
      id: "ass-1",
      status: "ATIVA",
      precoContratadoCentavos: 0,
      diaVencimento: null,
      inicioCicloAtual: null,
      fimCicloAtual: null,
      toleranciaAte: null,
      atualizadoEm: VERSAO,
      ...campos,
      plano: { codigo: plano, ...PLANOS[plano] },
      adicionais: [],
    }) as never,
  );
  prismaMock.assinaturaAdicional.findMany.mockResolvedValue(
    adicionais.map((a) => ({
      quantidade: a.quantidade,
      precoUnitarioContratadoCentavos: a.preco,
      removerNoFimDoCiclo: a.removerNoFimDoCiclo ?? false,
      adicional: ADICIONAIS.find((c) => c.codigo === a.codigo),
    })) as never,
  );
}
const GRATUITA = { plano: "GRATUITO", status: "GRATUITO" };
const PRO_ATIVA = {
  plano: "PRO",
  precoContratadoCentavos: 8990,
  diaVencimento: 10,
  inicioCicloAtual: new Date("2026-11-10T03:00:00.000Z"),
  fimCicloAtual: new Date("2026-12-10T03:00:00.000Z"),
};

const trocar = (pedido: Partial<TrocarAssinaturaInput>) =>
  trocarAssinatura(
    CLINICA,
    { atualizadoEm: VERSAO.toISOString(), planoCodigo: "PRO", adicionais: [], motivo: "CONTRATACAO", ...pedido },
    AUTOR,
  );
const gravado = () => prismaMock.assinaturaClinica.upsert.mock.calls[0]![0].update;
const adicionaisGravados = () => prismaMock.assinaturaAdicional.upsert.mock.calls.map(([args]) => args.create);
const auditado = () => prismaMock.backofficeAuditLog.create.mock.calls[0]![0].data as any;

beforeEach(() => {
  vi.useFakeTimers({ now: AGORA, toFake: ["Date"] });
  vi.mocked(invalidarEntitlements).mockReset();
  vi.mocked(derrubarSockets).mockReset();
  vi.mocked(aplicarDowngradeSuave).mockReset().mockResolvedValue([]);
  vi.mocked(reativarVinculosDeDowngrade).mockReset().mockResolvedValue([]);
  vi.mocked(avaliarAdaptacao).mockReset();
  vi.mocked(encerrarAdaptacao).mockReset();
  prismaMock.$transaction.mockImplementation((async (fn: any) => fn(prismaMock)) as never);
  prismaMock.$queryRaw.mockResolvedValue([{ id: CLINICA }]);
  prismaMock.clinica.findUnique.mockResolvedValue({ assinatura: { atualizadoEm: VERSAO } } as never);
  prismaMock.plano.findUnique.mockImplementation(((args: any) => {
    const plano = PLANOS[args.where.codigo];
    return Promise.resolve(plano ? { codigo: args.where.codigo, ...plano } : null);
  }) as never);
  prismaMock.adicional.findMany.mockImplementation(((args: any) =>
    Promise.resolve(ADICIONAIS.filter((a) => args.where.codigo.in.includes(a.codigo)))) as never);
  prismaMock.cortesiaClinica.findMany.mockResolvedValue([]);
  prismaMock.assinaturaClinica.upsert.mockResolvedValue({ id: "ass-1" } as never);
  prismaMock.clinicaUsuario.count.mockResolvedValue(1);
  noBanco(GRATUITA);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("trocarAssinatura — plano, preço e ciclo (SAASN-247)", () => {
  it("deve subir de GRATUITO para PRO com o preço do catálogo e o ciclo calculado", async () => {
    await trocar({ diaVencimento: 10 });

    expect(gravado()).toEqual({
      planoId: "p-pro",
      status: "ATIVA",
      precoContratadoCentavos: 10990,
      diaVencimento: 10,
      inicioCicloAtual: INICIO,
      fimCicloAtual: FIM,
      toleranciaAte: null,
    });
    expect(prismaMock.assinaturaClinica.upsert.mock.calls[0]![0].where).toEqual({ clinicaId: CLINICA });
  });

  it("deve preservar o preço contratado e o ciclo ao mudar só os adicionais", async () => {
    noBanco({ ...PRO_ATIVA, adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 1, preco: 1990 }] });

    await trocar({ diaVencimento: 10, adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 3 }] });

    expect(gravado()).toMatchObject({
      precoContratadoCentavos: 8990,
      inicioCicloAtual: PRO_ATIVA.inicioCicloAtual,
      fimCicloAtual: PRO_ATIVA.fimCicloAtual,
    });
    expect(adicionaisGravados()).toMatchObject([{ quantidade: 3, precoUnitarioContratadoCentavos: 1990 }]);
  });

  it("deve usar o preço enviado no lugar do contratado e do catálogo", async () => {
    noBanco(PRO_ATIVA);

    await trocar({
      diaVencimento: 10,
      precoContratadoCentavos: 7000,
      adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 1, precoUnitarioContratadoCentavos: 500 }],
    });

    expect(gravado()).toMatchObject({ precoContratadoCentavos: 7000 });
    expect(adicionaisGravados()).toMatchObject([{ precoUnitarioContratadoCentavos: 500 }]);
  });

  it.each([
    ["o dia mudou", PRO_ATIVA, 12, "2026-12-12"],
    ["estava em tolerância", { ...PRO_ATIVA, status: "EM_TOLERANCIA", toleranciaAte: AGORA }, 10, "2026-12-10"],
    ["estava cancelando", { ...PRO_ATIVA, status: "CANCELAMENTO_AGENDADO" }, 10, "2026-12-10"],
  ])("deve recalcular o ciclo quando %s", async (_caso, atual, diaVencimento, inicio) => {
    noBanco(atual);

    await trocar({ diaVencimento });

    expect(gravado()).toMatchObject({
      status: "ATIVA",
      inicioCicloAtual: new Date(`${inicio}T03:00:00.000Z`),
      toleranciaAte: null,
    });
  });

  it("deve voltar ao GRATUITO zerando preço, vencimento, ciclo e tolerância", async () => {
    noBanco({ ...PRO_ATIVA, status: "EM_TOLERANCIA", toleranciaAte: AGORA });

    await trocar({ planoCodigo: "GRATUITO", diaVencimento: 10, precoContratadoCentavos: 0, motivo: "FALTA_DE_PAGAMENTO" });

    expect(gravado()).toEqual({
      planoId: "p-gratuito",
      status: "GRATUITO",
      precoContratadoCentavos: 0,
      diaVencimento: null,
      inicioCicloAtual: null,
      fimCicloAtual: null,
      toleranciaAte: null,
    });
    expect(prismaMock.assinaturaAdicional.deleteMany).toHaveBeenCalledWith({
      where: { assinaturaId: "ass-1", adicionalId: { notIn: [] } },
    });
  });

  it("deve tratar o status GRATUITO com planoId pago como Gratuito a R$ 0", async () => {
    noBanco({ ...PRO_ATIVA, status: "GRATUITO" });

    await trocar({ planoCodigo: "GRATUITO", diaVencimento: 10, adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 1 }] });
    expect(gravado()).toMatchObject({ planoId: "p-gratuito", status: "ATIVA", precoContratadoCentavos: 0 });

    prismaMock.assinaturaClinica.upsert.mockClear();
    await trocar({ diaVencimento: 10 });
    expect(gravado()).toMatchObject({ planoId: "p-pro", precoContratadoCentavos: 10990 });
  });

  it("deve ficar ATIVA no plano GRATUITO com um adicional pago, exigindo dia de vencimento", async () => {
    const pedido = { planoCodigo: "GRATUITO", adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 1 }] };

    await expect(trocar(pedido)).rejects.toMatchObject({ statusCode: 422 });
    expect(prismaMock.assinaturaClinica.upsert).not.toHaveBeenCalled();

    await trocar({ ...pedido, diaVencimento: 10 });
    expect(gravado()).toMatchObject({ planoId: "p-gratuito", status: "ATIVA", precoContratadoCentavos: 0, diaVencimento: 10 });
  });
});

describe("trocarAssinatura — catálogo (SAASN-247)", () => {
  it("deve recusar preço no plano GRATUITO, com ou sem adicional", async () => {
    const pedido = { planoCodigo: "GRATUITO", diaVencimento: 10, precoContratadoCentavos: 500 };

    await expect(trocar(pedido)).rejects.toMatchObject({ statusCode: 422 });
    await expect(
      trocar({ ...pedido, adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 1 }] }),
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(prismaMock.assinaturaClinica.upsert).not.toHaveBeenCalled();
  });

  it("deve recusar plano pago a R$ 0: de graça é cortesia", async () => {
    await expect(trocar({ diaVencimento: 10, precoContratadoCentavos: 0 })).rejects.toMatchObject({ statusCode: 422 });
    noBanco(PRO_ATIVA);
    await expect(trocar({ diaVencimento: 10, precoContratadoCentavos: 0 })).rejects.toMatchObject({ statusCode: 422 });
    expect(prismaMock.assinaturaClinica.upsert).not.toHaveBeenCalled();
  });

  it("deve desmarcar a saída no fim do ciclo do adicional mantido, e auditar a marca", async () => {
    const pacote = { codigo: "PACOTE_PROFISSIONAIS", quantidade: 1 };
    noBanco({ ...PRO_ATIVA, adicionais: [{ ...pacote, preco: 1990, removerNoFimDoCiclo: true }] });

    await trocar({ diaVencimento: 10, adicionais: [pacote] });

    expect(prismaMock.assinaturaAdicional.upsert.mock.calls[0]![0].update).toMatchObject({ removerNoFimDoCiclo: false });
    expect(auditado().detalhesJson).toMatchObject({
      antes: { adicionais: [{ removerNoFimDoCiclo: true }] },
      depois: { adicionais: [{ removerNoFimDoCiclo: false }] },
    });
  });

  it("deve retirar o adicional redundante, sem exigir o preço dele, e manter o pacote de assentos", async () => {
    const resposta = await trocar({
      diaVencimento: 10,
      adicionais: [
        { codigo: "TEMPLATES_ILIMITADOS", quantidade: 1 },
        { codigo: "PACOTE_PROFISSIONAIS", quantidade: 2 },
      ],
    });

    expect(resposta.adicionaisRemovidos).toEqual([{ codigo: "TEMPLATES_ILIMITADOS", nome: "Templates ilimitados" }]);
    expect(adicionaisGravados()).toEqual([
      {
        assinaturaId: "ass-1",
        adicionalId: "a-prof",
        quantidade: 2,
        precoUnitarioContratadoCentavos: 2990,
        removerNoFimDoCiclo: false,
      },
    ]);
    expect(prismaMock.assinaturaAdicional.deleteMany.mock.calls[0]![0]!.where).toMatchObject({
      adicionalId: { notIn: ["a-prof"] },
    });
  });

  it("deve exigir preço para adicional inativo e manter o contratado de quem já o tem", async () => {
    const pedido = { planoCodigo: "GRATUITO", diaVencimento: 10 };
    const templates = { codigo: "TEMPLATES_ILIMITADOS", quantidade: 1 };

    await expect(trocar({ ...pedido, adicionais: [templates] })).rejects.toMatchObject({ statusCode: 422 });

    await trocar({ ...pedido, adicionais: [{ ...templates, precoUnitarioContratadoCentavos: 990 }] });
    expect(adicionaisGravados()).toMatchObject([{ precoUnitarioContratadoCentavos: 990 }]);

    prismaMock.assinaturaAdicional.upsert.mockClear();
    noBanco({ plano: "GRATUITO", adicionais: [{ ...templates, preco: 790 }] });
    await trocar({ ...pedido, adicionais: [templates] });
    expect(adicionaisGravados()).toMatchObject([{ precoUnitarioContratadoCentavos: 790 }]);
  });

  it("deve recusar plano inativo, menos para quem já está nele", async () => {
    await expect(trocar({ planoCodigo: "ANTIGO", diaVencimento: 10 })).rejects.toMatchObject({ statusCode: 409 });

    noBanco({ ...PRO_ATIVA, plano: "ANTIGO", precoContratadoCentavos: 4000 });
    await trocar({ planoCodigo: "ANTIGO", diaVencimento: 10 });
    expect(gravado()).toMatchObject({ planoId: "p-antigo", precoContratadoCentavos: 4000 });
  });

  it.each([
    ["plano fora do catálogo", { planoCodigo: "NAO_EXISTE" }],
    ["adicional fora do catálogo", { adicionais: [{ codigo: "NAO_EXISTE", quantidade: 1 }] }],
    [
      "quantidade maior que 1 em adicional não multiplicável",
      { adicionais: [{ codigo: "TEMPLATES_ILIMITADOS", quantidade: 2, precoUnitarioContratadoCentavos: 990 }] },
    ],
  ])("deve responder 422 para %s", async (_caso, pedido) => {
    await expect(trocar({ diaVencimento: 10, ...pedido })).rejects.toMatchObject({ statusCode: 422 });
    expect(prismaMock.assinaturaClinica.upsert).not.toHaveBeenCalled();
  });
});

describe("trocarAssinatura — concorrência, auditoria e resposta (SAASN-247)", () => {
  it.each([
    ["velho", GRATUITA, "2026-11-30T12:00:00.000Z"],
    ["nulo com assinatura existente", GRATUITA, null],
    ["preenchido sem assinatura", null, VERSAO.toISOString()],
  ])("deve responder 409 para atualizadoEm %s", async (_caso, atual, atualizadoEm) => {
    noBanco(atual);
    await expect(trocar({ atualizadoEm, diaVencimento: 10 })).rejects.toMatchObject({ statusCode: 409 });
    expect(prismaMock.assinaturaClinica.upsert).not.toHaveBeenCalled();
    expect(invalidarEntitlements).not.toHaveBeenCalled();
  });

  it("deve criar a assinatura da clínica que não tem", async () => {
    noBanco(null);
    prismaMock.clinica.findUnique.mockResolvedValue({ assinatura: null } as never);

    await trocar({ atualizadoEm: null, diaVencimento: 10 });

    expect(prismaMock.assinaturaClinica.upsert.mock.calls[0]![0].create).toMatchObject({
      clinicaId: CLINICA,
      planoId: "p-pro",
      status: "ATIVA",
    });
    expect(auditado().detalhesJson.antes).toBeNull();
  });

  it("deve auditar o antes, o depois e o motivo", async () => {
    noBanco({ ...PRO_ATIVA, adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 2, preco: 1990 }] });

    await trocar({ planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA", observacao: "pediu por WhatsApp" });

    expect(auditado()).toMatchObject({
      operadorId: "op-1",
      ip: "203.0.113.7",
      acao: "TROCAR_ASSINATURA",
      alvoTipo: "Clinica",
      alvoId: CLINICA,
      detalhesJson: {
        assinaturaId: "ass-1",
        motivo: "PEDIDO_DA_CLINICA",
        observacao: "pediu por WhatsApp",
        antes: {
          status: "ATIVA",
          planoCodigo: "PRO",
          precoContratadoCentavos: 8990,
          diaVencimento: 10,
          adicionais: [{ codigo: "PACOTE_PROFISSIONAIS", quantidade: 2, precoUnitarioContratadoCentavos: 1990 }],
        },
        depois: { status: "GRATUITO", planoCodigo: "GRATUITO", precoContratadoCentavos: 0, adicionais: [] },
      },
    });
  });

  it("deve invalidar os limites só depois do commit, e não quando a gravação falha", async () => {
    let commitou = false;
    prismaMock.$transaction.mockImplementation((async (fn: any) => {
      const valor = await fn(prismaMock);
      expect(invalidarEntitlements).not.toHaveBeenCalled();
      commitou = true;
      return valor;
    }) as never);
    await trocar({ diaVencimento: 10 });
    expect(commitou).toBe(true);
    expect(invalidarEntitlements).toHaveBeenCalledWith(CLINICA);

    vi.mocked(invalidarEntitlements).mockClear();
    prismaMock.backofficeAuditLog.create.mockRejectedValueOnce(new Error("auditoria fora"));
    await expect(trocar({ diaVencimento: 10 })).rejects.toThrow("auditoria fora");
    expect(invalidarEntitlements).not.toHaveBeenCalled();
  });

  it("deve informar os assentos que continuam acima do limite, por categoria", async () => {
    // A releitura dos limites acha a assinatura já no Gratuito: 1 profissional e 1 secretária.
    prismaMock.clinicaUsuario.count.mockImplementation(((args: any) =>
      Promise.resolve(args.where.perfil === "SECRETARIA" ? 1 : 4)) as never);

    const resposta = await trocar({ planoCodigo: "GRATUITO" });

    expect(resposta.assentosExcedentes).toEqual({ max_profissionais_clinicos: 3, max_secretarias: 0 });
  });
});

describe("trocarAssinatura — downgrade suave e adaptação (SAASN-254)", () => {
  const SAIU = { id: "v-1", usuarioId: "u-1" };
  const VOLTOU = { id: "v-2", usuarioId: "u-2" };

  /** Os limites lidos antes da gravação são os do plano `de`; depois dela, os do `para`. */
  function mudarLimites(de: string, para: string) {
    const doPlano = (plano: string) => (plano === "GRATUITO" ? GRATUITA : { ...PRO_ATIVA, plano });
    noBanco(doPlano(de));
    prismaMock.assinaturaClinica.upsert.mockImplementation((() => {
      noBanco(doPlano(para));
      return Promise.resolve({ id: "ass-1" });
    }) as never);
  }

  it.each(["PEDIDO_DA_CLINICA", "FALTA_DE_PAGAMENTO"] as const)(
    "deve inativar na hora e encerrar o período na redução por %s",
    async (motivo) => {
      mudarLimites("PRO", "GRATUITO");
      vi.mocked(aplicarDowngradeSuave).mockResolvedValue([SAIU]);

      await trocar({ planoCodigo: "GRATUITO", motivo });

      expect(aplicarDowngradeSuave).toHaveBeenCalledWith(prismaMock, CLINICA, AGORA);
      expect(vi.mocked(aplicarDowngradeSuave).mock.invocationCallOrder[0]!).toBeGreaterThan(
        prismaMock.assinaturaAdicional.deleteMany.mock.invocationCallOrder[0]!,
      );
      expect(encerrarAdaptacao).toHaveBeenCalledWith(prismaMock, CLINICA, "DOWNGRADE_APLICADO", AGORA);
      expect(avaliarAdaptacao).not.toHaveBeenCalled();
      expect(reativarVinculosDeDowngrade).not.toHaveBeenCalled();
    },
  );

  it("deve encerrar o período como REGULARIZADO quando a redução não tira ninguém", async () => {
    mudarLimites("PRO", "GRATUITO");

    await trocar({ planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA" });

    expect(encerrarAdaptacao).toHaveBeenCalledWith(prismaMock, CLINICA, "REGULARIZADO", AGORA);
  });

  it.each(["DECISAO_DA_PLATAFORMA", "CONTRATACAO"] as const)(
    "deve só avaliar a adaptação na redução por %s",
    async (motivo) => {
      mudarLimites("PRO", "GRATUITO");

      await trocar({ planoCodigo: "GRATUITO", motivo });

      expect(avaliarAdaptacao).toHaveBeenCalledWith(prismaMock, CLINICA, AGORA);
      expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
      expect(encerrarAdaptacao).not.toHaveBeenCalled();
    },
  );

  it("deve reativar e depois avaliar quando o limite aumenta, qualquer que seja o motivo", async () => {
    mudarLimites("GRATUITO", "PRO");

    await trocar({ diaVencimento: 10, motivo: "PEDIDO_DA_CLINICA" });

    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(reativarVinculosDeDowngrade).toHaveBeenCalledWith(
      prismaMock,
      CLINICA,
      expect.objectContaining({ max_profissionais_clinicos: 1 }),
    );
    expect(vi.mocked(reativarVinculosDeDowngrade).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(avaliarAdaptacao).mock.invocationCallOrder[0]!,
    );
  });

  it("sem mudança no limite, deve tirar o excedente só nos motivos sem prazo e não reativar ninguém", async () => {
    mudarLimites("PRO", "PRO");

    await trocar({ diaVencimento: 12, motivo: "DECISAO_DA_PLATAFORMA" });
    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(avaliarAdaptacao).toHaveBeenCalledTimes(1);

    await trocar({ diaVencimento: 10, motivo: "FALTA_DE_PAGAMENTO" });
    expect(aplicarDowngradeSuave).toHaveBeenCalledTimes(1);
    expect(avaliarAdaptacao).toHaveBeenCalledTimes(1);
    expect(reativarVinculosDeDowngrade).not.toHaveBeenCalled();
  });

  it("a pedido da clínica, deve manter o prazo se só o preço ou o vencimento mudou", async () => {
    const pacote = { codigo: "PACOTE_PROFISSIONAIS", quantidade: 1 };
    noBanco({ ...PRO_ATIVA, adicionais: [{ ...pacote, preco: 1990 }] });
    const pedir = (quantidade: number, resto: Partial<TrocarAssinaturaInput> = {}) =>
      trocar({ diaVencimento: 10, motivo: "PEDIDO_DA_CLINICA", adicionais: [{ ...pacote, quantidade }], ...resto });

    await pedir(1, { diaVencimento: 12, precoContratadoCentavos: 7000 });
    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(encerrarAdaptacao).not.toHaveBeenCalled();
    expect(avaliarAdaptacao).toHaveBeenCalledTimes(1);

    await pedir(1, { adicionais: [] });
    expect(aplicarDowngradeSuave).toHaveBeenCalledTimes(1);
    await pedir(1, { planoCodigo: "GRATUITO" });
    expect(aplicarDowngradeSuave).toHaveBeenCalledTimes(2);
  });

  it("a pedido da clínica, deve manter o prazo quando ela só contrata mais", async () => {
    const pacote = { codigo: "PACOTE_PROFISSIONAIS", quantidade: 2 };
    const pedir = (pedido: Partial<TrocarAssinaturaInput>) =>
      trocar({ diaVencimento: 10, motivo: "PEDIDO_DA_CLINICA", ...pedido });

    // Plano mais caro com o mesmo limite de assentos, como do Gratuito para o PLUS.
    noBanco(GRATUITA);
    await pedir({ planoCodigo: "PRO" });
    // Mais do mesmo adicional, e um adicional a mais.
    noBanco({ ...PRO_ATIVA, adicionais: [{ ...pacote, preco: 1990 }] });
    await pedir({ adicionais: [{ ...pacote, quantidade: 3 }] });
    noBanco(PRO_ATIVA);
    await pedir({ adicionais: [pacote] });
    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(avaliarAdaptacao).toHaveBeenCalledTimes(3);

    // Trocar um pelo outro ou diminuir a quantidade é reduzir.
    noBanco({ ...PRO_ATIVA, adicionais: [{ ...pacote, preco: 1990 }] });
    await pedir({ adicionais: [{ ...pacote, quantidade: 1 }] });
    expect(aplicarDowngradeSuave).toHaveBeenCalledTimes(1);
  });

  it("a pedido da clínica, um plano mais caro com menos assentos tira o excedente na hora", async () => {
    mudarLimites("ANTIGO", "GRATUITO"); // depois da troca, os limites caem de 2 para 1

    await trocar({ planoCodigo: "PRO", diaVencimento: 10, motivo: "PEDIDO_DA_CLINICA" });

    expect(aplicarDowngradeSuave).toHaveBeenCalledTimes(1);
  });

  it("a pedido da clínica, o adicional que o plano já inclui não conta como mudança de contrato", async () => {
    const templates = { codigo: "TEMPLATES_ILIMITADOS", quantidade: 1 };
    const pedir = () => trocar({ diaVencimento: 12, motivo: "PEDIDO_DA_CLINICA", adicionais: [templates] });

    // Contratado antes de o plano passar a incluí-lo: a troca o retira, mas o pedido é o mesmo.
    noBanco({ ...PRO_ATIVA, adicionais: [{ ...templates, preco: 990 }] });
    await pedir();
    // Já retirado numa troca anterior e enviado de novo.
    noBanco(PRO_ATIVA);
    await pedir();

    expect(aplicarDowngradeSuave).not.toHaveBeenCalled();
    expect(avaliarAdaptacao).toHaveBeenCalledTimes(2);
  });

  it("deve auditar só os ids dos vínculos e derrubar os sockets de quem saiu depois do commit", async () => {
    mudarLimites("PRO", "GRATUITO");
    vi.mocked(aplicarDowngradeSuave).mockResolvedValue([SAIU]);
    prismaMock.$transaction.mockImplementation((async (fn: any) => {
      const valor = await fn(prismaMock);
      expect(derrubarSockets).not.toHaveBeenCalled();
      return valor;
    }) as never);

    await trocar({ planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA" });

    expect(auditado().detalhesJson).toMatchObject({ vinculosInativados: ["v-1"], vinculosReativados: [] });
    expect(vi.mocked(derrubarSockets).mock.calls).toEqual([[`usuario:u-1:clinica:${CLINICA}`]]);

    prismaMock.backofficeAuditLog.create.mockClear();
    prismaMock.$transaction.mockImplementation((async (fn: any) => fn(prismaMock)) as never);
    mudarLimites("GRATUITO", "PRO");
    vi.mocked(reativarVinculosDeDowngrade).mockResolvedValue([VOLTOU]);
    await trocar({ diaVencimento: 10 });
    expect(auditado().detalhesJson).toMatchObject({ vinculosInativados: [], vinculosReativados: ["v-2"] });
    expect(derrubarSockets).toHaveBeenCalledTimes(1);
  });
});

describe("obterAssinatura (SAASN-247)", () => {
  it("deve devolver a assinatura com atualizadoEm, lido antes dos dados", async () => {
    noBanco(PRO_ATIVA);

    await expect(obterAssinatura(CLINICA)).resolves.toMatchObject({
      status: "ATIVA",
      plano: { codigo: "PRO", precoContratadoCentavos: 8990 },
      atualizadoEm: VERSAO.toISOString(),
    });
    expect(prismaMock.clinica.findUnique.mock.invocationCallOrder[0]!).toBeLessThan(
      prismaMock.assinaturaClinica.findUnique.mock.invocationCallOrder[0]!,
    );
  });

  it("deve responder 404 para clínica inexistente", async () => {
    prismaMock.clinica.findUnique.mockResolvedValue(null);
    await expect(obterAssinatura(CLINICA)).rejects.toMatchObject({ statusCode: 404 });
  });
});
