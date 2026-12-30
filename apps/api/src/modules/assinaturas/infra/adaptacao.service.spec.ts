import { beforeEach, describe, expect, it, vi } from "vitest";
import { COTAS_GRATUITAS, type CotasClinica } from "@nutricao/shared";
import { mockDeep, mockReset } from "vitest-mock-extended";
import type { PrismaClient } from "../../../../prisma/generated/client";
import { lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";
import { comoTransacaoTravada } from "@/test/transacao-travada";
import {
  ajustarAoAumentoDeLimite,
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
  prorrogarPrazo,
  reativarVinculosDeDowngrade,
  recomecarPrazo,
} from "./adaptacao.service";

vi.mock("@/modules/assinaturas/infra/entitlements.service", () => ({ lerEntitlementsNaTransacao: vi.fn() }));

const CLINICA = "clinica-1";
const AGORA = new Date("2026-12-29T15:00:00.000Z");
const EM_60_DIAS = new Date("2027-02-27T15:00:00.000Z");
const txMock = mockDeep<PrismaClient>();
const tx = comoTransacaoTravada(txMock, CLINICA);

interface Vinculo {
  id: string;
  usuarioId: string;
  clinicaId: string;
  perfil: string;
  status: string;
  motivoInativacao: string | null;
  inativadoEm: Date | null;
  criadoEm: Date;
}
let vinculos: Vinculo[];

function vinculo(id: string, perfil: string, dia: number, extra: Partial<Vinculo> = {}): Vinculo {
  return {
    id,
    usuarioId: `u-${id}`,
    clinicaId: CLINICA,
    perfil,
    status: "ATIVO",
    motivoInativacao: null,
    inativadoEm: null,
    criadoEm: new Date(Date.UTC(2026, 0, dia)),
    ...extra,
  };
}
const inativo = (motivoInativacao: string) => ({ status: "INATIVO", motivoInativacao, inativadoEm: AGORA });
const ativos = () => vinculos.filter((v) => v.status === "ATIVO").map((v) => v.id);

/** Filtro mínimo do Prisma: igualdade e `in`. */
const casa = (v: Vinculo, where: Record<string, any> = {}) =>
  Object.entries(where).every(([campo, valor]) => {
    const atual = v[campo as keyof Vinculo];
    return valor !== null && typeof valor === "object" ? valor.in.includes(atual) : atual === valor;
  });

const comCotas = (cotas: Partial<CotasClinica>) =>
  vi.mocked(lerEntitlementsNaTransacao).mockResolvedValue({
    status: "ATIVA",
    planoCodigo: "PRO",
    cotas: { ...COTAS_GRATUITAS, ...cotas },
    recursos: { relatorios_completos: true },
    toleranciaAte: null,
  });

beforeEach(() => {
  mockReset(txMock);
  vi.mocked(lerEntitlementsNaTransacao).mockReset();
  txMock.clinicaUsuario.findMany.mockImplementation(((args: any) =>
    Promise.resolve(vinculos.filter((v) => casa(v, args.where)))) as never);
  txMock.clinicaUsuario.updateMany.mockImplementation(((args: any) => {
    const alvos = vinculos.filter((v) => casa(v, args.where));
    alvos.forEach((v) => Object.assign(v, args.data));
    return Promise.resolve({ count: alvos.length });
  }) as never);
  txMock.clinica.findUnique.mockResolvedValue({ tipo: "CLINICA" } as never);
  vinculos = [
    vinculo("dono", "PROPRIETARIO", 20),
    vinculo("nutri-1", "NUTRICIONISTA", 1),
    vinculo("admin", "ADMIN", 2),
    vinculo("nutri-2", "NUTRICIONISTA", 3),
    vinculo("sec-1", "SECRETARIA", 4),
    vinculo("sec-2", "SECRETARIA", 5),
    vinculo("fora", "NUTRICIONISTA", 30, { clinicaId: "clinica-2", usuarioId: "u-nutri-2" }),
  ];
});

describe("aplicarDowngradeSuave (SAASN-254)", () => {
  it("deve inativar do mais recente para o mais antigo, por categoria, sem tocar no proprietário", async () => {
    comCotas({ max_profissionais_clinicos: 2, max_secretarias: 1 });

    const inativados = await aplicarDowngradeSuave(tx, CLINICA, AGORA);

    expect(inativados).toEqual([
      { id: "nutri-2", usuarioId: "u-nutri-2" },
      { id: "admin", usuarioId: "u-admin" },
      { id: "sec-2", usuarioId: "u-sec-2" },
    ]);
    expect(ativos()).toEqual(["dono", "nutri-1", "sec-1", "fora"]);
    expect(vinculos.find((v) => v.id === "admin")).toMatchObject({
      status: "INATIVO",
      motivoInativacao: "DOWNGRADE_PLANO",
      inativadoEm: AGORA,
    });
  });

  it("deve manter vínculos em outras clínicas e o Usuario global", async () => {
    comCotas({ max_profissionais_clinicos: 1, max_secretarias: 0 });

    await aplicarDowngradeSuave(tx, CLINICA, AGORA);

    expect(ativos()).toContain("fora");
    for (const [args] of txMock.clinicaUsuario.updateMany.mock.calls) expect(args.where).toMatchObject({ clinicaId: CLINICA });
    expect(txMock.usuario.update).not.toHaveBeenCalled();
    expect(txMock.usuario.updateMany).not.toHaveBeenCalled();
  });

  it("deve ser idempotente", async () => {
    comCotas({ max_profissionais_clinicos: 2, max_secretarias: 1 });
    await aplicarDowngradeSuave(tx, CLINICA, AGORA);
    const depoisDaPrimeira = structuredClone(vinculos);

    expect(await aplicarDowngradeSuave(tx, CLINICA, EM_60_DIAS)).toEqual([]);
    expect(vinculos).toEqual(depoisDaPrimeira);
  });

  it("deve recusar uma clínica que não é a travada", async () => {
    await expect(aplicarDowngradeSuave(tx, "clinica-2", AGORA)).rejects.toThrow(/transação travou clinica-1/);
    expect(txMock.clinicaUsuario.updateMany).not.toHaveBeenCalled();
  });
});

describe("reativarVinculosDeDowngrade (SAASN-254)", () => {
  const SEM_ASSENTOS = { max_profissionais_clinicos: 0, max_secretarias: 0 };
  beforeEach(() => {
    vinculos = [
      vinculo("dono", "PROPRIETARIO", 1),
      vinculo("manual", "NUTRICIONISTA", 2, inativo("MANUAL")),
      vinculo("nutri-2", "NUTRICIONISTA", 4, inativo("DOWNGRADE_PLANO")),
      vinculo("nutri-1", "ADMIN", 3, inativo("DOWNGRADE_PLANO")),
      vinculo("nutri-3", "NUTRICIONISTA", 5, inativo("DOWNGRADE_PLANO")),
      vinculo("sec-1", "SECRETARIA", 6, inativo("DOWNGRADE_PLANO")),
      vinculo("fora", "NUTRICIONISTA", 1, { clinicaId: "clinica-2", ...inativo("DOWNGRADE_PLANO") }),
    ];
  });

  it("deve reativar só DOWNGRADE_PLANO, do mais antigo para o mais recente, e parar na cota", async () => {
    comCotas({ max_profissionais_clinicos: 3, max_secretarias: 0 });

    const reativados = await reativarVinculosDeDowngrade(tx, CLINICA, SEM_ASSENTOS);

    expect(reativados.map((v) => v.id)).toEqual(["nutri-1", "nutri-2"]);
    expect(ativos()).toEqual(["dono", "nutri-2", "nutri-1"]);
    // O CHECK do banco exige motivo e data nulos no vínculo ativo.
    expect(vinculos.find((v) => v.id === "nutri-1")).toMatchObject({ motivoInativacao: null, inativadoEm: null });
  });

  it("deve reativar todos no ilimitado, menos o MANUAL e os de outra clínica", async () => {
    comCotas({ max_profissionais_clinicos: null, max_secretarias: null });

    await reativarVinculosDeDowngrade(tx, CLINICA, SEM_ASSENTOS);

    expect(vinculos.filter((v) => v.status === "INATIVO").map((v) => v.id)).toEqual(["manual", "fora"]);
  });

  it("não deve reativar ninguém em clínica AUTONOMO", async () => {
    comCotas({ max_profissionais_clinicos: null });
    txMock.clinica.findUnique.mockResolvedValue({ tipo: "AUTONOMO" } as never);

    expect(await reativarVinculosDeDowngrade(tx, CLINICA, SEM_ASSENTOS)).toEqual([]);
    expect(ativos()).toEqual(["dono"]);
  });
});

describe("avaliarAdaptacao (SAASN-254)", () => {
  const ABERTO = { id: "p-1", fimEm: EM_60_DIAS, limiteProfissionais: 2, limiteSecretarias: COTAS_GRATUITAS.max_secretarias };

  it("deve abrir 60 dias quando há excedente e nenhum período aberto", async () => {
    comCotas({ max_profissionais_clinicos: 2 });
    txMock.periodoAdaptacaoClinica.findFirst.mockResolvedValue(null);

    await avaliarAdaptacao(tx, CLINICA, AGORA);

    expect(txMock.periodoAdaptacaoClinica.create).toHaveBeenCalledTimes(1);
    expect(txMock.periodoAdaptacaoClinica.create.mock.calls[0]![0].data).toEqual({
      clinicaId: CLINICA,
      inicioEm: AGORA,
      fimEm: EM_60_DIAS,
      limiteProfissionais: 2,
      limiteSecretarias: COTAS_GRATUITAS.max_secretarias,
    });
    expect(txMock.clinicaUsuario.updateMany).not.toHaveBeenCalled();
  });

  it("deve manter o prazo do período já aberto enquanto houver excedente", async () => {
    comCotas({ max_profissionais_clinicos: 2 });
    txMock.periodoAdaptacaoClinica.findFirst.mockResolvedValue(ABERTO as never);

    await avaliarAdaptacao(tx, CLINICA, AGORA);

    expect(txMock.periodoAdaptacaoClinica.create).not.toHaveBeenCalled();
    expect(txMock.periodoAdaptacaoClinica.updateMany).not.toHaveBeenCalled();
  });

  it("deve encerrar como REGULARIZADO quando a clínica se ajusta", async () => {
    comCotas({ max_profissionais_clinicos: 4, max_secretarias: 2 });

    await avaliarAdaptacao(tx, CLINICA, AGORA);

    expect(txMock.periodoAdaptacaoClinica.updateMany).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, encerradoEm: null },
      data: { encerradoEm: AGORA, desfecho: "REGULARIZADO" },
    });
    expect(txMock.periodoAdaptacaoClinica.create).not.toHaveBeenCalled();
  });

  it("não deve abrir período por excesso só de modelos, questionários ou alimentos", async () => {
    comCotas({
      max_profissionais_clinicos: 4,
      max_secretarias: 2,
      max_templates_plano: 0,
      max_questionarios: 0,
      max_alimentos_custom: 0,
    });
    txMock.planoAlimentar.count.mockResolvedValue(9);
    txMock.questionario.count.mockResolvedValue(9);
    txMock.alimento.count.mockResolvedValue(9);

    await avaliarAdaptacao(tx, CLINICA, AGORA);

    expect(txMock.periodoAdaptacaoClinica.create).not.toHaveBeenCalled();
  });
});

