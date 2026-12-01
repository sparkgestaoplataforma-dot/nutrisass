import { AxiosError, AxiosHeaders } from 'axios';
import { QueryClient } from '@tanstack/react-query';
import { CODIGOS_ERRO } from '@nutricao/shared';
import { descartarDadosDaClinica, ehClinicaNaoSelecionada } from './sessao';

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

  describe('descartarDadosDaClinica', () => {
    it('remove todo o cache de consultas da clínica anterior (nada é reaproveitado)', () => {
      const queryClient = new QueryClient();
      queryClient.setQueryData(['pacientes'], [{ id: 'p1', nome: 'Paciente da clínica A' }]);
      queryClient.setQueryData(['dashboard', 'clinica-a'], { total: 10 });

      descartarDadosDaClinica(queryClient);

      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
      expect(queryClient.getQueryData(['pacientes'])).toBeUndefined();
    });

    it('também descarta mutações pendentes da clínica anterior', () => {
      const queryClient = new QueryClient();
      queryClient.getMutationCache().build(queryClient, { mutationKey: ['salvar'] });

      descartarDadosDaClinica(queryClient);

      expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    });
  });
});
