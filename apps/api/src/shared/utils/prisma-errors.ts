/**
 * Indica violação de restrição de unicidade do Prisma (P2002). Usado para converter
 * condições de corrida em cadastros (ex.: CPF/e-mail únicos) em respostas 409.
 */
export function isViolacaoUnicidade(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "P2002";
}
