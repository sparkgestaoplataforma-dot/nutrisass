import { describe, expect, it } from "vitest";
import { emailPeriodoAdaptacao } from "./adaptacao.emails";

/** E-mail do período de adaptação (SAASN-256). */

const base = {
  para: "dona@clinica.test",
  nome: "Dona",
  clinicaNome: "Clínica <Vida>",
  excedentes: { max_profissionais_clinicos: 2, max_secretarias: 1 },
  // 23h30 do dia 27 em Brasília, já dia 28 em UTC.
  fimEm: new Date("2027-02-28T02:30:00.000Z"),
  dias: 30,
  link: "https://app.test/configuracoes",
  chaveIdempotencia: "adaptacao:p1:DIAS_30",
};

describe("emailPeriodoAdaptacao", () => {
  it("deve dizer quantos assentos excedem, a data final em Brasília e como escolher quem sai", () => {
    const { para, assunto, texto, html, chaveIdempotencia } = emailPeriodoAdaptacao(base);

    expect(para).toBe(base.para);
    expect(chaveIdempotencia).toBe(base.chaveIdempotencia);
    expect(assunto).toContain("27/02/2027");
    expect(texto).toContain("2 profissionais clínicos e 1 secretária");
    expect(texto).toContain("27/02/2027 (em 30 dias)");
    expect(texto).toContain("Configurações > Usuários");
    expect(texto).toContain(base.link);
    expect(html).toContain("Clínica &lt;Vida&gt;");
  });

  it.each([
    [1, "(amanhã)"],
    [0, "(hoje)"],
  ])("a %i dia(s) do fim deve escrever %s", (dias, trecho) => {
    expect(emailPeriodoAdaptacao({ ...base, dias }).texto).toContain(trecho);
  });

  it("deve citar só a categoria que excede, no singular quando é um", () => {
    const { texto } = emailPeriodoAdaptacao({ ...base, excedentes: { max_profissionais_clinicos: 1, max_secretarias: 0 } });

    expect(texto).toContain("1 profissional clínico acima");
    expect(texto).not.toMatch(/secretária/);
  });
});
