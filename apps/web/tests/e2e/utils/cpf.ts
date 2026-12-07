function digitoVerificador(digitos: number[]): number {
  const pesoInicial = digitos.length + 1;
  const soma = digitos.reduce((acc, digito, i) => acc + digito * (pesoInicial - i), 0);
  const resto = (soma * 10) % 11;
  return resto === 10 ? 0 : resto;
}

/**
 * Gera um CPF válido (somente dígitos) a partir de uma semente numérica, para que
 * cada execução do E2E use CPFs únicos no banco real (unicidade em `Usuario`).
 */
export function gerarCpfValido(semente: number): string {
  const base = String(semente).padStart(9, '0').slice(-9).split('').map(Number);
  if (base.every((d) => d === base[0])) base[8] = (base[8] + 1) % 10;
  const primeiro = digitoVerificador(base);
  const segundo = digitoVerificador([...base, primeiro]);
  return [...base, primeiro, segundo].join('');
}
