import { afterAll, describe, expect, it } from "vitest";
import { CHAVES_COTA, CODIGOS_ERRO, COTAS_GRATUITAS } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { criarAlimento, excluir, liberarVaga, listarVagasPresas } from "@/modules/alimentos/infra/alimentos.service";
import {
  anonimizarFichaPaciente,
  encerrarVinculoPaciente,
  vincularPacienteExistente,
} from "@/modules/pacientes/infra/pacientes.service";
import { contarUso } from "@/modules/assinaturas/infra/contadores-uso";
import { criarClinicaGratuita, gerarCpf, sinal, terminaEm } from "./fixtures";

/**
 * Vagas presas da cota de alimentos (SAASN-241) num Postgres real: o alimento excluído que só
 * está em planos de pacientes inativos vira item livre e devolve a vaga, sem reativar ninguém.
 */
const LIMITE = COTAS_GRATUITAS.max_alimentos_custom!;
const DIA = 24 * 60 * 60 * 1000;

afterAll(async () => {
  await prisma.$disconnect();
});

const usoDe = (clinicaId: string) => contarUso(prisma, clinicaId, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);

function novoAlimento(clinicaId: string, nome = "Pão da casa") {
  return criarAlimento(clinicaId, {
    nome,
    calorias: 250,
    proteinas: 8,
    carboidratos: 50,
    gorduras: 3,
    medidasCaseiras: [{ nome: "Fatia", quantidadeEmGramas: 30 }],
  });
}

async function novoPaciente(clinicaId: string, nome = "Maria Silva") {
  const cpf = gerarCpf();
  const { id } = await prisma.paciente.create({
    data: { cpf, vinculos: { create: { clinicaId, nome, status: "ATIVO" } } },
    select: { id: true },
  });
  return { id, cpf };
}

type Item = { alimentoId: string; medidaCaseiraId?: string; unidade?: string; quantidade?: number; calorias?: number | null };

function novoPlano(clinicaId: string, usuarioId: string, pacienteId: string | null, itens: Item[]) {
  return prisma.planoAlimentar.create({
    data: {
      clinicaId,
      usuarioId,
      pacienteId,
      isTemplate: pacienteId === null,
      titulo: "Plano integração",
      refeicoes: {
        create: {
          nome: "Almoço",
          horario: "12:00",
          ordem: 0,
          opcoes: {
            create: {
              ordem: 0,
              alimentos: { create: itens.map((i) => ({ alimento: "Pão da casa", quantidade: 100, unidade: "g", ...i })) },
            },
          },
        },
      },
    },
    select: { id: true, refeicoes: { select: { opcoes: { select: { id: true } } } } },
  });
}

const itensDo = (planoAlimentarId: string) =>
  prisma.planoAlimento.findMany({ where: { opcaoRefeicao: { planoRefeicao: { planoAlimentarId } } }, orderBy: { quantidade: "asc" } });

const inativadoHa = (clinicaId: string, pacienteId: string, dias: number) =>
  prisma.clinicaPaciente.update({
    where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
    data: { inativadoEm: new Date(Date.now() - dias * DIA) },
  });

/** Clínica com um alimento excluído, preso no plano de um paciente inativo há `dias`. */
async function cenarioPreso(dias: number) {
  const { clinicaId, proprietarioId } = await criarClinicaGratuita();
  const alimento = await novoAlimento(clinicaId);
  const paciente = await novoPaciente(clinicaId);
  const plano = await novoPlano(clinicaId, proprietarioId, paciente.id, [{ alimentoId: alimento.id }]);
  await excluir(alimento.id, clinicaId);
  await encerrarVinculoPaciente(paciente.id, clinicaId);
  await inativadoHa(clinicaId, paciente.id, dias);
  return { clinicaId, proprietarioId, alimento, paciente, plano };
}

