import { ehPerfilAdministrador, type AuthUser } from '@nutricao/shared';

/**
 * Anonimização da ficha a pedido do titular (LGPD — SAASN-195). Mesma regra do
 * `roleGuard('ADMIN')` da API: PROPRIETARIO e ADMIN (SAASN-201), e qualquer perfil em
 * clínica AUTONOMO.
 */
export function podeAnonimizarPaciente(user: Pick<AuthUser, 'perfil' | 'tipoClinica'> | null): boolean {
  if (!user) return false;
  return user.tipoClinica === 'AUTONOMO' || ehPerfilAdministrador(user.perfil);
}

/** Texto do diálogo de confirmação; o aviso de que é irreversível vem do próprio modal. */
export function descricaoConfirmacaoAnonimizacao(nome: string, agendamentosFuturos: number): string {
  const base =
    `Tem certeza que deseja anonimizar a ficha de ${nome}? Os dados pessoais cadastrados ` +
    'por esta clínica serão apagados e o paciente sairá da lista. O histórico clínico é mantido.';

  if (agendamentosFuturos <= 0) return base;

  const agendamentos =
    agendamentosFuturos === 1
      ? 'O agendamento futuro deste paciente também será apagado.'
      : `Os ${agendamentosFuturos} agendamentos futuros deste paciente também serão apagados.`;
  return `${base} ${agendamentos}`;
}
