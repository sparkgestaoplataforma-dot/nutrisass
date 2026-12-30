import {
  StatusAssinatura,
  cotasJsonSchema,
  efeitoAdicionalSchema,
  recursosJsonSchema,
  type AdicionalCatalogo,
  type CatalogoAssinaturas,
  type MinhaAssinatura,
  type PlanoCatalogo,
} from '@nutricao/shared';
import { prisma } from '@/shared/providers/prisma';
import { CODIGO_PLANO_GRATUITO } from '@/modules/assinaturas/domain/calcular-entitlements';

/**
 * Leituras do catálogo de planos e da assinatura da clínica para a aba "Meu Plano &
 * Assinatura" (SAASN-236, F2.5). Só leitura: escrita em assinatura, adicional ou cortesia
 * é da F3.4 (e invalida o cache dos limites).
 *
 * O catálogo não tem cache: muda pouco, mas a F3.4 vai editá-lo, e sem cache não há
 * invalidação a esquecer.
 */

/**
 * Schemas da F1.1 sem o `.strict()`: chave desconhecida, gravada por uma migration mais nova
 * que este código (janela de deploy, rollback só do app), é ignorada, como no motor (regra 05).
 * Valor inválido ou ausente numa chave conhecida continua tirando o plano da vitrine.
 */
const cotasDaVitrineSchema = cotasJsonSchema.strip();
const recursosDaVitrineSchema = recursosJsonSchema.strip();

/**
 * Vitrine de planos e adicionais (`GET /api/assinaturas/catalogo`), lida por todos os
 * perfis: só preço de tabela, nada da clínica.
 *
 * - Planos: só os ativos, na ordem de exibição.
 * - Adicionais: todos; o inativo sai com `disponivel: false` e sem preço ("em breve").
 * - JSON (`cotasJson`, `recursosJson`, `efeitoJson`) validado pelos schemas da F1.1. O item
 *   inválido sai da resposta e vai para o log, sem derrubar a vitrine.
 */
export async function obterCatalogo(): Promise<CatalogoAssinaturas> {
  const [planos, adicionais] = await Promise.all([
    prisma.plano.findMany({
      where: { ativo: true },
      orderBy: [{ ordemExibicao: 'asc' }, { codigo: 'asc' }],
      select: {
        codigo: true,
        nome: true,
        descricao: true,
        precoCentavos: true,
        ordemExibicao: true,
        destaqueAncora: true,
        cotasJson: true,
        recursosJson: true,
      },
    }),
    prisma.adicional.findMany({
      orderBy: [{ nome: 'asc' }, { codigo: 'asc' }],
      select: {
        codigo: true,
        nome: true,
        descricao: true,
        precoCentavos: true,
        multiplicavel: true,
        efeitoJson: true,
        ativo: true,
      },
    }),
  ]);

  const planosValidos = planos.flatMap((plano): PlanoCatalogo[] => {
    const cotas = cotasDaVitrineSchema.safeParse(plano.cotasJson);
    const recursos = recursosDaVitrineSchema.safeParse(plano.recursosJson);
    if (!cotas.success || !recursos.success) {
      console.error(`[Catálogo] Plano ${plano.codigo} com cotasJson ou recursosJson inválido; fora da vitrine.`);
      return [];
    }
    return [
      {
        codigo: plano.codigo,
        nome: plano.nome,
        descricao: plano.descricao,
        precoCentavos: plano.precoCentavos,
        ordemExibicao: plano.ordemExibicao,
        destaqueAncora: plano.destaqueAncora,
        cotas: cotas.data,
        recursos: recursos.data,
      },
    ];
  });

  const adicionaisValidos = adicionais.flatMap((adicional): AdicionalCatalogo[] => {
    const efeito = efeitoAdicionalSchema.safeParse(adicional.efeitoJson);
    if (!efeito.success) {
      console.error(`[Catálogo] Adicional ${adicional.codigo} com efeitoJson inválido; fora da vitrine.`);
      return [];
    }
    return [
      {
        codigo: adicional.codigo,
        nome: adicional.nome,
        descricao: adicional.descricao,
        multiplicavel: adicional.multiplicavel,
        efeito: efeito.data,
        disponivel: adicional.ativo,
        precoCentavos: adicional.ativo ? adicional.precoCentavos : null,
      },
    ];
  });

  return { planos: planosValidos, adicionais: adicionaisValidos };
}

