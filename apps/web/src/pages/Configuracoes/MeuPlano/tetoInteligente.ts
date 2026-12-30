import type { PlanoCatalogo } from '@nutricao/shared';

export interface AdicionalSelecionado {
  precoCentavos: number;
  quantidade: number;
}

interface EntradaTeto {
  /** `precoCentavos`: o que a clínica paga hoje pelo plano (preço contratado). */
  planoAtual: Pick<PlanoCatalogo, 'ordemExibicao' | 'precoCentavos'>;
  /** Contratados + os que o proprietário está simulando. */
  adicionaisSelecionados: AdicionalSelecionado[];
  planos: PlanoCatalogo[];
}

/**
 * Teto Inteligente (plano mestre, F2.6): quando o plano atual com os adicionais já custa o
 * mesmo que o plano seguinte, sugere o plano seguinte. Sem adicional não há o que comparar.
 */
export function sugerirPlanoPeloTeto({ planoAtual, adicionaisSelecionados, planos }: EntradaTeto): PlanoCatalogo | null {
  const adicionais = adicionaisSelecionados.filter((a) => a.quantidade > 0);
  if (adicionais.length === 0) return null;

  const [seguinte] = planos
    .filter((p) => p.ordemExibicao > planoAtual.ordemExibicao)
    .sort((a, b) => a.ordemExibicao - b.ordemExibicao);
  if (!seguinte) return null;

  const total = adicionais.reduce((soma, a) => soma + a.precoCentavos * a.quantidade, planoAtual.precoCentavos);
  return total >= seguinte.precoCentavos ? seguinte : null;
}
