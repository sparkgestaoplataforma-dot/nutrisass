import { PrismaClient } from "../../../../prisma/generated/client";
import { mockDeep, mockReset } from "vitest-mock-extended";
import { vi, beforeEach } from "vitest";

export const prismaMock = mockDeep<PrismaClient>();

vi.mock("@/shared/providers/prisma", () => ({
  __esModule: true,
  prisma: prismaMock,
}));

beforeEach(() => {
  mockReset(prismaMock);
  // Travas `SELECT ... FOR UPDATE` acham a linha por padrão, como no banco com o registro
  // existente: a trava da clínica recusa quando não volta linha (SAASN-225). Quem testa o
  // caso "não encontrada" sobrescreve.
  prismaMock.$queryRaw.mockResolvedValue([{ id: "registro-travado" }] as never);
});