describe("avaliarAdaptacao: o período que devolve (SAASN-256)", () => {
  const AVISOS = { avisoInicioEm: AGORA, aviso30Em: null, aviso7Em: null, aviso1Em: null };
  const excedentes = { max_profissionais_clinicos: 2, max_secretarias: 1 };

  it("deve devolver o período recém-aberto e o já aberto, com o excedente por categoria", async () => {
    comCotas({ max_profissionais_clinicos: 2, max_secretarias: 1 });
    const novo = { id: "p-novo", fimEm: EM_60_DIAS, ...AVISOS, avisoInicioEm: null };
    txMock.periodoAdaptacaoClinica.findFirst.mockResolvedValueOnce(null);
    txMock.periodoAdaptacaoClinica.create.mockResolvedValue(novo as never);
    expect(await avaliarAdaptacao(tx, CLINICA, AGORA)).toEqual({ ...novo, excedentes });

    const aberto = { id: "p-1", fimEm: AGORA, ...AVISOS };
    const gravado = { limiteProfissionais: 2, limiteSecretarias: 1 };
    txMock.periodoAdaptacaoClinica.findFirst.mockResolvedValueOnce({ ...aberto, ...gravado } as never);
    expect(await avaliarAdaptacao(tx, CLINICA, AGORA)).toEqual({ ...aberto, excedentes });
  });

  it("deve devolver null quando a equipe cabe no limite", async () => {
    comCotas({ max_profissionais_clinicos: 4, max_secretarias: 2 });

    expect(await avaliarAdaptacao(tx, CLINICA, AGORA)).toBeNull();
  });
});

