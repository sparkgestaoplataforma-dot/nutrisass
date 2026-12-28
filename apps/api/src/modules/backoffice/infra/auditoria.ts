import type { Prisma } from "@/shared/providers/prisma";
import type { AcaoBackoffice } from "@/modules/backoffice/domain/acoes";

interface DadosAuditoria {
  operadorId: string;
  acao: AcaoBackoffice;
  /** Modelo do registro afetado, ex.: `Clinica`. */
  alvoTipo: Prisma.ModelName;
  alvoId?: string;
  /** Contexto da ação (ex.: valor antes e depois). Nunca dado clínico nominal (regra 05 §5). */
  detalhes?: Prisma.InputJsonObject;
  ip?: string;
}

/** Qualquer nome com "senha", "token" ou "hash" (`novaSenha`, `accessToken`, `hashAntigo`). */
const CHAVE_PROIBIDA = /senha|token|hash/i;

/** Cópia sem as chaves proibidas, em qualquer nível de objetos e listas. */
function semSegredos(detalhes: Prisma.InputJsonObject): Prisma.InputJsonObject {
  return JSON.parse(
    JSON.stringify(detalhes, (chave, valor) => (CHAVE_PROIBIDA.test(chave) ? undefined : valor)),
  );
}

/**
 * Grava a ação do operador em `BackofficeAuditLog` (regra 05 §5). Toda mutação de
 * `/api/backoffice/*` chama esta função com o MESMO `tx` que grava a mudança: se uma falhar, a
 * outra é desfeita. Só o login passa o `prisma` global, porque não grava mais nada.
 */
export async function registrarAuditoria(
  tx: Prisma.TransactionClient,
  { operadorId, acao, alvoTipo, alvoId, detalhes, ip }: DadosAuditoria,
): Promise<void> {
  await tx.backofficeAuditLog.create({
    data: { operadorId, acao, alvoTipo, alvoId, detalhesJson: detalhes && semSegredos(detalhes), ip },
  });
}
