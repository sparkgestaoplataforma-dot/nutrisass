import type { MotivoInativacao, MotivoTrocaAssinatura, StatusAssinatura, TipoClinica } from '@nutricao/shared';

export const ROTULOS_STATUS_ASSINATURA: Record<StatusAssinatura, string> = {
  GRATUITO: 'Gratuito',
  ATIVA: 'Ativa',
  EM_TOLERANCIA: 'Em tolerância',
  CANCELAMENTO_AGENDADO: 'Cancelamento agendado',
};

export const ROTULOS_TIPO_CLINICA: Record<TipoClinica, string> = {
  AUTONOMO: 'Autônomo',
  CLINICA: 'Clínica',
};

export const ROTULOS_MOTIVO_INATIVACAO: Record<MotivoInativacao, string> = {
  MANUAL: 'Manual',
  DOWNGRADE_PLANO: 'Mudança de plano',
};

export const ROTULOS_MOTIVO_TROCA: Record<MotivoTrocaAssinatura, string> = {
  CONTRATACAO: 'Contratação',
  PEDIDO_DA_CLINICA: 'Pedido da clínica',
  FALTA_DE_PAGAMENTO: 'Falta de pagamento',
  DECISAO_DA_PLATAFORMA: 'Decisão da plataforma',
};
