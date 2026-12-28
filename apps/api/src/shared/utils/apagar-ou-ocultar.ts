/**
 * Exclusão de cadastro que preserva histórico: tenta apagar de verdade e, se o banco
 * recusar porque o registro está em uso (FK RESTRICT → Prisma P2003), apenas o oculta.
 *
 * Quem decide se há uso é o próprio banco, então não existe janela de corrida entre
 * "checar" e "apagar", e uma nova tabela que referencie o cadastro já fica coberta.
 * Não chame dentro de `$transaction`: no Postgres o erro de FK aborta a transação inteira.
 */
export async function apagarOuOcultar(
  apagar: () => Promise<unknown>,
  ocultar: () => Promise<unknown>,
): Promise<"apagado" | "ocultado"> {
  try {
    await apagar();
    return "apagado";
  } catch (err) {
    if (!emUso(err)) throw err;
    await ocultar();
    return "ocultado";
  }
}

/** O banco recusou apagar porque o registro está em uso (FK RESTRICT → Prisma P2003). */
export function emUso(err: unknown): boolean {
  return typeof err === "object" && err !== null && "code" in err && err.code === "P2003";
}
