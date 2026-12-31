/** Reais como se digita aqui: "1.234,56", "109,90", "40". O ponto só separa milhar. */
const REAIS = /^(\d+|\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?$/;

/**
 * Centavos inteiros do texto digitado em reais, ou `null` se não der para ler. É montado com os
 * próprios dígitos, sem multiplicar por 100: em ponto flutuante, 1,15 × 100 não dá 115.
 */
export function lerCentavos(texto: string): number | null {
  const partes = REAIS.exec(texto.trim().replace(/^R\$\s*/, ''));
  if (!partes) return null;
  const [, inteiros, centavos = ''] = partes;
  return Number(inteiros.replace(/\./g, '') + centavos.padEnd(2, '0'));
}

/** Centavos inteiros no formato do campo ("109,90"), que `lerCentavos` lê de volta. */
export function centavosParaCampo(centavos: number): string {
  const digitos = String(centavos).padStart(3, '0');
  return `${digitos.slice(0, -2)},${digitos.slice(-2)}`;
}
