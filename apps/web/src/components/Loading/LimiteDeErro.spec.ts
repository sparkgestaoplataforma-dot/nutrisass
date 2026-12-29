import { renderToStaticMarkup } from 'react-dom/server';
import { LimiteDeErro } from './LimiteDeErro';

// O vitest do web roda em node, e o render estático não aciona error boundaries: o estado de
// erro é aplicado à mão. O caso real (chunk que não baixa) foi conferido no navegador.
describe('LimiteDeErro (SAASN-250)', () => {
  it('sem erro, mostra o conteúdo', () => {
    const limite = new LimiteDeErro({ mensagem: 'Falhou', children: 'conteúdo' });

    expect(limite.render()).toBe('conteúdo');
  });

  it('com erro, mostra o aviso e o botão de recarregar no lugar da tela em branco', () => {
    const limite = new LimiteDeErro({ mensagem: 'Falhou', children: 'conteúdo' });
    limite.state = LimiteDeErro.getDerivedStateFromError();

    const html = renderToStaticMarkup(limite.render());

    expect(html).toContain('Falhou');
    expect(html).toContain('Recarregar');
    expect(html).not.toContain('conteúdo');
  });
});
