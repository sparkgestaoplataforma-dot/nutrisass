import type { AdicionalBackoffice, AssinaturaBackoffice, CatalogoBackoffice, PlanoBackoffice } from '@nutricao/shared';

/** Catálogo e assinatura de exemplo, só para os testes desta pasta. */
function plano(codigo: string, nome: string, precoCentavos: number, resto: Partial<PlanoBackoffice> = {}): PlanoBackoffice {
  return {
    id: codigo, codigo, nome, descricao: '', precoCentavos, ativo: true, atualizadoEm: '2026-12-01T00:00:00.000Z',
    contratacoes: 0, ordemExibicao: 0, destaqueAncora: false,
    cotas: {
      max_profissionais_clinicos: 1, max_secretarias: 1, max_templates_plano: 2, max_questionarios: 2, max_alimentos_custom: 10,
    },
    recursos: { relatorios_completos: false },
    ...resto,
  };
}

function adicional(codigo: string, nome: string, resto: Partial<AdicionalBackoffice>): AdicionalBackoffice {
  return {
    id: codigo, codigo, nome, descricao: '', precoCentavos: 1000, ativo: true, atualizadoEm: '2026-12-01T00:00:00.000Z',
    contratacoes: 0, multiplicavel: false, efeito: null, ...resto,
  };
}

export const CATALOGO: CatalogoBackoffice = {
  planos: [
    plano('GRATUITO', 'Gratuito', 0),
    plano('PLUS', 'Plus', 3990, {
      cotas: {
        max_profissionais_clinicos: 1, max_secretarias: 1, max_templates_plano: null, max_questionarios: null, max_alimentos_custom: null,
      },
    }),
    plano('PRO', 'Pro', 10990, {
      cotas: {
        max_profissionais_clinicos: 5, max_secretarias: 3, max_templates_plano: null, max_questionarios: null, max_alimentos_custom: null,
      },
      recursos: { relatorios_completos: true },
    }),
    plano('ANTIGO', 'Antigo', 2990, { ativo: false }),
  ],
  adicionais: [
    adicional('PROFISSIONAIS_5', 'Pacote de profissionais', {
      precoCentavos: 2990, multiplicavel: true,
      efeito: { tipo: 'PACOTE_COTA', cota: 'max_profissionais_clinicos', incremento: 5 },
    }),
    adicional('RELATORIOS', 'Relatórios', { precoCentavos: 1490, efeito: { tipo: 'LIBERA_RECURSO', recurso: 'relatorios_completos' } }),
    adicional('MODELOS', 'Modelos ilimitados', {
      precoCentavos: 990, ativo: false, efeito: { tipo: 'COTA_ILIMITADA', cota: 'max_templates_plano' },
    }),
  ],
};

export const SEM_ASSINATURA: AssinaturaBackoffice = {
  status: 'GRATUITO',
  plano: { codigo: 'GRATUITO', nome: 'Gratuito', precoContratadoCentavos: 0 },
  adicionais: [],
  totalMensalCentavos: 0,
  diaVencimento: null,
  proximoVencimento: null,
  toleranciaAte: null,
  atualizadoEm: null,
};

/** Plus com preço antigo e um adicional de relatórios. */
export const PLUS: AssinaturaBackoffice = {
  status: 'ATIVA',
  plano: { codigo: 'PLUS', nome: 'Plus', precoContratadoCentavos: 2990 },
  adicionais: [
    { codigo: 'RELATORIOS', nome: 'Relatórios', quantidade: 1, precoUnitarioContratadoCentavos: 1290, removerNoFimDoCiclo: false },
  ],
  totalMensalCentavos: 4280,
  diaVencimento: 10,
  proximoVencimento: '2027-01-10T03:00:00.000Z',
  toleranciaAte: null,
  atualizadoEm: '2026-12-20T12:00:00.000Z',
};