/**
 * Assinatura da clínica da sessão (`GET /api/assinaturas/minha-assinatura`), só para o
 * PROPRIETARIO, também no modo AUTONOMO (`proprietarioGuard` na rota).
 *
 * - `clinicaId` vem sempre da sessão (controller), nunca da query ou do body.
 * - Preços sempre os contratados (*grandfathering*), nunca os do catálogo.
 * - O `select` fecha os campos lidos: os ids do gateway nunca saem do banco por aqui.
 * - Cortesias ficam de fora: o efeito delas já aparece nas cotas (`/meus-limites`) e o
 *   `motivo` é nota interna do operador.
 * - Clínica sem assinatura: o Gratuito do catálogo, mesmo fallback do motor de limites.
 */
export async function obterMinhaAssinatura(clinicaId: string): Promise<MinhaAssinatura> {
  const assinatura = await prisma.assinaturaClinica.findUnique({
    where: { clinicaId },
    select: {
      status: true,
      precoContratadoCentavos: true,
      diaVencimento: true,
      fimCicloAtual: true,
      toleranciaAte: true,
      plano: { select: { codigo: true, nome: true } },
      adicionais: {
        select: {
          quantidade: true,
          precoUnitarioContratadoCentavos: true,
          removerNoFimDoCiclo: true,
          adicional: { select: { codigo: true, nome: true } },
        },
        orderBy: { criadoEm: 'asc' },
      },
    },
  });

  if (!assinatura) {
    console.warn(`[Assinatura] Clínica ${clinicaId} sem assinatura; respondendo como Gratuito.`);
    const gratuito = await prisma.plano.findUnique({
      where: { codigo: CODIGO_PLANO_GRATUITO },
      select: { codigo: true, nome: true },
    });
    return {
      status: StatusAssinatura.GRATUITO,
      plano: {
        codigo: gratuito?.codigo ?? CODIGO_PLANO_GRATUITO,
        nome: gratuito?.nome ?? CODIGO_PLANO_GRATUITO,
        precoContratadoCentavos: 0,
      },
      adicionais: [],
      totalMensalCentavos: 0,
      diaVencimento: null,
      proximoVencimento: null,
      toleranciaAte: null,
    };
  }

  const adicionais = assinatura.adicionais.map((a) => ({
    codigo: a.adicional.codigo,
    nome: a.adicional.nome,
    quantidade: a.quantidade,
    precoUnitarioContratadoCentavos: a.precoUnitarioContratadoCentavos,
    removerNoFimDoCiclo: a.removerNoFimDoCiclo,
  }));

  return {
    status: assinatura.status,
    plano: {
      codigo: assinatura.plano.codigo,
      nome: assinatura.plano.nome,
      precoContratadoCentavos: assinatura.precoContratadoCentavos,
    },
    adicionais,
    totalMensalCentavos: adicionais.reduce(
      (total, a) => total + a.quantidade * a.precoUnitarioContratadoCentavos,
      assinatura.precoContratadoCentavos,
    ),
    diaVencimento: assinatura.diaVencimento,
    proximoVencimento: assinatura.fimCicloAtual?.toISOString() ?? null,
    // Mesmo critério do motor de limites: o prazo só vale com a assinatura em tolerância.
    toleranciaAte:
      assinatura.status === StatusAssinatura.EM_TOLERANCIA ? (assinatura.toleranciaAte?.toISOString() ?? null) : null,
  };
}