describe("avaliarAdaptacao: limite que muda com o prazo aberto (SAASN-256)", () => {
  const JA_AVISADO = { avisoInicioEm: AGORA, aviso30Em: AGORA, aviso7Em: AGORA, aviso1Em: AGORA };
  const NAO_AVISADO = { avisoInicioEm: null, aviso30Em: null, aviso7Em: null, aviso1Em: null };
  const DO_ABERTO = { clinicaId: CLINICA, encerradoEm: null };
  /** Limites gravados no período; os de hoje são 2 profissionais (4 ativos) e 1 secretária (2 ativas). */
  const avaliarCom = async (
    limiteProfissionais: number | null,
    limiteSecretarias: number | null,
    hoje: Partial<CotasClinica> = {},
  ) => {
    comCotas({ max_profissionais_clinicos: 2, max_secretarias: 1, ...hoje });
    const aberto = { id: "p-1", fimEm: AGORA, ...JA_AVISADO, limiteProfissionais, limiteSecretarias };
    txMock.periodoAdaptacaoClinica.findFirst.mockResolvedValue(aberto as never);
    const periodo = await avaliarAdaptacao(tx, CLINICA, AGORA);
    return { periodo, gravado: txMock.periodoAdaptacaoClinica.updateMany.mock.calls.map(([a]) => a) };
  };
  const ATUAL = { limiteProfissionais: 2, limiteSecretarias: 1 };

  it.each([
    ["o limite de profissionais caiu", 3, 1],
    ["o limite de secretárias caiu", 2, 2],
    ["o limite era ilimitado", null, 1],
    ["um limite caiu e o outro subiu", 3, 0],
  ])("quando %s, deve recomeçar os 60 dias e os avisos", async (_caso, profissionais, secretarias) => {
    const { periodo, gravado } = await avaliarCom(profissionais, secretarias);

    expect(periodo).toMatchObject({ id: "p-1", fimEm: EM_60_DIAS, ...NAO_AVISADO });
    expect(gravado).toEqual([
      { where: DO_ABERTO, data: { inicioEm: AGORA, fimEm: EM_60_DIAS, ...NAO_AVISADO, ...ATUAL } },
    ]);
  });

  it("deve recomeçar na nova redução mesmo que o dono tenha tirado alguém e o excedente não tenha crescido", async () => {
    // Limite 3 com 4 ativos: 1 excedente, que o dono tirou. O limite cai para 2: 1 excedente de novo.
    vinculos.find((v) => v.id === "nutri-2")!.status = "INATIVO";

    const { periodo } = await avaliarCom(3, 1);

    expect(periodo).toMatchObject({ fimEm: EM_60_DIAS, ...NAO_AVISADO, excedentes: { max_profissionais_clinicos: 1 } });
  });

  it("deve manter o prazo e não gravar nada quando só o dono tirou alguém", async () => {
    vinculos.find((v) => v.id === "nutri-2")!.status = "INATIVO";

    const { periodo, gravado } = await avaliarCom(2, 1);

    expect(periodo).toMatchObject({ fimEm: AGORA, ...JA_AVISADO });
    expect(gravado).toEqual([]);
  });

  it.each([
    ["o limite subiu e ainda há excedente", 1, 1, {}, ATUAL],
    ["caiu o limite de uma categoria sem excedente", 2, 5, { max_secretarias: 2 }, { ...ATUAL, limiteSecretarias: 2 }],
  ])("quando %s, deve manter o prazo e guardar o limite novo", async (_caso, profissionais, secretarias, hoje, data) => {
    const { periodo, gravado } = await avaliarCom(profissionais, secretarias, hoje);

    expect(periodo).toMatchObject({ fimEm: AGORA, ...JA_AVISADO });
    expect(gravado).toEqual([{ where: DO_ABERTO, data }]);
  });
});

