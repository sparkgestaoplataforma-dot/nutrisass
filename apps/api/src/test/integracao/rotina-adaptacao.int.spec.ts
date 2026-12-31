import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { COTAS_GRATUITAS, type CotasClinica, type Perfil } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { enviarEmail } from "@/shared/providers/email";
import { aplicarDowngradeSuave, avaliarAdaptacao } from "@/modules/assinaturas/infra/adaptacao.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { executarRotinaDeAdaptacao } from "@/modules/assinaturas/infra/rotina-adaptacao.service";
import { criarPlano, editarPlano } from "@/modules/backoffice/infra/catalogo-backoffice.service";
import { concederCortesia, encerrarCortesia } from "@/modules/backoffice/infra/cortesias-backoffice.service";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { criarClinicaGratuita, emailUnico, gerarCpf, sinal, terminaEm } from "./fixtures";

/**
 * SAASN-256: a rotina diária e a reativação por aumento de limite num Postgres real. Só o envio do
 * e-mail é simulado.
 */
vi.mock("@/shared/providers/email", () => ({ enviarEmail: vi.fn() }));

/** 6h de Brasília, o horário do cron. */
const DIA_0 = new Date("2026-12-29T09:00:00.000Z");
const noDia = (n: number) => new Date(DIA_0.getTime() + n * 24 * 60 * 60 * 1000);
const motivo = "teste";

let autor: { operadorId: string };
beforeAll(async () => {
  const { id } = await criarOperador({ nome: "Operador", email: emailUnico("rotina"), senha: "senha-de-integracao" });
  autor = { operadorId: id };
});
beforeEach(async () => {
  vi.mocked(enviarEmail).mockReset().mockResolvedValue(true);
  // A rotina percorre todas as clínicas: suspende as dos outros testes, que já terminaram.
  await prisma.clinica.updateMany({ where: { ativa: true }, data: { ativa: false } });
});
afterAll(() => prisma.$disconnect());

/** Clínica num plano próprio, com dois nutricionistas; `antigo` entrou antes de `recente`. */
async function cenario(profissionais = 3) {
  const dados = {
    nome: "Plano de teste",
    descricao: "",
    precoCentavos: 5000,
    ordemExibicao: 99,
    destaqueAncora: false,
    cotas: { ...COTAS_GRATUITAS, max_profissionais_clinicos: profissionais } as CotasClinica,
    recursos: { relatorios_completos: true },
    ativo: true,
  };
  const codigo = `T_${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`;
  let plano = await criarPlano({ codigo, ...dados }, autor);
  const { clinicaId, proprietarioId } = await criarClinicaGratuita();
  await prisma.assinaturaClinica.update({ where: { clinicaId }, data: { planoId: plano.id, status: "ATIVA" } });

  const criar = async (perfil: Perfil, dia: number) => {
    const { id } = await prisma.usuario.create({
      data: {
        nome: "Equipe",
        email: emailUnico("equipe"),
        cpf: gerarCpf(),
        senha: "hash-irrelevante",
        vinculos: { create: { clinicaId, perfil, status: "ATIVO", criadoEm: new Date(Date.UTC(2026, 0, dia)) } },
      },
      select: { id: true },
    });
    return id;
  };
  const antigo = await criar("NUTRICIONISTA", 1);
  const recente = await criar("NUTRICIONISTA", 2);

  return {
    clinicaId,
    planoId: plano.id,
    proprietarioId,
    antigo,
    recente,
    /** Edita só o limite de profissionais do plano, pelo catálogo. */
    limitar: async (max: number | null, outras: Partial<CotasClinica> = {}) => {
      const cotas = { ...dados.cotas, max_profissionais_clinicos: max, ...outras } as CotasClinica;
      plano = await editarPlano(plano.id, { ...dados, cotas, atualizadoEm: plano.atualizadoEm }, autor);
    },
    /** O dono tira alguém da equipe. */
    dispensar: (usuarioId: string) =>
      prisma.clinicaUsuario.update({
        where: { clinicaId_usuarioId: { clinicaId, usuarioId } },
        data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: new Date() },
      }),
    downgrade: () => comTravaDaClinica(clinicaId, (tx) => aplicarDowngradeSuave(tx, clinicaId)),
    ativos: async () => {
      const vinculos = await prisma.clinicaUsuario.findMany({ where: { clinicaId, status: "ATIVO" }, select: { usuarioId: true } });
      return vinculos.map((v) => v.usuarioId).sort();
    },
    periodos: () => prisma.periodoAdaptacaoClinica.findMany({ where: { clinicaId }, orderBy: { inicioEm: "asc" } }),
  };
}

