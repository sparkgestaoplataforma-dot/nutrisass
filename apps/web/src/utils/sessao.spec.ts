import { AxiosError, AxiosHeaders } from 'axios';
import { QueryClient } from '@tanstack/react-query';
import { CODIGOS_ERRO, type AuthUser } from '@nutricao/shared';
import {
  descartarDadosDaClinica,
  ehClinicaNaoSelecionada,
  ehContextoDeClinicaIndisponivel,
  selecionarClinicaComContexto,
} from './sessao';
import { CHAVE_MEUS_LIMITES } from '@/hooks/useEntitlements';

function erroHttp(status: number, data: unknown) {
  const headers = new AxiosHeaders();
  return new AxiosError('erro', 'ERR', { headers }, null, {
    status,
    statusText: '',
    headers: {},
    config: { headers },
    data,
  });
}

describe('sessão e clínica ativa', () => {
  describe('ehClinicaNaoSelecionada', () => {
    it('reconhece o 403 da API para sessão sem clínica selecionada', () => {
      const erro = erroHttp(403, { success: false, codigo: CODIGOS_ERRO.CLINICA_NAO_SELECIONADA });
      expect(ehClinicaNaoSelecionada(erro)).toBe(true);
    });

    it('não confunde com outros 403 (ex.: perfil sem permissão)', () => {
      expect(ehClinicaNaoSelecionada(erroHttp(403, { success: false, message: 'Sem permissão' }))).toBe(false);
    });

    it('ignora outros status e erros que não são HTTP', () => {
      expect(ehClinicaNaoSelecionada(erroHttp(401, { codigo: CODIGOS_ERRO.CLINICA_NAO_SELECIONADA }))).toBe(false);
      expect(ehClinicaNaoSelecionada(new Error('falha'))).toBe(false);
      expect(ehClinicaNaoSelecionada(undefined)).toBe(false);
    });
  });

  describe('ehContextoDeClinicaIndisponivel (volta à seleção sem logout)', () => {
    it('reconhece o vínculo inativado (403 VINCULO_INATIVO) e a sessão sem clínica', () => {
      expect(ehContextoDeClinicaIndisponivel(erroHttp(403, { codigo: CODIGOS_ERRO.VINCULO_INATIVO }))).toBe(true);
      expect(ehContextoDeClinicaIndisponivel(erroHttp(403, { codigo: CODIGOS_ERRO.CLINICA_NAO_SELECIONADA }))).toBe(true);
    });

    it('não trata 401 (sessão inválida) nem 403 de permissão como troca de contexto', () => {
      expect(ehContextoDeClinicaIndisponivel(erroHttp(401, { codigo: CODIGOS_ERRO.VINCULO_INATIVO }))).toBe(false);
      expect(ehContextoDeClinicaIndisponivel(erroHttp(403, { message: 'Sem permissão' }))).toBe(false);
    });
  });

  describe('selecionarClinicaComContexto (troca de clínica atômica)', () => {
    const tokensB = { accessToken: 'access-b', refreshToken: 'refresh-b' };
    const usuarioB: AuthUser = {
      userId: 'user-1',
      clinicaId: 'clinica-b',
      email: 'u@nutri.com',
      perfil: 'NUTRICIONISTA',
      tipoClinica: 'CLINICA',
    };

    /** Registra com qual access token o contexto foi consultado. */
    function contextoCom(resultado: AuthUser | Error) {
      const tokensUsados: string[] = [];
      const buscarContexto = async (accessToken: string) => {
        tokensUsados.push(accessToken);
        if (resultado instanceof Error) throw resultado;
        return resultado;
      };
      return { buscarContexto, tokensUsados };
    }

    it('entrega os tokens da nova clínica junto com o contexto carregado COM esses tokens', async () => {
      const { buscarContexto, tokensUsados } = contextoCom(usuarioB);

      const resultado = await selecionarClinicaComContexto('clinica-b', {
        selecionarClinica: async () => tokensB,
        buscarContexto,
      });

      expect(tokensUsados).toEqual(['access-b']);
      expect(resultado).toEqual({ ok: true, tokens: tokensB, contexto: usuarioB });
    });

    it('falha no getMe após a troca: devolve os novos tokens SEM contexto (sessão sem clínica)', async () => {
      const erro = new Error('falha de rede');

      const resultado = await selecionarClinicaComContexto('clinica-b', {
        selecionarClinica: async () => tokensB,
        buscarContexto: contextoCom(erro).buscarContexto,
      });

      expect(resultado).toEqual({ ok: false, tokens: tokensB, erro });
    });

    it('contexto de OUTRA clínica nunca é aceito (sem mistura de contexto entre clínicas)', async () => {
      const usuarioA: AuthUser = { ...usuarioB, clinicaId: 'clinica-a' };

      const resultado = await selecionarClinicaComContexto('clinica-b', {
        selecionarClinica: async () => tokensB,
        buscarContexto: contextoCom(usuarioA).buscarContexto,
      });

      expect(resultado.ok).toBe(false);
      if (!resultado.ok) expect(resultado.tokens).toEqual(tokensB);
    });

    it('seleção recusada pela API: nenhum token novo (a sessão anterior continua válida)', async () => {
      const erro = erroHttp(403, { message: 'Você não possui acesso a esta clínica' });
      const { buscarContexto, tokensUsados } = contextoCom(usuarioB);

      const resultado = await selecionarClinicaComContexto('clinica-x', {
        selecionarClinica: async () => {
          throw erro;
        },
        buscarContexto,
      });

      expect(resultado).toEqual({ ok: false, tokens: null, erro });
      expect(tokensUsados).toEqual([]);
    });
  });

  describe('descartarDadosDaClinica', () => {
    it('remove todo o cache de consultas da clínica anterior (nada é reaproveitado)', () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(['pacientes'], [{ id: 'p1', nome: 'Paciente da clínica A' }]);
      queryClient.setQueryData(['dashboard', 'clinica-a'], { total: 10 });

      descartarDadosDaClinica(queryClient);

      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
      expect(queryClient.getQueryData(['pacientes'])).toBeUndefined();
    });

    it('descarta os limites e o uso da clínica anterior (SAASN-209)', () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData([...CHAVE_MEUS_LIMITES], { plano: { codigo: 'PRO', nome: 'Pro' } });

      descartarDadosDaClinica(queryClient);

      expect(queryClient.getQueryData([...CHAVE_MEUS_LIMITES])).toBeUndefined();
    });

    it('também descarta mutações pendentes da clínica anterior', () => {
      const queryClient = new QueryClient();
      queryClient.getMutationCache().build(queryClient, { mutationKey: ['salvar'] });

      descartarDadosDaClinica(queryClient);

      expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    });
  });
});
