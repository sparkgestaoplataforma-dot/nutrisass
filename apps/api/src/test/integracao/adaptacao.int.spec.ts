import { afterAll, describe, expect, it } from "vitest";
import type { Perfil, TrocarAssinaturaInput } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { aplicarDowngradeSuave } from "@/modules/assinaturas/infra/adaptacao.service";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { obterAssinatura, trocarAssinatura } from "@/modules/backoffice/infra/assinaturas-backoffice.service";
import { criarClinicaGratuita, emailUnico, gerarCpf } from "./fixtures";

/** SAASN-254: downgrade suave e período de adaptação num Postgres real, pelo `PUT` da assinatura. */

afterAll(async () => {
  await prisma.$disconnect();
});

/** Clínica no PRO com dois nutricionistas e uma secretária; `antigo` entrou antes de `recente`. */
async function cenario() {
  const { clinicaId, proprietarioId } = await criarClinicaGratuita();
  const operador = await criarOperador({ nome: "Operador", email: emailUnico("adaptacao"), senha: "senha-de-integracao" });
  const trocar = async (pedido: Partial<TrocarAssinaturaInput>, operadorId = operador.id) => {
    const { atualizadoEm } = await obterAssinatura(clinicaId);
    return trocarAssinatura(
      clinicaId,
      { atualizadoEm, planoCodigo: "PRO", diaVencimento: 10, adicionais: [], motivo: "CONTRATACAO", ...pedido },
      { operadorId },
    );
  };
  const criar = async (perfil: Perfil, dia: number) => {
    const usuario = await prisma.usuario.create({
      data: {
        nome: "Equipe",
        email: emailUnico("equipe"),
        cpf: gerarCpf(),
        senha: "hash-irrelevante",
        vinculos: { create: { clinicaId, perfil, status: "ATIVO", criadoEm: new Date(Date.UTC(2026, 0, dia)) } },
      },
      select: { id: true },
    });
    return usuario.id;
  };
  await trocar({});
  const antigo = await criar("NUTRICIONISTA", 1);
  const recente = await criar("NUTRICIONISTA", 2);
  const secretaria = await criar("SECRETARIA", 3);

  const ativos = async () => {
    const vinculos = await prisma.clinicaUsuario.findMany({ where: { clinicaId, status: "ATIVO" }, select: { usuarioId: true } });
    return vinculos.map((v) => v.usuarioId).sort();
  };
  const periodos = () => prisma.periodoAdaptacaoClinica.findMany({ where: { clinicaId }, orderBy: { inicioEm: "asc" } });
  return { clinicaId, proprietarioId, antigo, recente, secretaria, trocar, ativos, periodos };
}

