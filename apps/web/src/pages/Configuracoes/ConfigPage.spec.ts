import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const sessao = vi.hoisted(() => ({ perfil: '', tipoClinica: '', aba: 'convenios' }));
vi.mock('react', async (importOriginal: () => Promise<typeof import('react')>) => {
  const real = await importOriginal();
  return {
    ...real,
    default: real,
    useState: (inicial: unknown) => real.useState(inicial === 'convenios' ? sessao.aba : inicial),
  };
});
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (seletor: (estado: unknown) => unknown) => seletor({ user: { ...sessao, clinicaId: 'c1' } }),
}));
vi.mock('./Convenios/ConveniosConfig', () => ({ ConveniosConfig: () => null }));
vi.mock('./ModoOperacao/ModoOperacaoConfig', () => ({ ModoOperacaoConfig: () => null }));
vi.mock('./ExamesBase/ExamesBaseConfig', () => ({ ExamesBaseConfig: () => null }));
vi.mock('./Usuarios/UsuariosConfig', () => ({ UsuariosConfig: () => null }));
vi.mock('./Clinica/ClinicaConfig', () => ({ ClinicaConfig: () => null }));
vi.mock('./Perfil/PerfilConfig', () => ({ PerfilConfig: () => null }));
vi.mock('./MeuPlano/MeuPlanoConfig', () => ({ MeuPlanoConfig: () => 'CONTEUDO_DO_PLANO' }));

import { ConfigPage } from './ConfigPage';

function renderizar(perfil: string, tipoClinica: string, aba = 'convenios') {
  Object.assign(sessao, { perfil, tipoClinica, aba });
  return renderToStaticMarkup(createElement(ConfigPage));
}

const ABA = 'Meu Plano &amp; Assinatura';

describe('Configurações: aba "Meu Plano & Assinatura" (SAASN-237)', () => {
  it('deve mostrar a aba ao PROPRIETARIO nos modos CLINICA e AUTONOMO', () => {
    for (const modo of ['CLINICA', 'AUTONOMO']) {
      expect(renderizar('PROPRIETARIO', modo)).toContain(ABA);
      expect(renderizar('PROPRIETARIO', modo, 'plano')).toContain('CONTEUDO_DO_PLANO');
    }
  });

  it('não deve mostrar a aba a ADMIN, NUTRICIONISTA e SECRETARIA, também no modo AUTONOMO', () => {
    for (const modo of ['CLINICA', 'AUTONOMO']) {
      for (const perfil of ['ADMIN', 'NUTRICIONISTA', 'SECRETARIA']) {
        expect(renderizar(perfil, modo)).not.toContain(ABA);
        expect(renderizar(perfil, modo, 'plano')).not.toContain('CONTEUDO_DO_PLANO');
      }
    }
  });
});
