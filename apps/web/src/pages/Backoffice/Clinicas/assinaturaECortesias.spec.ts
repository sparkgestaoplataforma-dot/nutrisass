import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AssinaturaBackoffice, ClinicaDetalheBackoffice, CortesiaBackoffice } from '@nutricao/shared';

vi.mock('@/services/backoffice', () => ({}));

import { CATALOGO, PLUS, SEM_ASSINATURA } from './Assinatura/fixturesAssinatura';
import { descreverResultado } from './Assinatura/descricoesAssinatura';
import { AvisosDaTroca } from './Assinatura/ResumoDaTroca';
import { ModalTrocarAssinatura } from './Assinatura/ModalTrocarAssinatura';
import { SecaoAssinatura } from './Assinatura/SecaoAssinatura';
import { ModalEncerrarCortesia } from './Cortesias/ModaisCortesia';
import { SecaoCortesias } from './Cortesias/SecaoCortesias';
import { CHAVE_CATALOGO, chaveAssinatura, chaveCortesias } from './useClinicas';

const cota = (uso: number, limite: number | null) => ({ uso, limite });
const CLINICA = {
  id: 'c1',
  nome: 'Clínica Viva',
  limites: {
    quotas: {
      max_profissionais_clinicos: cota(3, 1), max_secretarias: cota(1, 1), max_templates_plano: cota(0, null),
      max_questionarios: cota(0, null), max_alimentos_custom: cota(0, null),
    },
  },
} as ClinicaDetalheBackoffice;

const cortesia = (id: string, resto: Partial<CortesiaBackoffice> = {}): CortesiaBackoffice => ({
  id, cotas: { max_secretarias: 4 }, recursos: null, motivo: 'parceria', validoAte: null, vigente: true,
  criadoEm: '2026-12-01T12:00:00.000Z', criadoPor: 'Ana', ...resto,
});

function render(elemento: ReactElement, cortesias: CortesiaBackoffice[] | null = [], assinatura: AssinaturaBackoffice = PLUS) {
  const cliente = new QueryClient();
  cliente.setQueryData(chaveAssinatura('c1'), assinatura);
  cliente.setQueryData(CHAVE_CATALOGO, CATALOGO);
  if (cortesias) cliente.setQueryData(chaveCortesias('c1'), cortesias);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: cliente }, elemento)).replace(/\u00a0/g, ' ');
}
const nada = () => {};

describe('SecaoAssinatura (SAASN-257)', () => {
  it('mostra o contratado, e não o preço de tabela', () => {
    const html = render(createElement(SecaoAssinatura, { clinica: CLINICA }));
    expect(html).toContain('R$ 29,90');
    expect(html).toContain('R$ 42,80');
    expect(html).toContain('10/01/2027');
    expect(html).toContain('1 × R$ 12,90');
    expect(html).toContain('Editar assinatura');
  });

  it('só deixa editar com as cortesias lidas: a previsão de assentos depende delas', () => {
    expect(render(createElement(SecaoAssinatura, { clinica: CLINICA }), null)).not.toContain('Editar assinatura');
  });
});

describe('ModalTrocarAssinatura (SAASN-257)', () => {
  const abrir = (assinatura: AssinaturaBackoffice) =>
    render(
      createElement(ModalTrocarAssinatura, {
        clinica: CLINICA, assinatura, catalogo: CATALOGO, cortesias: [], onSalvo: nada, onConflito: nada, onFechar: nada,
      }),
    );

  it('abre com o antes e depois e o excedente, dizendo que depende do motivo', () => {
    const html = abrir(PLUS);
    expect(html).toContain('Antes');
    expect(html).toContain('Assentos acima do limite novo: Profissionais clínicos: 2.');
    expect(html).toContain('pode perder o acesso na hora');
  });

  it('não oferece plano fora de venda, a não ser o atual', () => {
    expect(abrir(PLUS)).not.toContain('Antigo');
    expect(abrir({ ...PLUS, plano: { codigo: 'ANTIGO', nome: 'Antigo', precoContratadoCentavos: 2990 } })).toContain(
      'Antigo (fora de venda)',
    );
  });

  it('no Gratuito, não pede preço do plano nem vencimento', () => {
    const html = abrir(SEM_ASSINATURA);
    expect(html).not.toContain('Preço do plano (R$)');
    expect(html).not.toContain('Dia de vencimento (1 a 28)');
  });
});

describe('avisos da troca (SAASN-257)', () => {
  const excedentes = [{ chave: 'max_secretarias' as const, quantidade: 2 }];
  const avisos = (saida: 'NA_HORA' | 'COM_PRAZO') =>
    render(createElement(AvisosDaTroca, { retirados: [CATALOGO.adicionais[1]], previsao: { excedentes, saida } }));

  it('diz o que sai por redundância e quando o excedente perde o acesso', () => {
    expect(avisos('NA_HORA')).toContain('sai da assinatura: Relatórios.');
    expect(avisos('NA_HORA')).toContain('assim que você confirmar');
    expect(avisos('COM_PRAZO')).toContain('60 dias');
  });

  it('depois de salvar, conta o que a API fez', () => {
    const resultado = { assinatura: PLUS, adicionaisRemovidos: [{ codigo: 'RELATORIOS', nome: 'Relatórios' }] };
    expect(
      descreverResultado({ ...resultado, assentosExcedentes: { max_profissionais_clinicos: 0, max_secretarias: 2 } }),
    ).toEqual([
      'Assinatura salva.',
      'O plano já inclui, então saiu da assinatura: Relatórios.',
      'Acima do limite, em período de adaptação: Secretárias: 2.',
    ]);
    expect(
      descreverResultado({ ...resultado, adicionaisRemovidos: [], assentosExcedentes: { max_profissionais_clinicos: 0, max_secretarias: 0 } }),
    ).toEqual(['Assinatura salva.']);
  });
});

describe('SecaoCortesias (SAASN-257)', () => {
  const linhaDe = (html: string, id: string) => new RegExp(`<tr[^>]*data-cortesia="${id}".*?</tr>`).exec(html)?.[0] ?? '';

  it('lista vigentes e encerradas, com ações só nas vigentes', () => {
    const html = render(createElement(SecaoCortesias, { clinica: CLINICA }), [
      cortesia('velha', { vigente: false, validoAte: '2026-12-21T02:59:59.000Z' }),
      cortesia('atual'),
    ]);
    expect(linhaDe(html, 'atual')).toContain('Secretárias: até 4');
    expect(linhaDe(html, 'atual')).toContain('Sem prazo');
    expect(linhaDe(html, 'atual')).toContain('Mudar prazo');
    expect(linhaDe(html, 'velha')).toContain('Terminou em 20/12/2026');
    expect(linhaDe(html, 'velha')).not.toContain('<button');
  });

  it('ao encerrar, avisa qual cortesia anterior volta a valer', () => {
    const nova = cortesia('nova');
    const anterior = cortesia('anterior', { cotas: { max_secretarias: 10 } });
    const modal = (cortesias: CortesiaBackoffice[]) =>
      render(createElement(ModalEncerrarCortesia, { clinica: CLINICA, cortesias, cortesia: nova, onFechar: nada }));
    expect(modal([nova, anterior])).toContain('Volta a valer');
    expect(modal([nova, anterior])).toContain('Secretárias: até 10');
    expect(modal([nova])).not.toContain('Volta a valer');
  });
});
