import type { Prisma } from '@/shared/providers/prisma';

/** Código do plano que toda clínica recebe ao nascer (catálogo inserido pela migration da SAASN-205). */
export const CODIGO_PLANO_PADRAO = 'GRATUITO';

/**
 * Cria a assinatura GRATUITO da clínica recém-criada (SAASN-206). Roda dentro da
 * transação de quem cria a clínica: se falhar, a clínica e o vínculo do proprietário
 * também são desfeitos, e nenhuma clínica fica sem assinatura.
 *
 * O preço contratado é 0 (Gratuito); o operador não muda isso editando o catálogo.
 */
export async function criarAssinaturaPadrao(tx: Prisma.TransactionClient, clinicaId: string) {
  const plano = await tx.plano.findUnique({
    where: { codigo: CODIGO_PLANO_PADRAO },
    select: { id: true },
  });
  if (!plano) {
    // Erro de configuração do ambiente, não do usuário: o errorHandler responde 500
    // genérico ao cliente e registra esta mensagem no log.
    throw new Error(
      `Plano ${CODIGO_PLANO_PADRAO} não encontrado no catálogo: rode as migrations antes de criar clínicas.`,
    );
  }

  return tx.assinaturaClinica.create({
    data: {
      clinicaId,
      planoId: plano.id,
      status: 'GRATUITO',
      precoContratadoCentavos: 0,
    },
  });
}
