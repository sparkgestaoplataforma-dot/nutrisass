import type { MeusLimites } from '@nutricao/shared';
import {
  CHAVE_MEUS_LIMITES,
  limiteDe,
  opcoesMeusLimites,
  podeCriar,
  temFeature,
  usoDe,
} from './useEntitlements';

function limites(quotas: Partial<MeusLimites['quotas']> = {}, features: Partial<MeusLimites['features']> = {}): MeusLimites {
  return {
    status: 'GRATUITO',
    plano: { codigo: 'GRATUITO', nome: 'Gratuito' },
    toleranciaAte: null,
    quotas: {
      max_profissionais_clinicos: { limite: 1, uso: 1 },
      max_secretarias: { limite: 1, uso: 0 },
      max_templates_plano: { limite: 2, uso: 2 },
      max_questionarios: { limite: 2, uso: 1 },
      max_alimentos_custom: { limite: 10, uso: 3 },
      ...quotas,
    },
    features: { relatorios_completos: false, ...features },
  };
}

describe('useEntitlements — regras puras (SAASN-209)', () => {
  describe('podeCriar', () => {
    it('deve ser false quando uso >= limite', () => {
      expect(podeCriar(limites(), 'max_templates_plano')).toBe(false);
      // Depois de um downgrade o uso pode passar do limite.
      expect(podeCriar(limites({ max_templates_plano: { limite: 2, uso: 5 } }), 'max_templates_plano')).toBe(false);
      expect(podeCriar(limites({ max_secretarias: { limite: 0, uso: 0 } }), 'max_secretarias')).toBe(false);
    });

    it('deve ser true quando limite for null', () => {
      expect(podeCriar(limites({ max_templates_plano: { limite: null, uso: 500 } }), 'max_templates_plano')).toBe(true);
    });

    it('deve ser true quando o uso estiver abaixo do limite', () => {
      expect(podeCriar(limites(), 'max_questionarios')).toBe(true);
    });

    it('não bloqueia enquanto os limites não chegaram (a API continua sendo a trava)', () => {
      expect(podeCriar(undefined, 'max_templates_plano')).toBe(true);
    });
  });

  describe('temFeature', () => {
    it('reflete o recurso do plano', () => {
      expect(temFeature(limites(), 'relatorios_completos')).toBe(false);
      expect(temFeature(limites({}, { relatorios_completos: true }), 'relatorios_completos')).toBe(true);
    });

    it('não bloqueia enquanto os limites não chegaram (a API continua sendo a trava)', () => {
      expect(temFeature(undefined, 'relatorios_completos')).toBe(true);
    });
  });

  describe('limite e uso', () => {
    it('devolvem o limite (null = ilimitado) e o uso da cota', () => {
      const dados = limites({ max_templates_plano: { limite: null, uso: 4 } });
      expect(limiteDe(dados, 'max_templates_plano')).toBeNull();
      expect(usoDe(dados, 'max_templates_plano')).toBe(4);
      expect(limiteDe(dados, 'max_alimentos_custom')).toBe(10);
      expect(usoDe(dados, 'max_alimentos_custom')).toBe(3);
    });

    it('ficam undefined enquanto os limites não chegaram', () => {
      expect(limiteDe(undefined, 'max_templates_plano')).toBeUndefined();
      expect(usoDe(undefined, 'max_templates_plano')).toBeUndefined();
    });
  });

  describe('opcoesMeusLimites', () => {
    it('usa a chave ["assinaturas", "meus-limites"] com staleTime de 60s', () => {
      const opcoes = opcoesMeusLimites('clinica-1');
      expect(opcoes.queryKey).toEqual(['assinaturas', 'meus-limites']);
      expect(CHAVE_MEUS_LIMITES).toEqual(['assinaturas', 'meus-limites']);
      expect(opcoes.staleTime).toBe(60_000);
      expect(opcoes.enabled).toBe(true);
    });

    it('não consulta sem clínica selecionada', () => {
      expect(opcoesMeusLimites(undefined).enabled).toBe(false);
    });
  });
});

describe('opcoesMeusLimites: atualização ao abrir a tela (SAASN-237)', () => {
  it('busca de novo a cada abertura só para quem pede o uso sempre atual', () => {
    expect(opcoesMeusLimites('c1', true).refetchOnMount).toBe('always');
    expect(opcoesMeusLimites('c1').refetchOnMount).toBe(true);
  });
});
