/** Meses `AAAA-MM` no fuso de Brasília (UTC-3, sem horário de verão). */

export function mesEmBrasilia(data: Date): string {
  // "en-CA" formata como AAAA-MM-DD.
  return data.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }).slice(0, 7);
}

/** Os últimos `quantidade` meses, do mais antigo ao mês de `agora`. */
export function ultimosMeses(agora: Date, quantidade: number): string[] {
  const [ano, mes] = mesEmBrasilia(agora).split("-").map(Number) as [number, number];
  return Array.from({ length: quantidade }, (_, i) =>
    new Date(Date.UTC(ano, mes - 1 - (quantidade - 1 - i), 1)).toISOString().slice(0, 7),
  );
}

/** Primeiro instante do mês em Brasília. */
export function inicioDoMes(mes: string): Date {
  return new Date(`${mes}-01T00:00:00-03:00`);
}
