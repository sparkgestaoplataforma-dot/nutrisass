import type { MinhaAssinatura } from '@nutricao/shared';

const MOEDA = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatarCentavos(centavos: number): string {
  return MOEDA.format(centavos / 100);
}

/** Data no fuso do Brasil: o ciclo fecha à meia-noite de Brasília, não na do navegador. */
export function formatarDataBR(iso: string): string {
  return new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
}

export function rotuloStatus({ status, toleranciaAte }: Pick<MinhaAssinatura, 'status' | 'toleranciaAte'>): string {
  if (status === 'EM_TOLERANCIA') {
    return toleranciaAte ? `Em tolerância até ${formatarDataBR(toleranciaAte).slice(0, 5)}` : 'Em tolerância';
  }
  if (status === 'CANCELAMENTO_AGENDADO') return 'Cancelamento agendado';
  return 'Ativa';
}
