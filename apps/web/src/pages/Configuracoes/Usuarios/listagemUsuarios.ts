export type EstadoListagemUsuarios = 'carregando' | 'erro' | 'vazia' | 'lista';

/**
 * O que a tabela de usuários exibe. Uma falha da API (ex.: 403) não pode aparecer como
 * "Nenhum usuário cadastrado" (SAASN-215).
 */
export function estadoListagemUsuarios({
  carregando,
  erro,
  total,
}: {
  carregando: boolean;
  erro: boolean;
  total: number;
}): EstadoListagemUsuarios {
  if (carregando) return 'carregando';
  if (erro) return 'erro';
  return total === 0 ? 'vazia' : 'lista';
}