describe("recomecarPrazo (SAASN-256)", () => {
  it("deve dar 60 dias a partir de agora, sem nenhum aviso, só ao período aberto da clínica travada", async () => {
    const novo = { fimEm: EM_60_DIAS, avisoInicioEm: null, aviso30Em: null, aviso7Em: null, aviso1Em: null };

    expect(await recomecarPrazo(tx, CLINICA, AGORA)).toMatchObject(novo);

    expect(txMock.periodoAdaptacaoClinica.updateMany).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, encerradoEm: null },
      data: { inicioEm: AGORA, ...novo },
    });
    await expect(recomecarPrazo(tx, "clinica-2", AGORA)).rejects.toThrow(/transação travou clinica-1/);
  });
});

describe("prorrogarPrazo (SAASN-256)", () => {
  it("deve dar 7 dias a partir de agora, com os avisos de 7 e 1 dia por mandar, sem mexer no início", async () => {
    const novo = { fimEm: new Date("2027-01-05T15:00:00.000Z"), aviso7Em: null, aviso1Em: null };

    expect(await prorrogarPrazo(tx, CLINICA, AGORA)).toEqual(novo);

    expect(txMock.periodoAdaptacaoClinica.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { clinicaId: CLINICA, encerradoEm: null },
      data: novo,
    });
    await expect(prorrogarPrazo(tx, "clinica-2", AGORA)).rejects.toThrow(/transação travou clinica-1/);
  });
});

