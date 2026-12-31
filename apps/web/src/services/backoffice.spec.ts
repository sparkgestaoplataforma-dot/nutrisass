import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';

vi.mock('@/stores/backofficeAuthStore', () => ({
  useBackofficeAuthStore: { getState: () => ({ accessToken: 'token-operador' }) },
}));

import { backofficeApi } from './backofficeApi';
import {
  alterarCortesia,
  alterarSituacaoClinica,
  alterarSituacaoVinculo,
  buscarAssinatura,
  buscarCatalogo,
  concederCortesia,
  detalharClinica,
  encerrarCortesia,
  listarClinicas,
  listarCortesias,
  transferirPropriedade,
  trocarAssinatura,
} from './backoffice';

describe('clínicas em services/backoffice (SAASN-255)', () => {
  const enviadas: string[] = [];
  const adapterOriginal = backofficeApi.defaults.adapter;

  beforeEach(() => {
    enviadas.length = 0;
    backofficeApi.defaults.adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
      enviadas.push(`${config.method} ${backofficeApi.getUri(config)} ${config.data ?? ''}`.trim());
      return { data: { success: true, data: 'corpo' }, status: 200, statusText: '', headers: {}, config };
    };
  });

  afterEach(() => {
    backofficeApi.defaults.adapter = adapterOriginal;
  });

  it('consulta a lista só com os filtros preenchidos, o detalhe e o catálogo', async () => {
    await expect(listarClinicas({ ativa: false, status: undefined, page: 2 })).resolves.toBe('corpo');
    await detalharClinica('c1');
    await buscarCatalogo();
    expect(enviadas).toEqual([
      'get /api/backoffice/clinicas?ativa=false&page=2',
      'get /api/backoffice/clinicas/c1',
      'get /api/backoffice/catalogo',
    ]);
  });

  it('envia cada ação com o motivo', async () => {
    await alterarSituacaoClinica('c1', { ativa: false, motivo: 'fraude' });
    await alterarSituacaoVinculo('c1', 'u1', { status: 'INATIVO', motivo: 'pedido' });
    await transferirPropriedade('c1', { destinoUsuarioId: 'u2', motivo: 'venda' });
    expect(enviadas).toEqual([
      'patch /api/backoffice/clinicas/c1/situacao {"ativa":false,"motivo":"fraude"}',
      'patch /api/backoffice/clinicas/c1/usuarios/u1/situacao {"status":"INATIVO","motivo":"pedido"}',
      'post /api/backoffice/clinicas/c1/transferir-propriedade {"destinoUsuarioId":"u2","motivo":"venda"}',
    ]);
  });

  it('lê e troca a assinatura (SAASN-257)', async () => {
    await buscarAssinatura('c1');
    await trocarAssinatura('c1', { atualizadoEm: null, planoCodigo: 'PRO', adicionais: [], motivo: 'CONTRATACAO' });
    expect(enviadas).toEqual([
      'get /api/backoffice/clinicas/c1/assinatura',
      'put /api/backoffice/clinicas/c1/assinatura {"atualizadoEm":null,"planoCodigo":"PRO","adicionais":[],"motivo":"CONTRATACAO"}',
    ]);
  });

  it('lista, concede, altera e encerra cortesias (SAASN-257)', async () => {
    await listarCortesias('c1');
    await concederCortesia('c1', { cotas: { max_secretarias: null }, motivo: 'parceria' });
    await alterarCortesia('c1', 'x1', { validoAte: null });
    await encerrarCortesia('c1', 'x1', { motivo: 'acabou' });
    expect(enviadas).toEqual([
      'get /api/backoffice/clinicas/c1/cortesias',
      'post /api/backoffice/clinicas/c1/cortesias {"cotas":{"max_secretarias":null},"motivo":"parceria"}',
      'patch /api/backoffice/clinicas/c1/cortesias/x1 {"validoAte":null}',
      'post /api/backoffice/clinicas/c1/cortesias/x1/encerrar {"motivo":"acabou"}',
    ]);
  });
});
