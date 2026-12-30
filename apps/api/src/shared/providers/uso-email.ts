import type { TipoEmail } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { mesEmBrasilia } from "@/shared/utils/mes-brasilia";

/**
 * Conta um envio no mês atual (SAASN-249). Nunca lança: o contador não pode mudar o resultado do
 * envio. Grava só mês, tipo e quantidade, nunca destinatário, clínica ou conteúdo.
 */
export async function registrarUsoEmail(tipo: TipoEmail, enviado: boolean): Promise<void> {
  const enviados = enviado ? 1 : 0;
  const falhas = enviado ? 0 : 1;
  try {
    // Numa instrução só: a soma é do banco, e envios simultâneos não se perdem.
    await prisma.$executeRaw`
      INSERT INTO "uso_email_mensal" ("competencia", "tipo", "enviados", "falhas")
      VALUES (${mesEmBrasilia(new Date())}, ${tipo}, ${enviados}, ${falhas})
      ON CONFLICT ("competencia", "tipo") DO UPDATE SET
        "enviados" = "uso_email_mensal"."enviados" + EXCLUDED."enviados",
        "falhas" = "uso_email_mensal"."falhas" + EXCLUDED."falhas"`;
  } catch (err) {
    console.error(`[Email] Falha ao contar o envio (${err instanceof Error ? err.name : "erro desconhecido"})`);
  }
}
