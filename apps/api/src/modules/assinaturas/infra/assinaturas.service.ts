import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  StatusAssinatura,
  type MeusLimites,
  type Perfil,
  type TipoClinica,
} from '@nutricao/shared';
import { prisma, type Prisma } from '@/shared/providers/prisma';
import { CODIGO_PLANO_GRATUITO } from '@/modules/assinaturas/domain/calcular-entitlements';
import { obterEntitlements } from '@/modules/assinaturas/infra/entitlements.service';
import { contarUso } from '@/modules/assinaturas/infra/contadores-uso';

/** Código do plano que toda clínica recebe ao nascer (catálogo inserido pela migration da SAASN-205). */
export const CODIGO_PLANO_PADRAO = CODIGO_PLANO_GRATUITO;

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

/** Quem pede os limites: perfil do vínculo ATIVO e modo da clínica, ambos da sessão. */
export interface AtorDosLimites {
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

/**
 * Status de cobrança (fatura vencida, cancelamento agendado) é dado financeiro: só o
 * PROPRIETARIO vê (regra 02 §3, regra 05 §3). Mesmo critério do `roleGuard('PROPRIETARIO')`
 * das rotas financeiras: no modo AUTONOMO o único vínculo ativo é o do proprietário.
 */
function veStatusDeCobranca(ator: AtorDosLimites): boolean {
  return ator.perfil === 'PROPRIETARIO' || ator.tipoClinica === 'AUTONOMO';
}

/**
 * Limites efetivos e uso atual da clínica da sessão (SAASN-209), para a interface
 * antecipar o `402` (`GET /api/assinaturas/meus-limites`).
 *
 * - `clinicaId` e `ator` vêm sempre da sessão (controller), nunca da query ou do body.
 * - Os limites vêm do cache (`obterEntitlements`): a tela só lê. A trava de verdade
 *   continua sendo o `assertQuota`/`featureGuard` (regra 05).
 * - O uso sai do mesmo contador da trava (`contarUso`), sem regra de contagem própria.
 * - Todos os perfis leem: a resposta tem só código e nome do plano, nunca preço ou
 *   gateway. Cotas e recursos saem das chaves conhecidas.
 * - Quem não é PROPRIETARIO não vê a cobrança: `EM_TOLERANCIA` e `CANCELAMENTO_AGENDADO`
 *   saem como `ATIVA` (os limites ainda são os do plano pago) e `toleranciaAte` como `null`.
 */
export async function obterMeusLimites(clinicaId: string, ator: AtorDosLimites): Promise<MeusLimites> {
  const limites = await obterEntitlements(clinicaId);
  const chavesCota = Object.values(CHAVES_COTA);

  const [plano, usos] = await Promise.all([
    prisma.plano.findUnique({ where: { codigo: limites.planoCodigo }, select: { codigo: true, nome: true } }),
    Promise.all(chavesCota.map((chave) => contarUso(prisma, clinicaId, chave))),
  ]);

  const quotas = Object.fromEntries(
    chavesCota.map((chave, i) => [chave, { limite: limites.cotas[chave], uso: usos[i] }]),
  ) as MeusLimites['quotas'];
  const features = Object.fromEntries(
    Object.values(CHAVES_RECURSO).map((chave) => [chave, limites.recursos[chave] === true]),
  ) as MeusLimites['features'];

  const verCobranca = veStatusDeCobranca(ator);

  return {
    status: verCobranca || limites.status === StatusAssinatura.GRATUITO ? limites.status : StatusAssinatura.ATIVA,
    plano: { codigo: limites.planoCodigo, nome: plano?.nome ?? limites.planoCodigo },
    toleranciaAte: verCobranca ? limites.toleranciaAte : null,
    quotas,
    features,
  };
}
