import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// Abre a página direto na aba "Meus exames" (exames base da clínica), onde ficam Editar/Excluir.
vi.mock('react', async (importOriginal: () => Promise<typeof import('react')>) => {
  const real = await importOriginal();
  return {
    ...real,
    default: real,
    useState: (inicial: unknown) => real.useState(inicial === 'base' ? 'meus' : inicial),
  };
});
// No render estático o zustand lê o estado inicial do store (user = null) e ignora o
// setState; o perfil da sessão vem deste mock.
const sessao = vi.hoisted(() => ({ perfil: undefined as string | undefined }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (seletor: (estado: unknown) => unknown) =>
    seletor({ user: sessao.perfil ? { perfil: sessao.perfil } : null }),
}));
vi.mock('@/services/exames', () => ({
  listarExamesBase: vi.fn(async () => []),
  criarExameBase: vi.fn(),
  editarExameBase: vi.fn(),
  excluirExameBase: vi.fn(),
}));

import { ExamesPage } from './ExamesPage';

const EXAME_DA_CLINICA = {
  id: 'ex1', codigo: 'X1', nome: 'Exame da clínica', valorMinimo: null, valorMaximo: null, unidade: null, isBase: false,
};

function renderizarMeusExames(perfil: string, meusExames: unknown[] = [EXAME_DA_CLINICA]) {
  sessao.perfil = perfil;
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  qc.setQueryData(['exames-page', 'base'], []);
  qc.setQueryData(['exames-page', 'custom'], meusExames);
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client: qc }, createElement(ExamesPage)),
  );
}

// Teste trazido da revisão adversarial do PR #60. O vitest do web roda em node, sem
// testing-library: a página é renderizada em HTML estático já na aba "Meus exames".
describe('/exames, aba "Meus exames": botão Excluir só para a gestão (SAASN-216)', () => {
  it('não oferece "Excluir" exame base ao NUTRICIONISTA nem à SECRETARIA (a API recusa com 403)', () => {
    const html = renderizarMeusExames('NUTRICIONISTA');
    expect(html).toContain('Exame da clínica');
    expect(html).toContain('title="Editar"');
    expect(html).not.toContain('title="Excluir"');
    expect(renderizarMeusExames('SECRETARIA')).not.toContain('title="Excluir"');
  });

  it('oferece "Excluir" ao ADMIN e ao PROPRIETARIO', () => {
    expect(renderizarMeusExames('ADMIN')).toContain('title="Excluir"');
    expect(renderizarMeusExames('PROPRIETARIO')).toContain('title="Excluir"');
  });
});

describe('/exames, aba "Meus exames": SECRETARIA não cria nem edita (SAASN-229)', () => {
  it('não oferece "Novo Exame" nem "Editar" à SECRETARIA (POST/PUT /exames/base respondem 403)', () => {
    const html = renderizarMeusExames('SECRETARIA');
    expect(html).toContain('Exame da clínica');
    expect(html).not.toContain('Novo Exame');
    expect(html).not.toContain('title="Editar"');
  });

  it('não oferece "Criar Primeiro Exame" à SECRETARIA na lista vazia', () => {
    expect(renderizarMeusExames('SECRETARIA', [])).not.toContain('Criar Primeiro Exame');
    expect(renderizarMeusExames('NUTRICIONISTA', [])).toContain('Criar Primeiro Exame');
  });

  it('continua oferecendo "Novo Exame" e "Editar" ao NUTRICIONISTA', () => {
    const html = renderizarMeusExames('NUTRICIONISTA');
    expect(html).toContain('Novo Exame');
    expect(html).toContain('title="Editar"');
  });
});