/** Avisos enviados, pela chave de idempotência. */
const avisos = () => vi.mocked(enviarEmail).mock.calls.map(([mensagem]) => mensagem.chaveIdempotencia!.split(":")[2]);

describe("rotina diária do período de adaptação", () => {
  it("deve abrir o período quando o limite do plano caiu e avisar uma vez, mesmo rodando duas vezes no dia", async () => {
    const c = await cenario();
    await c.limitar(1);

    expect(await executarRotinaDeAdaptacao(DIA_0)).toEqual({ clinicas: 1, falhas: 0 });
    expect(await executarRotinaDeAdaptacao(DIA_0)).toEqual({ clinicas: 1, falhas: 0 });

    expect(await c.periodos()).toMatchObject([{ inicioEm: DIA_0, fimEm: noDia(60), avisoInicioEm: DIA_0, encerradoEm: null }]);
    expect(avisos()).toEqual(["INICIO"]);
    expect(vi.mocked(enviarEmail).mock.calls[0]![0].texto).toContain("2 profissionais clínicos");
    expect(await c.ativos()).toHaveLength(3);
  });

  it("deve abrir o período quando a cortesia venceu, e não enquanto ela vale", async () => {
    const c = await cenario(1);
    const { id } = await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 3 }, motivo }, autor);
    await executarRotinaDeAdaptacao(DIA_0);
    expect(await c.periodos()).toEqual([]);

    await prisma.cortesiaClinica.update({ where: { id }, data: { validoAte: new Date(Date.now() - 1000) } });
    await executarRotinaDeAdaptacao(DIA_0);
    expect(await c.periodos()).toMatchObject([{ encerradoEm: null }]);
  });

  it("deve avisar no início, a 30, 7 e 1 dia, e tirar o excedente só depois do último dia", async () => {
    const c = await cenario();
    await c.limitar(2);

    for (const dia of [0, 1, 30, 31, 53, 59, 60]) await executarRotinaDeAdaptacao(noDia(dia));
    expect(avisos()).toEqual(["INICIO", "DIAS_30", "DIAS_7", "DIAS_1"]);
    expect(await c.ativos()).toHaveLength(3);

    await executarRotinaDeAdaptacao(noDia(61));
    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
    const encerrado = [expect.objectContaining({ encerradoEm: noDia(61), desfecho: "DOWNGRADE_APLICADO" })];
    expect(await c.periodos()).toEqual(encerrado);

    await executarRotinaDeAdaptacao(noDia(62));
    expect(await c.periodos()).toEqual(encerrado);
    expect(avisos()).toHaveLength(4);
  });

  it("deve reenviar no dia seguinte o aviso que falhou, e não tirar ninguém sem o aviso de início", async () => {
    const c = await cenario();
    await c.limitar(1);
    vi.mocked(enviarEmail).mockResolvedValue(false);

    expect(await executarRotinaDeAdaptacao(DIA_0)).toEqual({ clinicas: 1, falhas: 1 });
    expect(await executarRotinaDeAdaptacao(noDia(61))).toEqual({ clinicas: 1, falhas: 1 });
    expect(await c.ativos()).toHaveLength(3);
    expect(await c.periodos()).toMatchObject([{ avisoInicioEm: null, fimEm: noDia(121), encerradoEm: null }]);

    vi.mocked(enviarEmail).mockResolvedValue(true);
    expect(await executarRotinaDeAdaptacao(noDia(62))).toEqual({ clinicas: 1, falhas: 0 });
    expect(await c.periodos()).toMatchObject([{ avisoInicioEm: noDia(62) }]);
  });

  it("deve recomeçar os 60 dias e os avisos quando uma segunda redução aumenta o excedente", async () => {
    const c = await cenario();
    await c.limitar(2);
    for (const dia of [0, 30, 53, 59]) await executarRotinaDeAdaptacao(noDia(dia));

    await c.limitar(1);
    await executarRotinaDeAdaptacao(noDia(60));
    await executarRotinaDeAdaptacao(noDia(61));

    expect(await c.ativos()).toHaveLength(3);
    expect(avisos()).toEqual(["INICIO", "DIAS_30", "DIAS_7", "DIAS_1", "INICIO"]);
    const [primeiro, ultimo] = [vi.mocked(enviarEmail).mock.calls[0]![0], vi.mocked(enviarEmail).mock.lastCall![0]];
    expect(ultimo.texto).toContain("2 profissionais clínicos");
    // Chave repetida faria o provedor recusar o e-mail novo.
    expect(ultimo.chaveIdempotencia).not.toBe(primeiro.chaveIdempotencia);
    expect(await c.periodos()).toMatchObject([{ inicioEm: noDia(60), fimEm: noDia(120), limiteProfissionais: 1 }]);
  });

  it.each(["o dono tira alguém e a plataforma reduz", "a plataforma reduz e o dono tira alguém"])(
    "deve recomeçar os 60 dias quando, entre duas execuções, %s",
    async (ordem) => {
      const c = await cenario();
      await c.limitar(2);
      for (const dia of [0, 30, 53]) await executarRotinaDeAdaptacao(noDia(dia));

      // O excedente termina em 1, como antes: só o limite mostra que houve outra redução.
      const passos = [() => c.dispensar(c.recente), () => c.limitar(1)];
      if (ordem.startsWith("a plataforma")) passos.reverse();
      for (const passo of passos) await passo();
      await executarRotinaDeAdaptacao(noDia(58));
      await executarRotinaDeAdaptacao(noDia(61));

      expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
      expect(avisos()).toEqual(["INICIO", "DIAS_30", "DIAS_7", "INICIO"]);
      expect(await c.periodos()).toMatchObject([{ inicioEm: noDia(58), fimEm: noDia(118), encerradoEm: null }]);
    },
  );

  it("deve manter o prazo quando o dono tira só parte do excedente e o limite não muda", async () => {
    const c = await cenario();
    await c.limitar(1);
    await executarRotinaDeAdaptacao(DIA_0);

    await c.dispensar(c.recente);
    await executarRotinaDeAdaptacao(noDia(1));

    expect(avisos()).toEqual(["INICIO"]);
    expect(await c.periodos()).toMatchObject([{ inicioEm: DIA_0, fimEm: noDia(60), encerradoEm: null }]);
  });

  it("deve recomeçar o prazo se o aviso de início não saiu a tempo, e só tirar alguém 60 dias depois dele", async () => {
    const c = await cenario();
    await c.limitar(1);
    vi.mocked(enviarEmail).mockResolvedValue(false);
    await executarRotinaDeAdaptacao(DIA_0);
    vi.mocked(enviarEmail).mockResolvedValue(true);

    // O job ficou parado e voltou na véspera do fim.
    for (const dia of [59, 61, 89, 112, 118, 119]) await executarRotinaDeAdaptacao(noDia(dia));
    expect(await c.ativos()).toHaveLength(3);
    expect(avisos()).toEqual(["INICIO", "INICIO", "DIAS_30", "DIAS_7", "DIAS_1"]);

    await executarRotinaDeAdaptacao(noDia(120));
    expect(await c.ativos()).toEqual([c.proprietarioId]);
  });

  it("não deve dar por entregue o aviso do prazo novo quando ele recomeça durante o envio do antigo", async () => {
    const c = await cenario();
    await c.limitar(2);
    const recomeco = new Date(DIA_0.getTime() + 60_000);
    vi.mocked(enviarEmail).mockImplementationOnce(async () => {
      // O que o `PUT` da assinatura faz numa nova redução, com o e-mail do job ainda em voo.
      await c.limitar(1);
      await comTravaDaClinica(c.clinicaId, (tx) => avaliarAdaptacao(tx, c.clinicaId, recomeco));
      return true;
    });

    await executarRotinaDeAdaptacao(DIA_0);
    expect(await c.periodos()).toMatchObject([{ inicioEm: recomeco, avisoInicioEm: null }]);

    await executarRotinaDeAdaptacao(noDia(1));
    expect(avisos()).toEqual(["INICIO", "INICIO"]);
    const [antigo, novo] = vi.mocked(enviarEmail).mock.calls.map(([mensagem]) => mensagem);
    expect(novo!.texto).toContain("2 profissionais clínicos");
    // Os dois prazos terminam no mesmo dia: com a chave repetida, o provedor recusaria o texto novo.
    expect(novo!.chaveIdempotencia).not.toBe(antigo!.chaveIdempotencia);
    expect(await c.periodos()).toMatchObject([{ avisoInicioEm: noDia(1) }]);
  });

  it.each(["a clínica ficou suspensa", "o job ficou parado"])(
    "deve dar mais 7 dias, com os avisos de 7 e 1 dia, quando o prazo venceu enquanto %s",
    async (caso) => {
      const c = await cenario();
      await c.limitar(2);
      await executarRotinaDeAdaptacao(DIA_0);
      if (caso.startsWith("a clínica")) {
        await prisma.clinica.update({ where: { id: c.clinicaId }, data: { ativa: false } });
        for (const dia of [30, 53, 59, 61]) await executarRotinaDeAdaptacao(noDia(dia));
        await prisma.clinica.update({ where: { id: c.clinicaId }, data: { ativa: true } });
      }

      for (const dia of [71, 72, 77, 78]) await executarRotinaDeAdaptacao(noDia(dia));
      expect(await c.ativos()).toHaveLength(3);
      expect(avisos()).toEqual(["INICIO", "DIAS_7", "DIAS_1"]);
      expect(await c.periodos()).toMatchObject([{ inicioEm: DIA_0, fimEm: noDia(78), encerradoEm: null }]);

      await executarRotinaDeAdaptacao(noDia(79));
      expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
      expect(await c.periodos()).toMatchObject([{ encerradoEm: noDia(79), desfecho: "DOWNGRADE_APLICADO" }]);
    },
  );

  it("não deve pular a clínica seguinte quando a última do lote é suspensa durante a execução", async () => {
    await prisma.clinica.createMany({ data: Array.from({ length: 101 }, () => ({ nome: "Lote", tipo: "CLINICA" as const })) });
    const ids = (await prisma.clinica.findMany({ where: { ativa: true }, orderBy: { id: "asc" }, select: { id: true } })).map((c) => c.id);
    const travou = sinal();
    const terminar = sinal();
    const suspensao = comTravaDaClinica(ids[99]!, async (tx) => {
      travou.liberar();
      await terminar.promessa;
      await tx.clinica.update({ where: { id: ids[99]! }, data: { ativa: false } });
    });
    await travou.promessa;
    const rotina = executarRotinaDeAdaptacao(DIA_0);
    expect(await terminaEm(rotina, 1500)).toBe(false);
    terminar.liberar();
    await suspensao;

    expect(await rotina).toEqual({ clinicas: 101, falhas: 0 });
  });

  it("deve esperar na fila da clínica enquanto um assertQuota a trava", async () => {
    const c = await cenario();
    await c.limitar(1);
    const travou = sinal();
    const terminar = sinal();
    const criacao = comTravaDaClinica(c.clinicaId, async (tx) => {
      travou.liberar();
      await terminar.promessa;
      await assertQuota(tx, c.clinicaId, "max_secretarias");
    });
    await travou.promessa;

    const rotina = executarRotinaDeAdaptacao(DIA_0);
    expect(await terminaEm(rotina, 500)).toBe(false);
    expect(await c.periodos()).toEqual([]);

    terminar.liberar();
    await criacao;
    expect(await rotina).toEqual({ clinicas: 1, falhas: 0 });
    expect(await c.periodos()).toHaveLength(1);
  });
});

