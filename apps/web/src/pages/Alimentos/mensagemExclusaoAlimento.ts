/**
 * Pergunta de confirmação ao excluir um alimento próprio (SAASN-240). O alimento em uso é só
 * ocultado e continua contando no limite; sem o aviso, a vaga que não volta pareceria defeito.
 *
 * `limite`: cota `max_alimentos_custom` (`null` = ilimitado, sem aviso; `undefined` = ainda não carregou).
 */
export function mensagemExclusaoAlimento(limite: number | null | undefined): string {
  if (limite === null) return 'Excluir alimento?';
  return (
    'Excluir alimento?\n\n' +
    'Se ele estiver em uso em algum plano alimentar ou modelo, continuará ocupando uma vaga ' +
    'do limite de alimentos próprios até deixar de ser usado.'
  );
}