describe("ajustarAoAumentoDeLimite (SAASN-256)", () => {
  const cotas = (parcial: Partial<CotasClinica>): CotasClinica => ({ ...COTAS_GRATUITAS, ...parcial });
  beforeEach(() => {
    vinculos = [vinculo("dono", "PROPRIETARIO", 1), vinculo("nutri-1", "NUTRICIONISTA", 2, inativo("DOWNGRADE_PLANO"))];
  });

  it("deve reativar até a cota e encerrar o período quando o limite de assentos sobe", async () => {
    comCotas({ max_profissionais_clinicos: 2 });

    const reativados = await ajustarAoAumentoDeLimite(tx, CLINICA, cotas({ max_profissionais_clinicos: 1 }), AGORA);

    expect(reativados).toEqual([{ id: "nutri-1", usuarioId: "u-nutri-1" }]);
    expect(txMock.periodoAdaptacaoClinica.updateMany.mock.calls[0]![0].data).toMatchObject({ desfecho: "REGULARIZADO" });
  });

  it("deve reativar só na categoria cujo limite subiu, mesmo com vaga aberta na outra", async () => {
    vinculos.push(vinculo("sec-1", "SECRETARIA", 3, inativo("DOWNGRADE_PLANO")));
    comCotas({ max_profissionais_clinicos: 2, max_secretarias: 1 });

    const antes = cotas({ max_profissionais_clinicos: 2, max_secretarias: 0 });

    expect(await ajustarAoAumentoDeLimite(tx, CLINICA, antes, AGORA)).toEqual([{ id: "sec-1", usuarioId: "u-sec-1" }]);
    expect(ativos()).toEqual(["dono", "sec-1"]);
  });

  it.each([
    ["a vaga abriu sem aumento de limite", { max_profissionais_clinicos: 5 }],
    ["o limite caiu", { max_profissionais_clinicos: 9 }],
    ["só outra cota subiu", { max_profissionais_clinicos: 5, max_questionarios: 0 }],
  ])("não deve reativar ninguém nem mexer no período quando %s", async (_caso, antes) => {
    comCotas({ max_profissionais_clinicos: 5 });

    expect(await ajustarAoAumentoDeLimite(tx, CLINICA, cotas(antes), AGORA)).toEqual([]);
    expect(ativos()).toEqual(["dono"]);
    expect(txMock.periodoAdaptacaoClinica.updateMany).not.toHaveBeenCalled();
    expect(txMock.periodoAdaptacaoClinica.create).not.toHaveBeenCalled();
  });
});

describe("encerrarAdaptacao (SAASN-254)", () => {
  it("deve gravar o desfecho só no período aberto da clínica travada", async () => {
    await encerrarAdaptacao(tx, CLINICA, "DOWNGRADE_APLICADO", AGORA);

    expect(txMock.periodoAdaptacaoClinica.updateMany).toHaveBeenCalledWith({
      where: { clinicaId: CLINICA, encerradoEm: null },
      data: { encerradoEm: AGORA, desfecho: "DOWNGRADE_APLICADO" },
    });
    await expect(encerrarAdaptacao(tx, "clinica-2", "REGULARIZADO", AGORA)).rejects.toThrow(/transação travou clinica-1/);
  });
});
