/**
 * Indica violação de restrição de unicidade do Prisma (P2002). Usado para converter
 * condições de corrida em cadastros (ex.: CPF/e-mail únicos) em respostas 409.
 */
export function isViolacaoUnicidade(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "P2002";
}

/** Resposta HTTP para os erros conhecidos do Prisma tratados globalmente. */
const RESPOSTAS_PRISMA: Record<string, { status: number; message: string }> = {
  P2002: { status: 409, message: "Registro já cadastrado" },
  P2003: { status: 400, message: "Referência inválida a um registro relacionado" },
  P2025: { status: 404, message: "Registro não encontrado" },
  // Transação interativa que passou do prazo (ex.: fila longa na trava da clínica, SAASN-225).
  P2028: { status: 503, message: "A operação demorou mais que o esperado. Tente novamente em instantes." },
};

/**
 * Converte um `PrismaClientKnownRequestError` conhecido (P2002, P2003, P2025, P2028) na
 * resposta HTTP correspondente. Retorna `null` para qualquer outro erro. A mensagem
 * é genérica: `meta` (nomes de colunas/constraints) nunca é exposto ao cliente.
 */
export function respostaErroPrisma(err: unknown): { status: number; message: string } | null {
  if (!(err instanceof Error) || err.name !== "PrismaClientKnownRequestError") return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? (RESPOSTAS_PRISMA[code] ?? null) : null;
}
