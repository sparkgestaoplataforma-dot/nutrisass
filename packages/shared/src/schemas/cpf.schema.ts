import { z } from "zod";

/** Remove a máscara do CPF. CPFs são armazenados somente com dígitos. */
export function normalizarCpf(cpf: string): string {
  return cpf.replace(/\D/g, "");
}

function digitoVerificador(digitos: number[]): number {
  const pesoInicial = digitos.length + 1;
  const soma = digitos.reduce((acc, digito, i) => acc + digito * (pesoInicial - i), 0);
  const resto = (soma * 10) % 11;
  return resto === 10 ? 0 : resto;
}

/**
 * Indica se o CPF (com ou sem máscara) é válido: 11 dígitos, não composto por um
 * único dígito repetido e com os dois dígitos verificadores corretos.
 */
export function cpfValido(cpf: string): boolean {
  const limpo = normalizarCpf(cpf);
  if (limpo.length !== 11 || /^(\d)\1{10}$/.test(limpo)) return false;

  const digitos = limpo.split("").map(Number);
  const primeiro = digitoVerificador(digitos.slice(0, 9));
  const segundo = digitoVerificador(digitos.slice(0, 10));
  return primeiro === digitos[9] && segundo === digitos[10];
}

/**
 * CPF obrigatório (aceita valor com ou sem máscara). Usado no cadastro/login de
 * `Usuario` e no cadastro de `Paciente`; a normalização para dígitos é feita no
 * backend antes de persistir.
 */
export const cpfSchema = z
  .string({ required_error: "CPF é obrigatório" })
  .superRefine((val, ctx) => {
    const limpo = normalizarCpf(val);
    let message: string | undefined;
    if (limpo.length === 0) message = "CPF é obrigatório";
    else if (limpo.length !== 11) message = "CPF deve conter 11 dígitos";
    else if (!cpfValido(limpo)) message = "CPF inválido";

    if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
  });
