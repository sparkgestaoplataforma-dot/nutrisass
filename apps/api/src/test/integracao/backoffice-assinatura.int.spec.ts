import { afterAll, describe, expect, it } from "vitest";
import type { TrocarAssinaturaInput } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { criarOperador } from "@/modules/backoffice/infra/operadores.service";
import { obterAssinatura, trocarAssinatura } from "@/modules/backoffice/infra/assinaturas-backoffice.service";
import { criarClinicaGratuita, emailUnico, gerarCpf, sinal, terminaEm } from "./fixtures";

/** SAASN-247: a troca de plano e adicionais num Postgres real, com o catálogo das migrations. */

afterAll(async () => {
  await prisma.$disconnect();
});

const PACOTE = { codigo: "PACOTE_PROFISSIONAIS", quantidade: 2, precoUnitarioContratadoCentavos: 1990 };

async function cenario() {
  const { clinicaId } = await criarClinicaGratuita();
  const operador = await criarOperador({ nome: "Operador", email: emailUnico("troca"), senha: "senha-de-integracao" });
  /** Troca a partir da versão atual, como a tela faz. */
  const trocar = async (pedido: Partial<TrocarAssinaturaInput>, operadorId = operador.id) => {
    const { atualizadoEm } = await obterAssinatura(clinicaId);
    return trocarAssinatura(
      clinicaId,
      { atualizadoEm, planoCodigo: "PRO", adicionais: [], motivo: "CONTRATACAO", ...pedido },
      { operadorId },
    );
  };
  const auditorias = () => prisma.backofficeAuditLog.findMany({ where: { alvoTipo: "Clinica", alvoId: clinicaId } });
  return { clinicaId, operadorId: operador.id, trocar, auditorias };
}

async function criarProfissional(clinicaId: string) {
  await prisma.usuario.create({
    data: {
      nome: "Profissional",
      email: emailUnico("profissional"),
      cpf: gerarCpf(),
      senha: "hash-irrelevante",
      vinculos: { create: { clinicaId, perfil: "NUTRICIONISTA", status: "ATIVO" } },
    },
  });
}

describe("trocarAssinatura no banco", () => {
  it("deve subir para o PRO com pacote, retirar o redundante e voltar ao GRATUITO apontando os excedentes", async () => {
    const { clinicaId, trocar, auditorias } = await cenario();

    const subida = await trocar({
      diaVencimento: 10,
      adicionais: [PACOTE, { codigo: "TEMPLATES_ILIMITADOS", quantidade: 1 }],
    });
    expect(subida).toMatchObject({
      assinatura: { status: "ATIVA", plano: { codigo: "PRO", precoContratadoCentavos: 10990 }, totalMensalCentavos: 14970 },
      adicionaisRemovidos: [{ codigo: "TEMPLATES_ILIMITADOS" }],
      assentosExcedentes: { max_profissionais_clinicos: 0, max_secretarias: 0 },
    });
    expect(subida.assinatura.adicionais).toMatchObject([PACOTE]);

    await criarProfissional(clinicaId);
    await criarProfissional(clinicaId);
    const descida = await trocar({ planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA" });

    expect(descida).toMatchObject({
      assinatura: { status: "GRATUITO", plano: { codigo: "GRATUITO" }, adicionais: [], totalMensalCentavos: 0, diaVencimento: null },
      assentosExcedentes: { max_profissionais_clinicos: 2, max_secretarias: 0 },
    });
    expect(await prisma.clinicaUsuario.count({ where: { clinicaId, status: "ATIVO" } })).toBe(3);
    expect(await auditorias()).toHaveLength(2);
  });

  it("deve gravar assinatura, adicionais e auditoria juntos, ou nada", async () => {
    const { clinicaId, trocar, auditorias } = await cenario();
    const antes = await obterAssinatura(clinicaId);

    // Operador inexistente: a FK da auditoria, última gravação, falha.
    await expect(
      trocar({ diaVencimento: 10, adicionais: [PACOTE] }, "00000000-0000-4000-8000-000000000000"),
    ).rejects.toMatchObject({ code: "P2003" });

    expect(await obterAssinatura(clinicaId)).toEqual(antes);
    expect(await auditorias()).toEqual([]);
  });

  it("de duas trocas simultâneas sobre a mesma versão, só uma vale", async () => {
    const { clinicaId, operadorId } = await cenario();
    const { atualizadoEm } = await obterAssinatura(clinicaId);
    const trocar = (planoCodigo: string) =>
      trocarAssinatura(
        clinicaId,
        { atualizadoEm, planoCodigo, diaVencimento: 10, adicionais: [], motivo: "CONTRATACAO" },
        { operadorId },
      );

    const resultados = await Promise.allSettled([trocar("PRO"), trocar("PLUS")]);

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.find((r) => r.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });
  });

  it("deve criar a assinatura da clínica que não tem", async () => {
    const { clinicaId, trocar } = await cenario();
    await prisma.assinaturaClinica.delete({ where: { clinicaId } });

    const { assinatura } = await trocar({ planoCodigo: "PLUS", diaVencimento: 28 });

    expect(assinatura).toMatchObject({ status: "ATIVA", plano: { codigo: "PLUS" }, diaVencimento: 28 });
  });

  it("a troca espera um assertQuota em andamento na mesma clínica", async () => {
    const { clinicaId, trocar } = await cenario();
    await trocar({ diaVencimento: 10 });

    const conferiu = sinal();
    const gravar = sinal();
    const criacao = comTravaDaClinica(clinicaId, async (tx) => {
      await assertQuota(tx, clinicaId, "max_templates_plano");
      conferiu.liberar();
      await gravar.promessa;
    });
    await conferiu.promessa;

    const troca = trocar({ planoCodigo: "GRATUITO", motivo: "PEDIDO_DA_CLINICA" });
    const terminouDuranteACriacao = await terminaEm(troca, 500);
    gravar.liberar();
    await criacao;
    await troca;

    expect(terminouDuranteACriacao).toBe(false);
    expect((await obterAssinatura(clinicaId)).status).toBe("GRATUITO");
  });
});
