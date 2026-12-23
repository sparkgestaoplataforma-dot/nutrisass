/**
 * Plano contratado, preços e vencimento: só o perfil PROPRIETARIO, também no modo AUTONOMO.
 * Mesmo critério do `proprietarioGuard` da API (SAASN-236), que responde 403 aos demais.
 */
export function podeVerPlano(perfil: string | null | undefined): boolean {
  return perfil === 'PROPRIETARIO';
}
