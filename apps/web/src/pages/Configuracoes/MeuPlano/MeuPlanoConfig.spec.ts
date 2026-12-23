import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CatalogoAssinaturas, MeusLimites, MinhaAssinatura } from '@nutricao/shared';
import { CHAVE_MEUS_LIMITES } from '@/hooks/useEntitlements';

vi.mock('@/stores/authStore', () => ({
  useAuthStore: (seletor: (estado: unknown) => unknown) =>
    seletor({ user: { perfil: 'PROPRIETARIO', clinicaId: 'c1' } }),
}));
vi.mock('@/services/assinaturas', () => ({
  buscarMeusLimites: vi.fn(),
  buscarCatalogo: vi.fn(),
  buscarMinhaAssinatura: vi.fn(),
}));

import { MeuPlanoConfig } from './MeuPlanoConfig';
import { rotuloStatus } from './formatosPlano';

const COTAS = {
  max_profissionais_clinicos: 1,
  max_secretarias: 1,
  max_templates_plano: null,
  max_questionarios: null,
  max_alimentos_custom: null,
};
const plano = (codigo: string, nome: string, ordemExibicao: number, precoCentavos: number) => ({
  codigo, nome, descricao: `Descrição ${nome}`, precoCentavos, ordemExibicao,
  destaqueAncora: codigo === 'PRO', cotas: COTAS, recursos: { relatorios_completos: true },
});
const CATALOGO: CatalogoAssinaturas = {
  planos: [plano('GRATUITO', 'Gratuito', 1, 0), plano('PLUS', 'Plus', 2, 3990), plano('PRO', 'Pro', 3, 10990)],
  adicionais: [{
    codigo: 'PACOTE_SECRETARIAS', nome: 'Pacote de secretárias', descricao: '+5 secretárias', multiplicavel: true,
    efeito: { tipo: 'PACOTE_COTA', cota: 'max_secretarias', incremento: 5 }, disponivel: false, precoCentavos: null,
  }],
};
// Preço contratado (R$ 29,90) diferente do de tabela (R$ 39,90): a tela mostra o contratado.
const ASSINATURA: MinhaAssinatura = {
  status: 'ATIVA',
  plano: { codigo: 'PLUS', nome: 'Plus', precoContratadoCentavos: 2990 },
  adicionais: [{
    codigo: 'X', nome: 'Assento extra', quantidade: 2, precoUnitarioContratadoCentavos: 1000, removerNoFimDoCiclo: false,
  }],
  totalMensalCentavos: 4990,
  diaVencimento: 10,
  proximoVencimento: '2027-01-10T03:00:00.000Z',
  toleranciaAte: null,
};
const LIMITES: MeusLimites = {
  status: 'ATIVA',
  plano: { codigo: 'PLUS', nome: 'Plus' },
  toleranciaAte: null,
  quotas: {
    max_profissionais_clinicos: { limite: 1, uso: 1 },
    max_secretarias: { limite: 3, uso: 2 },
    max_templates_plano: { limite: null, uso: 7 },
    max_questionarios: { limite: null, uso: 4 },
    max_alimentos_custom: { limite: null, uso: 12 },
  },
  features: { relatorios_completos: true },
};

function renderizar(assinatura: Partial<MinhaAssinatura> = {}, catalogo: Partial<CatalogoAssinaturas> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['assinaturas', 'minha-assinatura', 'c1'], { ...ASSINATURA, ...assinatura });
  qc.setQueryData(['assinaturas', 'catalogo', 'c1'], { ...CATALOGO, ...catalogo });
  qc.setQueryData(CHAVE_MEUS_LIMITES, LIMITES);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, createElement(MeuPlanoConfig)))
    .replace(/\u00a0/g, ' ');
}

/** HTML do card de um plano da comparação. */
const cardDo = (html: string, codigo: string) =>
  html.split('<article').find((parte) => parte.includes(`data-plano="${codigo}"`))!.split('</article>')[0]!;

