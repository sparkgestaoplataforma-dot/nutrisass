import { describe, expect, it } from "vitest";
import { avisoDevido, diasRestantes, perdeuAVespera, perdeuOInicio, type AvisosEnviados } from "./avisos-adaptacao";

/** Que aviso do período de adaptação sai em cada dia (SAASN-256). */

const NENHUM: AvisosEnviados = { avisoInicioEm: null, aviso30Em: null, aviso7Em: null, aviso1Em: null };
const ENVIADO = new Date("2027-01-01T09:00:00.000Z");

describe("diasRestantes", () => {
  it.each([
    ["mesmo dia, antes do horário do fim", "2027-02-27T09:00:00Z", 0],
    ["mesmo dia, depois do horário do fim", "2027-02-27T20:00:00Z", 0],
    ["véspera às 23h59 de Brasília, já dia 27 em UTC", "2027-02-27T02:59:00Z", 1],
    ["dia seguinte à meia-noite de Brasília", "2027-02-28T03:00:00Z", -1],
    ["60 dias antes", "2026-12-29T09:00:00Z", 60],
  ])("deve contar por dia do calendário de Brasília: %s", (_caso, agora, dias) => {
    expect(diasRestantes(new Date(agora), new Date("2027-02-27T15:00:00Z"))).toBe(dias);
  });
});

describe("avisoDevido", () => {
  it.each([
    [60, "INICIO"],
    [31, "INICIO"],
    [30, "DIAS_30"],
    [8, "DIAS_30"],
    [7, "DIAS_7"],
    [2, "DIAS_7"],
    [1, "DIAS_1"],
    [0, "DIAS_1"],
  ])("a %i dias do fim, sem nenhum enviado, deve ser só o mais urgente", (dias, aviso) => {
    expect(avisoDevido(dias, NENHUM)).toBe(aviso);
  });

  it("não deve repetir o aviso já enviado nem voltar a um anterior que ficou para trás", () => {
    expect(avisoDevido(45, { ...NENHUM, avisoInicioEm: ENVIADO })).toBeNull();
    expect(avisoDevido(5, { ...NENHUM, aviso7Em: ENVIADO })).toBeNull();
  });
});

describe("perdeuOInicio", () => {
  it.each([60, 31])("a %i dias do fim, ainda há tempo para o aviso de início", (dias) => {
    expect(perdeuOInicio(dias, NENHUM)).toBe(false);
  });

  it.each([30, 1, 0, -5])("a %i dias do fim sem o aviso de início, o prazo tem de recomeçar", (dias) => {
    expect(perdeuOInicio(dias, NENHUM)).toBe(true);
    expect(perdeuOInicio(dias, { ...NENHUM, avisoInicioEm: ENVIADO })).toBe(false);
  });
});

describe("perdeuAVespera", () => {
  it("com o prazo vencido sem o aviso de 1 dia, o prazo tem de ser prorrogado", () => {
    expect(perdeuAVespera(-1, { ...NENHUM, avisoInicioEm: ENVIADO, aviso7Em: ENVIADO })).toBe(true);
    expect(perdeuAVespera(-1, { ...NENHUM, avisoInicioEm: ENVIADO, aviso1Em: ENVIADO })).toBe(false);
  });

  it.each([7, 1, 0])("a %i dias do fim, ainda há tempo para o aviso de 1 dia", (dias) => {
    expect(perdeuAVespera(dias, { ...NENHUM, avisoInicioEm: ENVIADO })).toBe(false);
  });
});
