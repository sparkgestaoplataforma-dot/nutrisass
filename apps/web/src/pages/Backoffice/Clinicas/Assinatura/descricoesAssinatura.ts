import { ROTULOS_COTA, type TrocaDeAssinatura } from '@nutricao/shared';
import { CHAVES_ASSENTO, type PrevisaoAssentos } from './resumoAssinatura';

/** "Profissionais clínicos: 3, Secretárias: 1". */
export function descreverExcedentes(excedentes: PrevisaoAssentos['excedentes']): string {
  return excedentes.map(({ chave, quantidade }) => `${ROTULOS_COTA[chave]}: ${quantidade}`).join(', ');
}

/** O que a API fez, com o que ela mudou além do pedido. */
export function descreverResultado({ adicionaisRemovidos, assentosExcedentes }: TrocaDeAssinatura): string[] {
  const nomes = adicionaisRemovidos.map((a) => a.nome).join(', ');
  const excedentes = CHAVES_ASSENTO.map((chave) => ({ chave, quantidade: assentosExcedentes[chave] })).filter(
    (e) => e.quantidade > 0,
  );
  return [
    'Assinatura salva.',
    ...(nomes ? [`O plano já inclui, então saiu da assinatura: ${nomes}.`] : []),
    ...(excedentes.length > 0 ? [`Acima do limite, em período de adaptação: ${descreverExcedentes(excedentes)}.`] : []),
  ];
}
