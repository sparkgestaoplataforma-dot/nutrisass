import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { COTAS_GRATUITAS, type CotasClinica, type Perfil } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { enviarEmail } from "@/shared/providers/email";
import { aplicarDowngradeSuave } from "@/modules/assinaturas/infra/adaptacao.service";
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
    limitar: async (max: number | null) => {
      const cotas = { ...dados.cotas, max_profissionais_clinicos: max } as CotasClinica;
      plano = await editarPlano(plano.id, { ...dados, cotas, atualizadoEm: plano.atualizadoEm }, autor);
    },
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

  it("deve reenviar no dia seguinte o aviso que falhou, e não tirar ninguém sem nenhum aviso entregue", async () => {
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

  it("não deve reativar ninguém quando a vaga abriu sem aumento do limite efetivo", async () => {
    const c = await cenario();
    await c.limitar(1);
    await concederCortesia(c.clinicaId, { cotas: { max_profissionais_clinicos: 2 }, motivo }, autor);
    await c.downgrade();
    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo].sort());
    await prisma.clinicaUsuario.update({
      where: { clinicaId_usuarioId: { clinicaId: c.clinicaId, usuarioId: c.antigo } },
      data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: new Date() },
    });

    await executarRotinaDeAdaptacao(DIA_0);
    // A cortesia de 2 já cobria: subir o plano de 1 para 2 não muda o limite da clínica.
    await c.limitar(2);

    expect(await c.ativos()).toEqual([c.proprietarioId]);
  });
});
