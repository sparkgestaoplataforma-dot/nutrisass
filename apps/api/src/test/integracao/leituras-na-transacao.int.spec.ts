import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";
import { criarUsuario } from "@/modules/usuarios/infra/usuarios.service";
import { criarAlimento } from "@/modules/alimentos/infra/alimentos.service";
import { criarQuestionarioPadraoParaClinica } from "@/modules/questionarios/seed/default-questionario";
import { criarPlanoAlimentar } from "@/modules/planos-alimentares/infra/planos-alimentares.service";
import { criarClinicaGratuita, emailUnico, gerarCpf } from "./fixtures";

/**
 * Uma query por vez na conexão da trava da clínica (SAASN-231).
 *
 * Dentro do `comTravaDaClinica` tudo roda no `tx`, uma única conexão. O pg 8 aceita uma
 * `client.query()` com outra em andamento e só avisa a partir da 3ª na fila
 * (`_queryQueue.length > 0`); o pg 9 recusa já a 2ª. Por isso o aviso não serve de detector:
 * aqui cada `client.query()` feita com o client ocupado é registrada e, com `simularPg9`,
 * recusada como o pg 9 fará.
 *
 * Cuidado: sem o preview `relationJoins`, o Prisma busca relações irmãs (dois `select`/`include`
 * de relação no mesmo nível) com um `Promise.all` interno. Consulta pelo `tx` com duas relações
 * no mesmo nível gera concorrência mesmo com `await` em cada leitura.
 */
type ClientPg = { _activeQuery?: unknown; _queryQueue?: unknown[] };
const queryOriginal = pg.Client.prototype.query;
let concorrentes: string[] = [];
let simularPg9 = false;

beforeAll(() => {
  pg.Client.prototype.query = function (this: ClientPg, config: unknown, ...resto: unknown[]) {
    if (this._activeQuery || (this._queryQueue?.length ?? 0) > 0) {
      const texto = typeof config === "string" ? config : ((config as { text?: string })?.text ?? "?");
      concorrentes.push(texto);
      if (simularPg9) throw new Error("pg@9 simulado: client.query() com o client já executando uma query");
    }
    return (queryOriginal as (...args: unknown[]) => unknown).call(this, config, ...resto);
  } as typeof queryOriginal;
});

afterEach(() => {
  concorrentes = [];
  simularPg9 = false;
});

afterAll(async () => {
  pg.Client.prototype.query = queryOriginal;
  await prisma.$disconnect();
});

describe("uma query por vez na transação da trava (SAASN-231)", () => {
  it("lerEntitlementsNaTransacao não faz duas queries ao mesmo tempo no tx", async () => {
    const { clinicaId } = await criarClinicaGratuita();
    concorrentes = [];

    await comTravaDaClinica(clinicaId, (tx) => lerEntitlementsNaTransacao(tx, clinicaId));

    expect(concorrentes).toEqual([]);
  });

  it("criar secretária (assertQuota) funciona com o pg 9 simulado", async () => {
    const { clinicaId, proprietarioId } = await criarClinicaGratuita();
    simularPg9 = true;

    await expect(
      criarUsuario(
        clinicaId,
        { nome: "Secretária", email: emailUnico("sec"), cpf: gerarCpf(), senha: "senha-forte-123", perfil: "SECRETARIA" },
        { usuarioId: proprietarioId },
      ),
    ).resolves.toMatchObject({ perfil: "SECRETARIA" });
  });

  it("modelo de plano, alimento e questionário padrão (todos com assertQuota) não fazem query simultânea", async () => {
    const [comModelo, comAlimento, comQuestionario] = await Promise.all([
      criarClinicaGratuita(),
      criarClinicaGratuita(),
      criarClinicaGratuita(),
    ]);
    concorrentes = [];
    simularPg9 = true;
    const item = (nome: string) => ({ alimento: nome, quantidade: 1, unidade: "g" });

    await criarPlanoAlimentar(comModelo.clinicaId, comModelo.proprietarioId, {
      isTemplate: true,
      titulo: "Modelo integração",
      refeicoes: [
        {
          nome: "Café",
          horario: "07:00",
          ordem: 0,
          opcoes: [
            { ordem: 0, alimentos: [item("a"), item("b")] },
            { ordem: 1, alimentos: [item("c")] },
          ],
        },
        { nome: "Almoço", horario: "12:00", ordem: 1, opcoes: [{ ordem: 0, alimentos: [item("d")] }] },
      ],
    });
    await criarAlimento(comAlimento.clinicaId, {
      nome: "Alimento integração",
      medidasCaseiras: [
        { nome: "colher", quantidadeEmGramas: 10 },
        { nome: "xícara", quantidadeEmGramas: 100 },
      ],
    });
    await criarQuestionarioPadraoParaClinica(comQuestionario.clinicaId);

    expect(concorrentes).toEqual([]);
  });
});