const PEDIDO = { planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA" } as const;
const PLATAFORMA = { planoCodigo: "GRATUITO", motivo: "DECISAO_DA_PLATAFORMA" } as const;

describe("adaptação e downgrade suave no banco", () => {
  it("deve inativar na hora por pedido da clínica e reativar ao voltar ao plano, menos quem saiu por MANUAL", async () => {
    const c = await cenario();
    const outra = await criarClinicaGratuita();
    await prisma.clinicaUsuario.create({ data: { clinicaId: outra.clinicaId, usuarioId: c.recente, perfil: "NUTRICIONISTA" } });
    await prisma.clinicaUsuario.update({
      where: { clinicaId_usuarioId: { clinicaId: c.clinicaId, usuarioId: c.antigo } },
      data: { status: "INATIVO", motivoInativacao: "MANUAL", inativadoEm: new Date() },
    });

    const { assentosExcedentes } = await c.trocar(PEDIDO);

    expect(assentosExcedentes).toEqual({ max_profissionais_clinicos: 0, max_secretarias: 0 });
    expect(await c.ativos()).toEqual([c.proprietarioId, c.secretaria].sort());
    expect(await c.periodos()).toEqual([]);
    expect(await prisma.clinicaUsuario.count({ where: { usuarioId: c.recente, clinicaId: outra.clinicaId, status: "ATIVO" } })).toBe(1);

    await c.trocar({});
    expect(await c.ativos()).toEqual([c.proprietarioId, c.recente, c.secretaria].sort());
  });

  it("deve abrir 60 dias por decisão da plataforma, sem tirar ninguém, e regularizar quando o plano volta", async () => {
    const c = await cenario();

    const { assentosExcedentes } = await c.trocar(PLATAFORMA);

    expect(assentosExcedentes).toEqual({ max_profissionais_clinicos: 2, max_secretarias: 0 });
    expect(await c.ativos()).toHaveLength(4);
    const [aberto, ...outros] = await c.periodos();
    expect(outros).toEqual([]);
    expect(aberto).toMatchObject({ encerradoEm: null, desfecho: null });
    expect(aberto!.fimEm.getTime() - aberto!.inicioEm.getTime()).toBe(60 * 24 * 60 * 60 * 1000);

    await c.trocar({});
    expect(await c.periodos()).toMatchObject([{ id: aberto!.id, desfecho: "REGULARIZADO", encerradoEm: expect.any(Date) }]);
  });

  it("deve manter o prazo quando o limite sobe a pedido da clínica e ainda sobra excedente", async () => {
    const c = await cenario();
    await c.trocar(PLATAFORMA);
    const abertos = await c.periodos();
    const catalogo = await prisma.adicional.create({
      data: {
        codigo: `UM_ASSENTO_${Date.now()}`,
        nome: "Um assento",
        descricao: "",
        precoCentavos: 990,
        multiplicavel: true,
        efeitoJson: { tipo: "PACOTE_COTA", cota: "max_profissionais_clinicos", incremento: 1 },
      },
    });

    await c.trocar({ ...PEDIDO, adicionais: [{ codigo: catalogo.codigo, quantidade: 1, precoUnitarioContratadoCentavos: 990 }] });

    expect(await c.ativos()).toHaveLength(4);
    expect(abertos).toMatchObject([{ profissionaisExcedentes: 2 }]);
    expect(await c.periodos()).toEqual([{ ...abertos[0], profissionaisExcedentes: 1 }]);
  });

  it("deve manter o prazo quando a clínica só pede para mudar o vencimento", async () => {
    const c = await cenario();
    await c.trocar({ planoCodigo: "PLUS", motivo: "DECISAO_DA_PLATAFORMA" });
    const abertos = await c.periodos();

    await c.trocar({ planoCodigo: "PLUS", diaVencimento: 15, motivo: "PEDIDO_DA_CLINICA" });

    expect(await c.ativos()).toHaveLength(4);
    expect(await c.periodos()).toEqual(abertos);
  });

  it("deve manter o prazo quando a clínica sobe para um plano com o mesmo limite de assentos", async () => {
    const c = await cenario();
    await c.trocar(PLATAFORMA);
    const abertos = await c.periodos();

    await c.trocar({ planoCodigo: "PLUS", motivo: "PEDIDO_DA_CLINICA" });

    expect(await c.ativos()).toHaveLength(4);
    expect(await c.periodos()).toEqual(abertos);
  });

  it("deve tirar o excedente e encerrar o período quando a clínica deixa de pagar, mesmo com o limite igual", async () => {
    const c = await cenario();
    // PLUS e Gratuito têm o mesmo limite de assentos: a segunda troca não reduz nada.
    await c.trocar({ planoCodigo: "PLUS", motivo: "DECISAO_DA_PLATAFORMA" });
    expect(await c.ativos()).toHaveLength(4);
    expect(await c.periodos()).toMatchObject([{ encerradoEm: null }]);

    await c.trocar({ planoCodigo: "GRATUITO", motivo: "FALTA_DE_PAGAMENTO" });

    expect(await c.ativos()).toEqual([c.proprietarioId, c.secretaria].sort());
    expect(await c.periodos()).toMatchObject([{ desfecho: "DOWNGRADE_APLICADO" }]);
  });

  it("deve inativar o vínculo mais recente primeiro e ser idempotente", async () => {
    const c = await cenario();
    const plano = await prisma.plano.findUniqueOrThrow({ where: { codigo: "GRATUITO" } });
    await prisma.assinaturaClinica.update({ where: { clinicaId: c.clinicaId }, data: { status: "GRATUITO", planoId: plano.id } });
    await prisma.cortesiaClinica.create({
      data: { clinicaId: c.clinicaId, motivo: "teste", cotasJson: { max_profissionais_clinicos: 2 } },
    });
    const aplicar = () => comTravaDaClinica(c.clinicaId, (tx) => aplicarDowngradeSuave(tx, c.clinicaId));

    expect(await aplicar()).toMatchObject([{ usuarioId: c.recente }]);
    expect(await aplicar()).toEqual([]);
    expect(await c.ativos()).toEqual([c.proprietarioId, c.antigo, c.secretaria].sort());
  });

  it("deve desfazer as inativações quando a auditoria falha", async () => {
    const c = await cenario();

    await expect(c.trocar(PEDIDO, "00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ code: "P2003" });

    expect(await c.ativos()).toHaveLength(4);
  });
});

describe("periodos_adaptacao_clinicas", () => {
  it("o índice deve impedir dois períodos abertos na mesma clínica, e o CHECK, encerrar sem desfecho", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const criar = () =>
      prisma.periodoAdaptacaoClinica.create({ data: { clinicaId, inicioEm: new Date(), fimEm: new Date(Date.now() + 1e9) } });

    const { id } = await criar();
    await expect(criar()).rejects.toMatchObject({ code: "P2002" });
    await expect(
      prisma.periodoAdaptacaoClinica.update({ where: { id }, data: { encerradoEm: new Date() } }),
    ).rejects.toThrow(/periodos_adaptacao_clinicas_encerramento_chk/);

    await prisma.periodoAdaptacaoClinica.update({ where: { id }, data: { encerradoEm: new Date(), desfecho: "REGULARIZADO" } });
    await expect(criar()).resolves.toBeDefined();
  });
});