describe('aba "Meu Plano & Assinatura" (SAASN-237)', () => {
  beforeEach(() => vi.stubEnv('VITE_WHATSAPP_COMERCIAL', '5500000000000'));

  it('deve mostrar o plano atual com o preço contratado e o total mensal', () => {
    const [atual] = renderizar().split('</section>');
    expect(atual).toContain('Plano Plus');
    expect(atual).toContain('R$ 29,90');
    expect(atual).not.toContain('R$ 39,90');
    expect(atual).toContain('Assento extra × 2');
    expect(atual).toContain('R$ 49,90');
    expect(atual).toContain('10/01/2027');
  });

  it('deve mostrar "Ilimitado" para cota null e o uso de cada cota', () => {
    const html = renderizar();
    for (const texto of ['1 / 1', '2 / 3', '7 / Ilimitado', '4 / Ilimitado', '12 / Ilimitado']) {
      expect(html).toContain(`<span>${texto}</span>`);
    }
  });

  it('deve marcar o plano atual e oferecer "Contratar" só nos planos acima', () => {
    const html = renderizar();
    expect(cardDo(html, 'PLUS')).toContain('Plano atual');
    expect(cardDo(html, 'PLUS')).not.toContain('Contratar');
    expect(cardDo(html, 'GRATUITO')).not.toContain('Contratar');
    expect(cardDo(html, 'PRO')).toContain('Contratar');
    expect(cardDo(html, 'PRO')).toContain('https://wa.me/5500000000000');
    expect(cardDo(html, 'PRO')).toContain('Recomendado');
  });

  it('não deve oferecer "Contratar" sem o número comercial', () => {
    vi.stubEnv('VITE_WHATSAPP_COMERCIAL', '');
    expect(renderizar()).not.toContain('Contratar');
  });

  it('deve comparar pelo preço contratado quando o plano atual saiu da vitrine', () => {
    const html = renderizar({ plano: { codigo: 'ANTIGO', nome: 'Antigo', precoContratadoCentavos: 5000 } });
    expect(html).toContain('Plano Antigo');
    expect(cardDo(html, 'PLUS')).not.toContain('Contratar');
    expect(cardDo(html, 'PRO')).toContain('Contratar');
  });

  it('deve mostrar os add-ons indisponíveis como "Em breve", sem preço', () => {
    const addon = renderizar().split('data-adicional="PACOTE_SECRETARIAS"')[1]!.split('</li>')[0]!;
    expect(addon).toContain('Em breve');
    expect(addon).not.toContain('R$');
    expect(addon).not.toContain('<input');
  });

  it('deve sugerir o plano seguinte quando os adicionais contratados chegam ao preço dele', () => {
    const caro = [{ ...ASSINATURA.adicionais[0]!, quantidade: 8 }];
    expect(renderizar({ adicionais: caro })).toContain('já paga o mesmo que o plano Pro');
    expect(renderizar()).not.toContain('já paga o mesmo');
  });

  it('deve chamar o fim do ciclo de "Acesso até" no cancelamento agendado', () => {
    const html = renderizar({ status: 'CANCELAMENTO_AGENDADO' });
    expect(html).toContain('Acesso até');
    expect(html).not.toContain('Próximo vencimento');
  });

  it('deve traduzir o status da assinatura', () => {
    expect(rotuloStatus({ status: 'GRATUITO', toleranciaAte: null })).toBe('Ativa');
    expect(rotuloStatus({ status: 'CANCELAMENTO_AGENDADO', toleranciaAte: null })).toBe('Cancelamento agendado');
    // 01:00 UTC do dia 13 ainda é dia 12 em Brasília.
    expect(rotuloStatus({ status: 'EM_TOLERANCIA', toleranciaAte: '2027-01-13T01:00:00.000Z' })).toBe('Em tolerância até 12/01');
  });
});
