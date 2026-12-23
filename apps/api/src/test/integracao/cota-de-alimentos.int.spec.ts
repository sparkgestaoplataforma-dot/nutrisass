import { afterAll, describe, expect, it } from "vitest";
import { CHAVES_COTA, CODIGOS_ERRO, COTAS_GRATUITAS } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { criarAlimento, excluir } from "@/modules/alimentos/infra/alimentos.service";
import { criarPlanoAlimentar } from "@/modules/planos-alimentares/infra/planos-alimentares.service";
import { contarUso } from "@/modules/assinaturas/infra/contadores-uso";
import { criarClinicaGratuita, gerarCpf } from "./fixtures";

/**
 * Cota de alimentos próprios (SAASN-240) num Postgres real: excluir um alimento em uso só o
 * oculta, e ele continua ocupando a vaga enquanto algum plano ou modelo o usar.
 */
const LIMITE = COTAS_GRATUITAS.max_alimentos_custom!;

afterAll(async () => {
  await prisma.$disconnect();
});

const usoDe = (clinicaId: string) => contarUso(prisma, clinicaId, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);

function novoAlimento(clinicaId: string, nome = "Alimento integração") {
  return criarAlimento(clinicaId, { nome, calorias: 100, proteinas: 1, carboidratos: 1, gorduras: 1 });
}

/** Plano de um paciente (ou modelo, sem paciente) com um item por alimento informado. */
async function usarEmPlano(clinicaId: string, usuarioId: string, alimentoIds: string[], isTemplate = false) {
  const paciente = isTemplate
    ? null
    : await prisma.paciente.create({ data: { cpf: gerarCpf() }, select: { id: true } });

  return prisma.planoAlimentar.create({
    data: {
      clinicaId,
      pacienteId: paciente?.id,
      usuarioId,
      titulo: "Plano integração",
      isTemplate,
      refeicoes: {
        create: {
          nome: "Almoço",
          horario: "12:00",
          ordem: 0,
          opcoes: {
            create: {
              ordem: 0,
              alimentos: {
                create: alimentoIds.map((alimentoId) => ({ alimentoId, alimento: "Item", quantidade: 100, unidade: "g" })),
              },
            },
          },
        },
      },
    },
    select: { id: true },
  });
}

describe("cota de alimentos próprios: o alimento excluído em uso continua ocupando a vaga", () => {
  it("deve responder 402 ao criar alimento depois de excluir um que está em uso, com a cota cheia", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const alimentos = [];
    for (let i = 0; i < LIMITE; i++) alimentos.push(await novoAlimento(clinicaId, `Alimento ${i}`));
    const plano = await usarEmPlano(clinicaId, proprietarioId, [alimentos[0].id]);

    await excluir(alimentos[0].id, clinicaId);

    await expect(prisma.alimento.findUnique({ where: { id: alimentos[0].id } })).resolves.toMatchObject({ ativo: false });
    await expect(novoAlimento(clinicaId)).rejects.toMatchObject({ statusCode: 402, codigo: CODIGOS_ERRO.QUOTA_EXCEEDED });

    // A vaga volta quando o último plano que usa o alimento é apagado.
    await prisma.planoAlimentar.delete({ where: { id: plano.id } });
    await expect(novoAlimento(clinicaId)).resolves.toMatchObject({ clinicaId });
  });

  it("não deve passar do limite religando a um modelo um alimento oculto e sem uso (vira item livre)", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const antigo = await novoAlimento(clinicaId, "Alimento antigo");
    const plano = await usarEmPlano(clinicaId, proprietarioId, [antigo.id]);
    await excluir(antigo.id, clinicaId);
    await prisma.planoAlimentar.delete({ where: { id: plano.id } });
    for (let i = 0; i < LIMITE; i++) await novoAlimento(clinicaId, `Alimento ${i}`);

    const modelo = await criarPlanoAlimentar(clinicaId, proprietarioId, {
      titulo: "Modelo integração",
      isTemplate: true,
      refeicoes: [
        {
          nome: "Almoço",
          horario: "12:00",
          ordem: 0,
          opcoes: [
            { ordem: 0, alimentos: [{ alimentoId: antigo.id, alimento: "Alimento antigo", quantidade: 100, unidade: "g" }] },
          ],
        },
      ],
    });

    const itens = await prisma.planoAlimento.findMany({
      where: { opcaoRefeicao: { planoRefeicao: { planoAlimentarId: modelo.id } } },
    });
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ alimentoId: null, alimento: "Alimento antigo" });
    await expect(usoDe(clinicaId)).resolves.toBe(LIMITE);
  });

  it("deve liberar a vaga ao excluir um alimento sem uso", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const alimento = await novoAlimento(clinicaId);

    await excluir(alimento.id, clinicaId);

    await expect(usoDe(clinicaId)).resolves.toBe(0);
  });

  it("não deve contar o alimento oculto sem uso", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const alimento = await novoAlimento(clinicaId);
    await prisma.alimento.update({ where: { id: alimento.id }, data: { ativo: false } });

    await expect(usoDe(clinicaId)).resolves.toBe(0);
  });

  it("deve contar uma vez só o alimento oculto usado em vários planos e modelos", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const alimento = await novoAlimento(clinicaId);
    await usarEmPlano(clinicaId, proprietarioId, [alimento.id, alimento.id]);
    await usarEmPlano(clinicaId, proprietarioId, [alimento.id], true);
    await excluir(alimento.id, clinicaId);

    await expect(usoDe(clinicaId)).resolves.toBe(1);
  });

  it("não deve contar alimento da TACO nem de outra clínica, mesmo em uso nos planos desta", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const outra = await criarClinicaGratuita();
    const deOutra = await novoAlimento(outra.clinicaId);
    const taco = await prisma.alimento.create({ data: { nome: "TACO integração", clinicaId: null } });
    await usarEmPlano(clinicaId, proprietarioId, [taco.id, deOutra.id]);

    await expect(usoDe(clinicaId)).resolves.toBe(0);
    await expect(usoDe(outra.clinicaId)).resolves.toBe(1);
  });
});
