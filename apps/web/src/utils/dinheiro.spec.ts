import { centavosParaCampo, lerCentavos } from './dinheiro';

describe('lerCentavos (SAASN-257)', () => {
  it('lê reais digitados como centavos inteiros', () => {
    const casos: [string, number][] = [
      ['109,90', 10990],
      ['39,9', 3990],
      ['40', 4000],
      ['0,05', 5],
      ['1.234,56', 123456],
      [' R$ 1.234,56 ', 123456],
      ['0', 0],
      // Em ponto flutuante, 1,15 × 100 = 114,99999999999999.
      ['1,15', 115],
      ['4,35', 435],
    ];
    expect(casos.map(([texto]) => lerCentavos(texto))).toEqual(casos.map(([, centavos]) => centavos));
  });

  it('recusa o que é ambíguo ou inválido, em vez de adivinhar', () => {
    const textos = ['', '  ', ',90', '39.90', '1,234.56', '12,345', '-5', '1e3', 'abc', '1.23,00'];
    expect(textos.filter((texto) => lerCentavos(texto) !== null)).toEqual([]);
  });
});

describe('centavosParaCampo (SAASN-257)', () => {
  it('escreve os centavos no formato do campo', () => {
    expect([10990, 5, 0, 123456].map(centavosParaCampo)).toEqual(['109,90', '0,05', '0,00', '1234,56']);
  });

  it('ida e volta não perde centavo', () => {
    const centavos = Array.from({ length: 20_001 }, (_, i) => i);
    expect(centavos.map((c) => lerCentavos(centavosParaCampo(c)))).toEqual(centavos);
  });
});
