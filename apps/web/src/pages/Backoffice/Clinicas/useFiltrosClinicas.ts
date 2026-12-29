import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useDebounce } from '@/hooks/useDebounce';
import { escreverFiltros, lerFiltros, type FiltrosClinicas } from './filtrosClinicas';

/** Filtros guardados na URL, com o texto da busca aplicado só depois de uma pausa na digitação. */
export function useFiltrosClinicas() {
  const [params, setParams] = useSearchParams();
  const filtros = useMemo(() => lerFiltros(params), [params]);
  const buscaDaUrl = filtros.busca ?? '';

  const [textoBusca, setTextoBusca] = useState(buscaDaUrl);
  const buscaAdiada = useDebounce(textoBusca.trim());
  const ultimaBuscaEscrita = useRef(buscaDaUrl);

  /** Mudar qualquer filtro volta à primeira página. */
  function filtrar(mudancas: Partial<FiltrosClinicas>, opcoes?: { replace: boolean }) {
    setParams(escreverFiltros({ ...filtros, page: 1, ...mudancas }), opcoes);
  }

  useEffect(() => {
    if (buscaAdiada === buscaDaUrl) return;
    ultimaBuscaEscrita.current = buscaAdiada;
    // Sem uma entrada no histórico para cada pausa na digitação.
    filtrar({ busca: buscaAdiada || undefined }, { replace: true });
    // Só a digitação escreve na URL; a mudança vinda da URL é tratada abaixo.
  }, [buscaAdiada]);

  // Voltar do navegador ou clique no menu: o campo acompanha a URL. A busca que o próprio campo
  // escreveu é ignorada, para não apagar o que foi digitado enquanto isso.
  useEffect(() => {
    if (buscaDaUrl === ultimaBuscaEscrita.current) return;
    ultimaBuscaEscrita.current = buscaDaUrl;
    setTextoBusca(buscaDaUrl);
  }, [buscaDaUrl]);

  return { filtros, filtrar, textoBusca, setTextoBusca };
}
