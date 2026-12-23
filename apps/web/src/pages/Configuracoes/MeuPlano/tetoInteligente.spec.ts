import type { PlanoCatalogo } from '@nutricao/shared';
import { sugerirPlanoPeloTeto } from './tetoInteligente';

const plano = (codigo: string, ordemExibicao: number, precoCentavos: number) =>
  ({ codigo, nome: codigo, ordemExibicao, precoCentavos }) as PlanoCatalogo;

const GRATUITO = plano('GRATUITO', 1, 0);
const PLUS = plano('PLUS', 2, 4000);
const PRO = plano('PRO', 3, 11000);
// Fora de ordem de propósito: a função ordena por `ordemExibicao`.
const planos = [PRO, GRATUITO, PLUS];

describe('sugerirPlanoPeloTeto (SAASN-237)', () => {
  it('deve sugerir o plano seguinte quando plano + adicionais chegam ao preço dele', () => {
    const sugerido = sugerirPlanoPeloTeto({
      planoAtual: GRATUITO, planos, adicionaisSelecionados: [{ precoCentavos: 4000, quantidade: 1 }],
    });
    expect(sugerido?.codigo).toBe('PLUS');
  });

  it('não deve sugerir abaixo do preço do plano seguinte', () => {
    expect(sugerirPlanoPeloTeto({
      planoAtual: GRATUITO, planos, adicionaisSelecionados: [{ precoCentavos: 3999, quantidade: 1 }],
    })).toBe(null);
  });

  it('não deve sugerir nada no plano de maior ordem', () => {
    expect(sugerirPlanoPeloTeto({
      planoAtual: PRO, planos, adicionaisSelecionados: [{ precoCentavos: 99999, quantidade: 1 }],
    })).toBe(null);
  });

  it('deve considerar a quantidade dos adicionais multiplicáveis', () => {
    const com = (quantidade: number) => sugerirPlanoPeloTeto({
      planoAtual: PLUS, planos, adicionaisSelecionados: [{ precoCentavos: 2500, quantidade }],
    });
    expect(com(2)).toBe(null);
    expect(com(3)?.codigo).toBe('PRO');
  });

  it('não deve sugerir sem adicional selecionado', () => {
    expect(sugerirPlanoPeloTeto({
      planoAtual: { ordemExibicao: 1, precoCentavos: 9000 }, planos,
      adicionaisSelecionados: [{ precoCentavos: 4000, quantidade: 0 }],
    })).toBe(null);
  });
});
