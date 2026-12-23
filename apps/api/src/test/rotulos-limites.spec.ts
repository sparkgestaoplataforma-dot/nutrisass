import { describe, expect, it } from "vitest";
import { CHAVES_COTA, CHAVES_RECURSO, ROTULOS_COTA, ROTULOS_RECURSO } from "@nutricao/shared";

describe("rótulos dos limites (SAASN-237)", () => {
  it("toda chave de cota e de recurso tem rótulo", () => {
    for (const chave of Object.values(CHAVES_COTA)) expect(ROTULOS_COTA[chave]?.trim()).toBeTruthy();
    for (const chave of Object.values(CHAVES_RECURSO)) expect(ROTULOS_RECURSO[chave]?.trim()).toBeTruthy();
  });
});