describe("aumento de limite de assentos", () => {
  it("a cortesia deve reativar quem saiu por downgrade, até a cota, e regularizar o período", async () => {
    const c = await cenario();
    await c.limitar(1);
    await c.downgrade();
    expect(await c.ativos()).toEqual([c.proprietarioId]);

    const { id } = await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 2 }, motivo }, autor);

    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
    const auditoria = await prisma.backofficeAuditLog.findFirstOrThrow({ where: { alvoId: id, acao: "CONCEDER_CORTESIA" } });
    expect((auditoria.detalhesJson as { vinculosReativados: string[] }).vinculosReativados).toHaveLength(1);
  });

  it("encerrar a cortesia que escondia uma maior deve reativar", async () => {
    const c = await cenario();
    await c.limitar(1);
    await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 3 }, motivo }, autor);
    const menor = await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 1 }, motivo }, autor);
    await c.downgrade();

    await encerrarCortesia(c.clinicaId, menor.id, { motivo }, autor);

    expect(await c.ativos()).toHaveLength(3);
  });

  it("o catálogo deve reativar na hora só nas clínicas do plano, até a cota, com auditoria por clínica", async () => {
    const [c, outra] = [await cenario(), await cenario()];
    for (const clinica of [c, outra]) {
      await clinica.limitar(1);
      await clinica.downgrade();
    }

    await c.limitar(2);

    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
    expect(await outra.ativos()).toEqual([outra.proprietarioId]);
    const reativacoes = await prisma.backofficeAuditLog.findMany({
      where: { acao: "REATIVAR_EQUIPE_POR_PLANO", alvoId: { in: [c.clinicaId, outra.clinicaId] } },
    });
    expect(reativacoes).toMatchObject([{ ...autor, alvoId: c.clinicaId, detalhesJson: { planoId: c.planoId } }]);
  });

  it("o catálogo deve encerrar o período de quem passou a caber no limite", async () => {
    const c = await cenario();
    await c.limitar(1);
    await executarRotinaDeAdaptacao(DIA_0);

    await c.limitar(null);

    expect(await c.periodos()).toMatchObject([{ desfecho: "REGULARIZADO" }]);
    expect(await c.ativos()).toHaveLength(3);
  });

  it("aumentar só as secretárias não deve reativar profissional clínico na vaga que o dono abriu", async () => {
    const c = await cenario();
    await c.limitar(2);
    await c.downgrade();
    await c.dispensar(c.antigo);

    await concederCortesia(c.clinicaId, { cotas: { max_secretarias: 5 }, motivo }, autor);
    await c.limitar(2, { max_secretarias: 9 });

    expect(await c.ativos()).toEqual([c.proprietarioId]);
  });

  it("não deve reativar ninguém quando a vaga abriu sem aumento do limite efetivo", async () => {
    const c = await cenario();
    await c.limitar(1);
    await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 2 }, motivo }, autor);
    await c.downgrade();
    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
    await c.dispensar(c.antigo);

    await executarRotinaDeAdaptacao(DIA_0);
    // A cortesia de 2 já cobria: subir o plano de 1 para 2 não muda o limite da clínica.
    await c.limitar(2);

    expect(await c.ativos()).toEqual([c.proprietarioId]);
  });
});
