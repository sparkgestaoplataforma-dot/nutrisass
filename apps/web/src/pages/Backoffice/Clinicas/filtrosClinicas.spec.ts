import { escreverFiltros, lerFiltros, type FiltrosClinicas } from './filtrosClinicas';

const ler = (query: string) => lerFiltros(new URLSearchParams(query));

describe('filtros da lista de clínicas ↔ URL (SAASN-255)', () => {
  it('sem parâmetros: nenhum filtro, na primeira página', () => {
    expect(ler('')).toEqual({ page: 1 });
    expect(escreverFiltros({ page: 1 }).toString()).toBe('');
  });

  it('ida e volta preserva todos os filtros', () => {
    const filtros: FiltrosClinicas = {
      busca: 'Clínica & Saúde',
      planoCodigo: 'PRO',
      status: 'EM_TOLERANCIA',
      ativa: false,
      page: 3,
    };
    expect(lerFiltros(escreverFiltros(filtros))).toEqual(filtros);
    expect(ler('ativa=true').ativa).toBe(true);
  });

  it('descarta só o valor que a API recusaria, sem perder os outros', () => {
    expect(ler('status=XPTO&ativa=talvez&page=0&planoCodigo=PRO')).toEqual({ planoCodigo: 'PRO', page: 1 });
    expect(ler('page=abc')).toEqual({ page: 1 });
    expect(ler('page=2.5')).toEqual({ page: 1 });
    expect(ler(`busca=${'a'.repeat(101)}`)).toEqual({ page: 1 });
    expect(ler('busca=%00')).toEqual({ page: 1 });
    expect(ler('planoCodigo=&busca=%20%20')).toEqual({ page: 1 });
  });

  it('ignora parâmetro desconhecido, que a API recusa', () => {
    expect(ler('utm_source=x&limit=9999')).toEqual({ page: 1 });
  });
});