describe("vagas presas em planos de pacientes inativos", () => {
  it("com a cota cheia, deve liberar a vaga e permitir criar um alimento sem reativar o paciente", async () => {
    const { clinicaId, alimento, paciente } = await cenarioPreso(30);
    for (let i = 1; i < LIMITE; i++) await novoAlimento(clinicaId, `Alimento ${i}`);
    await expect(novoAlimento(clinicaId)).rejects.toMatchObject({ statusCode: 402, codigo: CODIGOS_ERRO.QUOTA_EXCEEDED });
    await expect(listarVagasPresas(clinicaId)).resolves.toEqual([
      { alimentoId: alimento.id, nome: "Pão da casa", pacientes: ["Maria Silva"], podeLiberar: true, liberavelEm: null },
    ]);

    await liberarVaga(alimento.id, clinicaId);

    await expect(usoDe(clinicaId)).resolves.toBe(LIMITE - 1);
    await expect(listarVagasPresas(clinicaId)).resolves.toEqual([]);
    await expect(prisma.alimento.findUnique({ where: { id: alimento.id } })).resolves.toBeNull();
    await expect(novoAlimento(clinicaId)).resolves.toMatchObject({ clinicaId });
    await expect(
      prisma.clinicaPaciente.findUnique({ where: { clinicaId_pacienteId: { clinicaId, pacienteId: paciente.id } } }),
    ).resolves.toMatchObject({ status: "INATIVO" });
  });

  it("deve preservar o item no histórico, inclusive com medida caseira, e completar só os macros nulos", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    const alimento = await novoAlimento(clinicaId);
    const paciente = await novoPaciente(clinicaId);
    const plano = await novoPlano(clinicaId, proprietarioId, paciente.id, [
      { alimentoId: alimento.id, medidaCaseiraId: alimento.medidasCaseiras[0].id, unidade: "Fatia", quantidade: 2, calorias: null },
      { alimentoId: alimento.id, quantidade: 100, calorias: 999 },
    ]);
    await excluir(alimento.id, clinicaId);
    await anonimizarFichaPaciente(paciente.id, clinicaId, proprietarioId);

    // Ficha anonimizada: sem carência.
    await liberarVaga(alimento.id, clinicaId);

    const livre = { alimentoId: null, medidaCaseiraId: null, alimento: "Pão da casa" };
    const [comMedida, emGramas] = await itensDo(plano.id);
    // A medida caseira some com o alimento: o peso dela fica na unidade (60 g de pão, e não "2 Fatia").
    expect(comMedida).toMatchObject({ ...livre, unidade: "Fatia (30g)", quantidade: 2, calorias: 150, proteinas: 4.8, carboidratos: 30, gorduras: 1.8 });
    expect(emGramas).toMatchObject({ ...livre, unidade: "g", quantidade: 100, calorias: 999, proteinas: 8 });
  });

  it("deve recusar na carência e recomeçá-la ao vincular e inativar o paciente de novo", async () => {
    const { clinicaId, proprietarioId, alimento, paciente } = await cenarioPreso(29);
    await expect(liberarVaga(alimento.id, clinicaId)).rejects.toMatchObject({ statusCode: 409 });

    await inativadoHa(clinicaId, paciente.id, 60);
    await expect(listarVagasPresas(clinicaId)).resolves.toMatchObject([{ podeLiberar: true }]);

    await vincularPacienteExistente(clinicaId, proprietarioId, { cpf: paciente.cpf, nome: "Maria Silva" } as never);
    await expect(listarVagasPresas(clinicaId)).resolves.toEqual([]);
    await expect(liberarVaga(alimento.id, clinicaId)).rejects.toMatchObject({ statusCode: 409 });

    await encerrarVinculoPaciente(paciente.id, clinicaId);
    await expect(listarVagasPresas(clinicaId)).resolves.toMatchObject([{ podeLiberar: false }]);
    await expect(liberarVaga(alimento.id, clinicaId)).rejects.toMatchObject({ statusCode: 409 });
    await expect(usoDe(clinicaId)).resolves.toBe(1);
  });

  it("não deve listar nem liberar o alimento também usado em modelo, nem vazar para outra clínica", async () => {
    const { clinicaId, proprietarioId, alimento } = await cenarioPreso(60);
    const outra = await criarClinicaGratuita();
    await expect(listarVagasPresas(outra.clinicaId)).resolves.toEqual([]);
    await expect(liberarVaga(alimento.id, outra.clinicaId)).rejects.toMatchObject({ statusCode: 404 });

    await novoPlano(clinicaId, proprietarioId, null, [{ alimentoId: alimento.id }]);

    await expect(listarVagasPresas(clinicaId)).resolves.toEqual([]);
    await expect(liberarVaga(alimento.id, clinicaId)).rejects.toMatchObject({ statusCode: 409 });
  });

  it("não deve alterar nada quando uma referência nova surge no meio da liberação", async () => {
    const { clinicaId, alimento, plano } = await cenarioPreso(60);
    const inserido = sinal();
    const podeConfirmar = sinal();
    const outraTransacao = prisma.$transaction(
      async (tx) => {
        await tx.planoAlimento.create({
          data: { opcaoRefeicaoId: plano.refeicoes[0].opcoes[0].id, alimentoId: alimento.id, alimento: "Novo", quantidade: 200, unidade: "g" },
        });
        inserido.liberar();
        await podeConfirmar.promessa;
      },
      { timeout: 15_000 },
    );
    await inserido.promessa;

    // A leitura não vê o item ainda não confirmado; o DELETE espera a outra transação.
    const liberacao = liberarVaga(alimento.id, clinicaId).then(
      () => "liberou",
      (err: unknown) => err,
    );
    const terminouAntes = await terminaEm(liberacao, 500);
    podeConfirmar.liberar();
    await outraTransacao;

    expect(terminouAntes).toBe(false);
    await expect(liberacao).resolves.toMatchObject({ statusCode: 409 });
    const itens = await itensDo(plano.id);
    expect(itens.map((i) => i.alimentoId)).toEqual([alimento.id, alimento.id]);
    expect(itens[0]).toMatchObject({ calorias: null });
  });

  it("o banco deve recusar vínculo de paciente INATIVO sem data e ATIVO com data", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const { id: pacienteId } = await novoPaciente(clinicaId);
    const where = { clinicaId_pacienteId: { clinicaId, pacienteId } };

    await expect(prisma.clinicaPaciente.update({ where, data: { status: "INATIVO" } })).rejects.toThrow();
    await expect(prisma.clinicaPaciente.update({ where, data: { inativadoEm: new Date() } })).rejects.toThrow();
  });
});
