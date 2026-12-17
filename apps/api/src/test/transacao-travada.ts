import type { DeepMockProxy } from "vitest-mock-extended";
import type { PrismaClient } from "../../prisma/generated/client";
import type { TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";

/**
 * Converte o mock do Prisma em `TransacaoTravada` (SAASN-219), para testar direto funções
 * que só aceitam o `tx` do `comTravaDaClinica` (ex.: `assertQuota`). Só para specs: em
 * código de produção o tipo vem exclusivamente do wrapper.
 */
export function comoTransacaoTravada(mock: DeepMockProxy<PrismaClient>): TransacaoTravada {
  return mock as unknown as TransacaoTravada;
}
