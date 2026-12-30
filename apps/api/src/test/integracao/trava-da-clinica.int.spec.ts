import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { criarClinicaGratuita, sinal, terminaEm } from "./fixtures";

/**
 * `comTravaDaClinica` (SAASN-219) num Postgres real (SAASN-226). Os testes unitários só
 * provam que a trava é a primeira instrução da transação; aqui se prova o efeito dela.
 *
 * Padrão de cada teste: a sessão A entra na trava e fica parada no callback até o teste
 * liberar (`sinal`). Enquanto A segura a linha da clínica, mede-se o que a outra sessão
 * consegue fazer. "Espera" = não termina em `ESPERA_MS`.
 */
const ESPERA_MS = 500;

afterAll(async () => {
  await prisma.$disconnect();
});

/** Abre a sessão A com a trava e devolve quando A já está dentro do callback. */
async function segurarTrava(clinicaId: string) {
  const dentro = sinal();
  const soltar = sinal();
  const sessaoA = comTravaDaClinica(clinicaId, async () => {
    dentro.liberar();
    await soltar.promessa;
  });
  await dentro.promessa;
  return { sessaoA, soltar: soltar.liberar };
}

describe("comTravaDaClinica em transações reais", () => {
  it("a segunda sessão na mesma clínica espera a primeira terminar", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const { sessaoA, soltar } = await segurarTrava(clinicaId);

    let bEntrou = false;
    const sessaoB = comTravaDaClinica(clinicaId, async () => {
      bEntrou = true;
    });

    expect(await terminaEm(sessaoB, ESPERA_MS)).toBe(false);
    expect(bEntrou).toBe(false);

    soltar();
    await sessaoA;
    await sessaoB;
    expect(bEntrou).toBe(true);
  });

  it("a trava de uma clínica não segura outra clínica", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const outra = await criarClinicaGratuita();
    const { sessaoA, soltar } = await segurarTrava(clinicaId);

    const sessaoOutra = comTravaDaClinica(outra.clinicaId, async () => "ok");
    expect(await terminaEm(sessaoOutra, ESPERA_MS * 4)).toBe(true);

    soltar();
    await sessaoA;
  });

  it("INSERT com FK para a clínica em outra sessão não espera a trava (FOR NO KEY UPDATE)", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    const { sessaoA, soltar } = await segurarTrava(clinicaId);

    // A checagem de FK do Postgres faz FOR KEY SHARE na linha da clínica, que não conflita
    // com FOR NO KEY UPDATE. Com FOR UPDATE este INSERT ficaria parado até A terminar.
    const insercao = prisma.convenio.create({ data: { clinicaId, nome: "Convênio durante a trava" } });
    const terminou = await terminaEm(insercao, ESPERA_MS * 4);

    soltar();
    await sessaoA;
    await insercao;
    expect(terminou).toBe(true);
  });

  it("clínica inexistente responde 404 e o callback não roda: sem linha não há trava (SAASN-225)", async () => {
    let rodou = false;

    await expect(
      comTravaDaClinica("00000000-0000-4000-8000-000000000000", async () => {
        rodou = true;
      }),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(rodou).toBe(false);
  });

  it("UPDATE na linha da clínica em outra sessão espera a trava", async () => {
    // Contraprova do teste acima: a trava existe e bloqueia quem altera a própria clínica.
    const { clinicaId } = await criarClinicaGratuita();
    const { sessaoA, soltar } = await segurarTrava(clinicaId);

    const alteracao = prisma.clinica.update({ where: { id: clinicaId }, data: { telefone: "11999999999" } });
    const terminouDuranteATrava = await terminaEm(alteracao, ESPERA_MS);

    soltar();
    await sessaoA;
    await alteracao;
    expect(terminouDuranteATrava).toBe(false);
  });
});

/**
 * Documentação do padrão proibido (regra 03 §4): estes testes não chamam código de
 * produção e não caem quando a trava muda. Mostram, num banco real, o que acontece quando
 * um service escreve pelo `prisma` global ou conta fora da trava, para quem for revisar
 * ou escrever um service com `comTravaDaClinica`/`assertQuota`.
 */
describe("documentação do padrão proibido: gravar pelo prisma global ou contar fora da trava", () => {
  it("a gravação fora do tx sobrevive ao erro do callback; a do tx é desfeita", async () => {
    const { clinicaId } = await criarClinicaGratuita();

    await expect(
      comTravaDaClinica(clinicaId, async (tx) => {
        await tx.convenio.create({ data: { clinicaId, nome: "gravado pelo tx" } });
        // ERRADO de propósito: o prisma global usa outra conexão e confirma na hora.
        await prisma.convenio.create({ data: { clinicaId, nome: "gravado pelo prisma global" } });
        throw new Error("falha depois de gravar");
      }),
    ).rejects.toThrow("falha depois de gravar");

    const nomes = (await prisma.convenio.findMany({ where: { clinicaId }, select: { nome: true } })).map(
      (c) => c.nome,
    );
    expect(nomes).toEqual(["gravado pelo prisma global"]);
  });

  it("contar fora da trava deixa duas criações simultâneas passarem do limite", async () => {
    // Por que o assertQuota exige o tx travado: aqui a contagem é feita pelo prisma global,
    // antes da trava. As duas sessões leem 0 antes de qualquer uma gravar, e o limite de 1
    // é furado. O mesmo cenário pelo service real está em cota-de-assentos.int.spec.ts.
    const { clinicaId } = await criarClinicaGratuita();
    const LIMITE = 1;
    const ambasContaram = { a: sinal(), b: sinal() };

    const criarSemTrava = async (nome: string, eu: "a" | "b", outra: "a" | "b") => {
      const uso = await prisma.convenio.count({ where: { clinicaId } });
      ambasContaram[eu].liberar();
      await ambasContaram[outra].promessa;
      if (uso + 1 > LIMITE) throw new Error("limite");
      return comTravaDaClinica(clinicaId, (tx) => tx.convenio.create({ data: { clinicaId, nome } }));
    };

    const resultados = await Promise.allSettled([criarSemTrava("A", "a", "b"), criarSemTrava("B", "b", "a")]);

    expect(resultados.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(await prisma.convenio.count({ where: { clinicaId } })).toBe(2);
  });
});
