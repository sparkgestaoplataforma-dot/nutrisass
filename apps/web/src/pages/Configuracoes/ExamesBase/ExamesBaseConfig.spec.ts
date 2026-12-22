import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// No render estático o zustand lê o estado inicial do store (user = null) e ignora o
// setState; o perfil da sessão vem deste mock (mesmo padrão do ExamesPage.spec.ts).
const sessao = vi.hoisted(() => ({ perfil: undefined as string | undefined }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (seletor: (estado: unknown) => unknown) =>
    seletor({ user: sessao.perfil ? { perfil: sessao.perfil } : null }),
}));
vi.mock('@/services/exames', () => ({
  listarExamesBasePaginado: vi.fn(async () => ({ data: [], total: 0, totalPages: 1 })),
  criarExameBase: vi.fn(),
  editarExameBase: vi.fn(),
  excluirExameBase: vi.fn(),
}));

import { ExamesBaseConfig } from './ExamesBaseConfig';

const exameDaClinica = {
  id: 'ex-clinica', codigo: 'X1', nome: 'Exame da clínica', valorMinimo: null, valorMaximo: null, unidade: null, isBase: false,
};
const exameDoCatalogo = {
  id: 'ex-catalogo', codigo: '40301630', nome: 'Hemograma do catálogo', valorMinimo: null, valorMaximo: null, unidade: null, isBase: true,
};

function renderizar(perfil: string, exames: unknown[]) {
  sessao.perfil = perfil;
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['exames-base-config', '', 1], { data: exames, total: exames.length, totalPages: 1 });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client: qc }, createElement(ExamesBaseConfig)));
}

/** Linha da tabela (`<tr>…</tr>`) que contém o nome do exame. */
function linhaDe(html: string, nome: string): string {
  return html.split('<tr').find((linha) => linha.includes(nome)) ?? '';
}

// O vitest do web roda em node, sem testing-library: a tela é renderizada em HTML estático.
describe('Configurações > Exames Base: só oferece o que a API aceita (SAASN-229)', () => {
  it('exame do catálogo (isBase) não mostra Editar nem Excluir, nem para a gestão', () => {
    const html = renderizar('PROPRIETARIO', [exameDaClinica, exameDoCatalogo]);

    expect(linhaDe(html, 'Hemograma do catálogo')).not.toContain('title="Editar"');
    expect(linhaDe(html, 'Hemograma do catálogo')).not.toContain('title="Excluir"');
    expect(linhaDe(html, 'Exame da clínica')).toContain('title="Editar"');
    expect(linhaDe(html, 'Exame da clínica')).toContain('title="Excluir"');
  });

  it('SECRETARIA vê a lista sem "Novo Exame" nem "Editar"', () => {
    const html = renderizar('SECRETARIA', [exameDaClinica, exameDoCatalogo]);

    expect(html).toContain('Exame da clínica');
    expect(html).not.toContain('Novo Exame');
    expect(html).not.toContain('title="Editar"');
    expect(html).not.toContain('title="Excluir"');
  });

  it('NUTRICIONISTA cria e edita exame da clínica, mas não exclui', () => {
    const html = renderizar('NUTRICIONISTA', [exameDaClinica]);

    expect(html).toContain('Novo Exame');
    expect(linhaDe(html, 'Exame da clínica')).toContain('title="Editar"');
    expect(html).not.toContain('title="Excluir"');
  });
});
