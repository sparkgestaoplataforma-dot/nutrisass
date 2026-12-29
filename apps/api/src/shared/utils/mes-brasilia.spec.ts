import { describe, expect, it } from "vitest";
import { inicioDoMes, mesEmBrasilia, ultimosMeses } from "./mes-brasilia";

describe("meses em Brasília (SAASN-249)", () => {
  it("deve virar o mês à meia-noite de Brasília, e não de UTC", () => {
    expect(mesEmBrasilia(new Date("2027-01-01T02:59:59.999Z"))).toBe("2026-12");
    expect(mesEmBrasilia(new Date("2027-01-01T03:00:00.000Z"))).toBe("2027-01");
    expect(inicioDoMes("2027-01").toISOString()).toBe("2027-01-01T03:00:00.000Z");
  });

  it("deve listar os meses em ordem, atravessando o ano", () => {
    expect(ultimosMeses(new Date("2027-02-10T12:00:00Z"), 4)).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
    // 31 de março: voltar um mês não pode pular fevereiro.
    expect(ultimosMeses(new Date("2027-03-31T12:00:00Z"), 2)).toEqual(["2027-02", "2027-03"]);
  });
});
