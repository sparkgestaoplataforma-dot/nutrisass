import { describe, expect, it } from "vitest";
import { mudancaDeAssentos, selecionarExcedentes, selecionarReativaveis, type VinculoAssento } from "./excedente-assentos";

const vinculo = (id: string, dia: number, perfil: VinculoAssento["perfil"] = "NUTRICIONISTA"): VinculoAssento => ({
  id,
  perfil,
  criadoEm: new Date(Date.UTC(2026, 0, dia)),
});
const ids = (vinculos: VinculoAssento[]) => vinculos.map((v) => v.id);

describe("selecionarExcedentes (SAASN-254)", () => {
  const equipe = [vinculo("b", 2), vinculo("dono", 9, "PROPRIETARIO"), vinculo("d", 4), vinculo("c", 3, "ADMIN")];

  it("deve escolher do mais recente para o mais antigo, sem o proprietário", () => {
    // O proprietário é o vínculo mais recente (propriedade transferida) e ainda assim fica.
    expect(ids(selecionarExcedentes(equipe, 2))).toEqual(["d", "c"]);
  });

  it("deve desempatar a mesma data pelo id, sem depender da ordem de entrada", () => {
    const empate = [vinculo("a", 1), vinculo("c", 1), vinculo("b", 1)];
    expect(ids(selecionarExcedentes(empate, 1))).toEqual(["c", "b"]);
    expect(ids(selecionarExcedentes([...empate].reverse(), 1))).toEqual(["c", "b"]);
  });

  it("deve devolver vazio no limite, abaixo dele e no ilimitado", () => {
    expect(selecionarExcedentes(equipe, 4)).toEqual([]);
    expect(selecionarExcedentes(equipe, 10)).toEqual([]);
    expect(selecionarExcedentes(equipe, null)).toEqual([]);
  });

  it("não deve apontar excedente quando só resta o proprietário, mesmo com limite 0", () => {
    expect(selecionarExcedentes([vinculo("dono", 1, "PROPRIETARIO")], 0)).toEqual([]);
    expect(ids(selecionarExcedentes(equipe, 0))).toEqual(["d", "c", "b"]);
  });
});

describe("selecionarReativaveis (SAASN-254)", () => {
  const saidos = [vinculo("c", 3), vinculo("a", 1), vinculo("b", 2)];

  it("deve escolher do mais antigo para o mais recente e parar na cota", () => {
    expect(ids(selecionarReativaveis(saidos, 2, 4))).toEqual(["a", "b"]);
  });

  it("deve devolver todos no ilimitado e nenhum sem vaga", () => {
    expect(ids(selecionarReativaveis(saidos, 2, null))).toEqual(["a", "b", "c"]);
    expect(selecionarReativaveis(saidos, 4, 4)).toEqual([]);
    expect(selecionarReativaveis(saidos, 5, 4)).toEqual([]);
  });
});

describe("mudancaDeAssentos (SAASN-254)", () => {
  const cotas = (max_profissionais_clinicos: number | null, max_secretarias: number | null, max_questionarios = 2) => ({
    max_profissionais_clinicos,
    max_secretarias,
    max_questionarios,
  });

  it.each([
    ["sem mudança", cotas(2, 1), cotas(2, 1), { aumentou: false, reduziu: false }],
    ["só outra cota", cotas(2, 1, 9), cotas(2, 1, 1), { aumentou: false, reduziu: false }],
    ["aumento", cotas(2, 1), cotas(5, 1), { aumentou: true, reduziu: false }],
    ["redução", cotas(2, 3), cotas(2, 1), { aumentou: false, reduziu: true }],
    ["uma sobe e a outra desce", cotas(2, 3), cotas(5, 1), { aumentou: true, reduziu: true }],
    ["passa a ilimitado", cotas(2, 1), cotas(null, 1), { aumentou: true, reduziu: false }],
    ["deixa de ser ilimitado", cotas(null, 1), cotas(50, 1), { aumentou: false, reduziu: true }],
    ["segue ilimitado", cotas(null, null), cotas(null, null), { aumentou: false, reduziu: false }],
  ])("%s", (_caso, antes, depois, esperado) => {
    expect(mudancaDeAssentos(antes, depois)).toEqual(esperado);
  });
});
