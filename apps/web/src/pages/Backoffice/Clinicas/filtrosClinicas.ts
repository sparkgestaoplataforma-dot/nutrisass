import { listarClinicasBackofficeQuerySchema, type ListarClinicasBackofficeQuery } from '@nutricao/shared';

/** Filtros da lista. Na URL têm os mesmos nomes e valores da query da API. */
export type FiltrosClinicas = Omit<ListarClinicasBackofficeQuery, 'limit'>;

const CAMPOS = listarClinicasBackofficeQuerySchema.shape;

/** A URL pode ser editada à mão: valor que a API recusaria vira "sem filtro", sem afetar os outros. */
export function lerFiltros(params: URLSearchParams): FiltrosClinicas {
  const ler = (nome: string) => params.get(nome) ?? undefined;
  return {
    busca: CAMPOS.busca.safeParse(ler('busca')).data,
    planoCodigo: CAMPOS.planoCodigo.safeParse(ler('planoCodigo')).data,
    status: CAMPOS.status.safeParse(ler('status')).data,
    ativa: CAMPOS.ativa.safeParse(ler('ativa')).data,
    page: CAMPOS.page.safeParse(ler('page')).data ?? 1,
  };
}

export function escreverFiltros({ page, ...filtros }: FiltrosClinicas): URLSearchParams {
  const params = new URLSearchParams();
  for (const [nome, valor] of Object.entries(filtros)) {
    if (valor !== undefined) params.set(nome, String(valor));
  }
  if (page > 1) params.set('page', String(page));
  return params;
}
