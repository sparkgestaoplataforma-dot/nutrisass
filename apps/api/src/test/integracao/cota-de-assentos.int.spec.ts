import { afterAll, describe, expect, it } from "vitest";
import { CODIGOS_ERRO, type CreateUsuarioInput } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { criarUsuario } from "@/modules/usuarios/infra/usuarios.service";
import { AppError } from "@/shared/middlewares/errorHandler";
import { criarClinicaGratuita, emailUnico, gerarCpf, sinal } from "./fixtures";

/**
 * Cota de assentos (SAASN-220) num Postgres real (SAASN-226): duas criações simultâneas no
 * limite, pelo service de verdade (`criarUsuario` → `comTravaDaClinica` → `assertQuota`).
 * O Gratuito permite 1 secretária; só uma das duas pode passar.
 */

afterAll(async () => {
  await prisma.$disconnect();
});

function novaSecretaria(): CreateUsuarioInput {
  return {
    nome: "Secretária integração",
    email: emailUnico("secretaria"),
    cpf: gerarCpf(),
    senha: "senha-forte-123",
    perfil: "SECRETARIA",
  };
}

/** Sessões do banco paradas esperando trava de linha (as duas criações na fila). */
async function sessoesEsperandoTrava(): Promise<number> {
  const [{ total }] = await prisma.$queryRaw<{ total: bigint }[]>`
    SELECT count(*) AS total FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock'`;
  return Number(total);
}

async function aguardarSessoesNaFila(quantidade: number): Promise<void> {
  const limite = Date.now() + 10_000;
  while ((await sessoesEsperandoTrava()) < quantidade) {
    if (Date.now() > limite) throw new Error(`Esperava ${quantidade} sessões na fila da trava.`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("cota de assentos com criações simultâneas", () => {
  it("duas secretárias ao mesmo tempo no limite: uma é criada, a outra recebe 402 QUOTA_EXCEEDED", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();

    // Para as duas chegarem juntas à trava (e não uma depois da outra por acaso), uma
    // terceira sessão segura a clínica até as duas estarem na fila.
    const soltar = sinal();
    const dentro = sinal();
    const bloqueio = comTravaDaClinica(clinicaId, async () => {
      dentro.liberar();
      await soltar.promessa;
    });
    await dentro.promessa;

    const ator = { usuarioId: proprietarioId };
    const criacoes = Promise.allSettled([
      criarUsuario(clinicaId, novaSecretaria(), ator),
      criarUsuario(clinicaId, novaSecretaria(), ator),
    ]);

    await aguardarSessoesNaFila(2);
    soltar.liberar();
    await bloqueio;
    const resultados = await criacoes;

    const criadas = resultados.filter((r) => r.status === "fulfilled");
    const recusadas = resultados.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(criadas).toHaveLength(1);
    expect(recusadas).toHaveLength(1);

    const erro = recusadas[0].reason;
    expect(erro).toBeInstanceOf(AppError);
    expect(erro).toMatchObject({ statusCode: 402, codigo: CODIGOS_ERRO.QUOTA_EXCEEDED });

    const secretariasAtivas = await prisma.clinicaUsuario.count({
      where: { clinicaId, perfil: "SECRETARIA", status: "ATIVO" },
    });
    expect(secretariasAtivas).toBe(1);
  });
});
