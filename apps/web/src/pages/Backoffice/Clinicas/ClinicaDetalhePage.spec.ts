import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ClinicaDetalheBackoffice } from '@nutricao/shared';

vi.mock('@/services/backoffice', () => ({ detalharClinica: vi.fn() }));

import { ClinicaDetalhePage } from './ClinicaDetalhePage';
import { ModalAcaoClinica } from './ModalAcaoClinica';
import { chaveClinica } from './useClinicas';

const CLINICA: ClinicaDetalheBackoffice = {
  id: 'c1',
  nome: 'Clínica Viva',
  cnpj: null,
  tipo: 'CLINICA',
  ativa: true,
  criadoEm: '2026-12-01T01:00:00.000Z',
  plano: { codigo: 'PLUS', nome: 'Plus' },
  status: 'CANCELAMENTO_AGENDADO',
  proprietario: { usuarioId: 'dono', nome: 'Dona Ana', email: 'ana@viva.com' },
  telefone: null,
  email: null,
  endereco: null,
  equipe: [
    { usuarioId: 'dono', nome: 'Dona Ana', email: 'ana@viva.com', perfil: 'PROPRIETARIO', status: 'ATIVO', motivoInativacao: null, inativadoEm: null },
    { usuarioId: 'nutri', nome: 'Beto', email: 'beto@viva.com', perfil: 'NUTRICIONISTA', status: 'ATIVO', motivoInativacao: null, inativadoEm: null },
    { usuarioId: 'sec', nome: 'Caio', email: 'caio@viva.com', perfil: 'SECRETARIA', status: 'INATIVO', motivoInativacao: 'DOWNGRADE_PLANO', inativadoEm: '2026-12-10T12:00:00.000Z' },
  ],
  contadores: {
    pacientesAtivos: 42, pacientesInativos: 7, agendamentos: 130, planosAlimentares: 55,
    modelosPlanoAlimentar: 3, questionariosAtivos: 2,
  },
  limites: {
    status: 'CANCELAMENTO_AGENDADO',
    plano: { codigo: 'PLUS', nome: 'Plus' },
    toleranciaAte: null,
    quotas: {
      max_profissionais_clinicos: { uso: 2, limite: 3 },
      max_secretarias: { uso: 0, limite: 1 },
      max_templates_plano: { uso: 3, limite: null },
      max_questionarios: { uso: 2, limite: null },
      max_alimentos_custom: { uso: 0, limite: null },
    },
    features: { relatorios_completos: true },
  },
};

function render(clinica: Partial<ClinicaDetalheBackoffice> = {}, erroNaReleitura?: Error): string {
  const cliente = new QueryClient();
  cliente.setQueryData(chaveClinica('c1'), { ...CLINICA, ...clinica });
  if (erroNaReleitura) {
    cliente.getQueryCache().find({ queryKey: chaveClinica('c1') })!.setState({ status: 'error', error: erroNaReleitura });
  }
  const rota = createElement(Route, { path: '/clinicas/:clinicaId', element: createElement(ClinicaDetalhePage) });
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: cliente },
      createElement(MemoryRouter, { initialEntries: ['/clinicas/c1'] }, createElement(Routes, null, rota)),
    ),
  );
}

const linhaDe = (html: string, usuarioId: string) =>
  new RegExp(`<tr[^>]*data-usuario="${usuarioId}".*?</tr>`).exec(html)?.[0] ?? '';

describe('ClinicaDetalhePage (SAASN-255)', () => {
  it('mostra cadastro, contadores e uso das cotas', () => {
    const html = render();
    expect(html).toContain('Clínica Viva');
    expect(html).toContain('Cancelamento agendado');
    // 01h UTC ainda é o dia anterior em Brasília.
    expect(html).toContain('30/11/2026');
    expect(html).toContain('42');
    expect(html).toContain('2 / 3');
    expect(html).toContain('3 / Ilimitado');
  });

  it('não oferece inativar o proprietário e oferece a ação certa aos demais', () => {
    const html = render();
    expect(linhaDe(html, 'dono')).toContain('Dona Ana');
    expect(linhaDe(html, 'dono')).not.toContain('<button');
    expect(linhaDe(html, 'nutri')).toContain('Inativar</button>');
    expect(linhaDe(html, 'sec')).toContain('Reativar</button>');
    expect(linhaDe(html, 'sec')).toContain('Mudança de plano');
  });

  it('oferece suspender a clínica ativa e reativar a suspensa', () => {
    expect(render()).toContain('Suspender clínica</button>');
    const suspensa = render({ ativa: false });
    expect(suspensa).toContain('Reativar clínica</button>');
    expect(suspensa).not.toContain('Suspender clínica');
  });

  it('só oferece a transferência quando há quem possa receber', () => {
    expect(render()).toContain('Transferir propriedade</button>');
    expect(render({ equipe: CLINICA.equipe.slice(0, 1) })).not.toContain('Transferir propriedade');
  });

  it('avisa que os dados podem estar desatualizados quando a releitura falha, sem esconder a clínica', () => {
    const html = render({}, new Error('rede'));
    expect(html).toContain('Clínica Viva');
    expect(html).toContain('podem estar desatualizados');
    expect(html).toContain('Tentar novamente');
    expect(render()).not.toContain('desatualizados');
  });
});

describe('ModalAcaoClinica: reativar usuário (SAASN-255)', () => {
  const textoDoModal = (ativa: boolean) =>
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ModalAcaoClinica, {
          clinica: { ...CLINICA, ativa },
          acao: { tipo: 'REATIVAR_VINCULO', membro: CLINICA.equipe[2] },
          onFechar: () => {},
        }),
      ),
    );

  it('só promete o acesso na hora se a clínica estiver ativa', () => {
    expect(textoDoModal(true)).toContain('Caio volta a ter acesso a Clínica Viva');
    expect(textoDoModal(false)).not.toContain('Caio volta a ter acesso');
    expect(textoDoModal(false)).toContain('só terá acesso quando a clínica for reativada');
  });
});
