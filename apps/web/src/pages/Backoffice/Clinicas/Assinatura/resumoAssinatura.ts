import {
  CHAVES_COTA,
  COTAS_GRATUITAS,
  MotivoTrocaAssinatura,
  type AdicionalBackoffice,
  type AssentosExcedentes,
  type AssinaturaBackoffice,
  type CatalogoBackoffice,
  type CortesiaBackoffice,
  type MeusLimites,
  type PlanoBackoffice,
  type StatusAssinatura,
} from '@nutricao/shared';
import { formatarCentavos } from '@/pages/Configuracoes/MeuPlano/formatosPlano';
import { ROTULOS_STATUS_ASSINATURA } from '../rotulosClinica';

/**
 * O que a troca vai fazer, antes de salvar. A API não simula a troca: as regras daqui espelham
 * `compor-assinatura.ts`, `calcular-entitlements.ts` e `assinaturas-backoffice.service.ts`, e
 * servem só para avisar. Quem decide é a API, e a tela mostra a resposta dela depois de salvar.
 */

export const CODIGO_PLANO_GRATUITO = 'GRATUITO';

export interface AdicionalNoEstado {
  codigo: string;
  nome: string;
  quantidade: number;
  precoUnitarioCentavos: number;
  removerNoFimDoCiclo: boolean;
}

/** A assinatura num momento: como está, ou como ficará. */
export interface EstadoAssinatura {
  status: StatusAssinatura;
  planoCodigo: string;
  planoNome: string;
  precoPlanoCentavos: number;
  diaVencimento: number | null;
  adicionais: AdicionalNoEstado[];
}

/** O status manda, como na API: `GRATUITO` é o Gratuito a R$ 0, mesmo com um plano pago gravado. */
export function estadoAtual(assinatura: AssinaturaBackoffice, catalogo: CatalogoBackoffice): EstadoAssinatura {
  const adicionais = assinatura.adicionais.map(({ precoUnitarioContratadoCentavos, ...adicional }) => ({
    ...adicional,
    precoUnitarioCentavos: precoUnitarioContratadoCentavos,
  }));
  if (assinatura.status === 'GRATUITO') {
    const gratuito = catalogo.planos.find((p) => p.codigo === CODIGO_PLANO_GRATUITO);
    return {
      status: assinatura.status,
      planoCodigo: CODIGO_PLANO_GRATUITO,
      planoNome: gratuito?.nome ?? ROTULOS_STATUS_ASSINATURA.GRATUITO,
      precoPlanoCentavos: 0,
      diaVencimento: null,
      adicionais,
    };
  }
  return {
    status: assinatura.status,
    planoCodigo: assinatura.plano.codigo,
    planoNome: assinatura.plano.nome,
    precoPlanoCentavos: assinatura.plano.precoContratadoCentavos,
    diaVencimento: assinatura.diaVencimento,
    adicionais,
  };
}

export function totalMensalCentavos({ precoPlanoCentavos, adicionais }: EstadoAssinatura): number {
  return adicionais.reduce((soma, a) => soma + a.quantidade * a.precoUnitarioCentavos, precoPlanoCentavos);
}

export interface LinhaResumo {
  rotulo: string;
  antes: string;
  depois: string;
  mudou: boolean;
}

export function descreverAdicional(adicional: AdicionalNoEstado | undefined): string {
  if (!adicional) return '—';
  const { quantidade, precoUnitarioCentavos, removerNoFimDoCiclo } = adicional;
  const saida = removerNoFimDoCiclo ? ' (sai no fim do ciclo)' : '';
  return `${quantidade} × ${formatarCentavos(precoUnitarioCentavos)}${saida}`;
}

/** Antes e depois, linha a linha. */
export function resumirTroca(antes: EstadoAssinatura, depois: EstadoAssinatura): LinhaResumo[] {
  const linha = (rotulo: string, valor: (estado: EstadoAssinatura) => string): LinhaResumo => {
    const [de, para] = [valor(antes), valor(depois)];
    return { rotulo, antes: de, depois: para, mudou: de !== para };
  };
  const nomes = new Map([...antes.adicionais, ...depois.adicionais].map((a) => [a.codigo, a.nome]));
  return [
    linha('Situação', (e) => ROTULOS_STATUS_ASSINATURA[e.status]),
    linha('Plano', (e) => e.planoNome),
    linha('Preço do plano', (e) => formatarCentavos(e.precoPlanoCentavos)),
    linha('Dia de vencimento', (e) => (e.diaVencimento === null ? '—' : String(e.diaVencimento))),
    ...[...nomes].map(([codigo, nome]) =>
      linha(nome, (e) => descreverAdicional(e.adicionais.find((a) => a.codigo === codigo))),
    ),
    linha('Total mensal', (e) => formatarCentavos(totalMensalCentavos(e))),
  ];
}

type ChaveAssento = keyof AssentosExcedentes;
export const CHAVES_ASSENTO: readonly ChaveAssento[] = [
  CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS,
  CHAVES_COTA.MAX_SECRETARIAS,
];

/** O plano já dá o que o adicional vende. Pacote de assento soma sempre: nunca é redundante. */
export function ehRedundante({ cotas, recursos }: PlanoBackoffice, { efeito }: AdicionalBackoffice): boolean {
  if (!efeito) return false;
  if (efeito.tipo === 'LIBERA_RECURSO') return recursos?.[efeito.recurso] === true;
  if (efeito.tipo === 'PACOTE_COTA' && CHAVES_ASSENTO.some((chave) => chave === efeito.cota)) return false;
  return cotas?.[efeito.cota] === null;
}

export interface PrevisaoAssentos {
  excedentes: { chave: ChaveAssento; quantidade: number }[];
  /** Quando o excedente perde o acesso; `null` = depende do motivo, ainda não escolhido. */
  saida: 'NA_HORA' | 'COM_PRAZO' | null;
}

interface EntradaPrevisao {
  antes: EstadoAssinatura;
  depois: EstadoAssinatura;
  /** Adicionais pedidos que saem por redundância. */
  retirados: AdicionalBackoffice[];
  catalogo: CatalogoBackoffice;
  /** Na ordem da API: da mais nova para a mais antiga. */
  cortesias: CortesiaBackoffice[];
  /** Uso e limites de hoje. */
  quotas: MeusLimites['quotas'];
  motivo: MotivoTrocaAssinatura | '';
}

const valorDoLimite = (limite: number | null) => limite ?? Infinity;

/** O maior entre o plano e a cortesia vigente mais recente, mais os adicionais. `Infinity` = ilimitado. */
function limiteDepois(chave: ChaveAssento, { depois, catalogo, cortesias }: EntradaPrevisao): number {
  const cotasDe = (codigo: string) => catalogo.planos.find((p) => p.codigo === codigo)?.cotas;
  const cotas = cotasDe(depois.planoCodigo) ?? cotasDe(CODIGO_PLANO_GRATUITO) ?? COTAS_GRATUITAS;
  const daCortesia = cortesias.find((c) => c.vigente && c.cotas?.[chave] !== undefined)?.cotas?.[chave];
  const base = Math.max(valorDoLimite(cotas[chave]), daCortesia === undefined ? 0 : valorDoLimite(daCortesia));

  return depois.adicionais.reduce((limite, { codigo, quantidade }) => {
    const efeito = catalogo.adicionais.find((a) => a.codigo === codigo)?.efeito;
    if (!efeito || efeito.tipo === 'LIBERA_RECURSO' || efeito.cota !== chave) return limite;
    return efeito.tipo === 'COTA_ILIMITADA' ? Infinity : limite + efeito.incremento * quantidade;
  }, base);
}

/** Se a clínica passa a contratar menos. O adicional redundante não conta: quem o tira é o sistema. */
function reduziuContratacao({ antes, depois, retirados, catalogo }: EntradaPrevisao): boolean {
  const precoDeTabela = (codigo: string) => catalogo.planos.find((p) => p.codigo === codigo)?.precoCentavos ?? 0;
  if (depois.planoCodigo !== antes.planoCodigo && precoDeTabela(depois.planoCodigo) <= precoDeTabela(antes.planoCodigo)) {
    return true;
  }
  return antes.adicionais.some(({ codigo, quantidade }) => {
    if (retirados.some((r) => r.codigo === codigo)) return false;
    return (depois.adicionais.find((a) => a.codigo === codigo)?.quantidade ?? 0) < quantidade;
  });
}

/** Quantos assentos ficam acima do limite novo e quando eles saem (regra 05 §4). */
export function preverAssentos(entrada: EntradaPrevisao): PrevisaoAssentos {
  const { quotas, motivo } = entrada;
  const assentos = CHAVES_ASSENTO.map((chave) => ({
    chave,
    uso: quotas[chave].uso,
    limiteAntes: valorDoLimite(quotas[chave].limite),
    limite: limiteDepois(chave, entrada),
  }));
  const excedentes = assentos
    .filter(({ uso, limite }) => uso > limite)
    .map(({ chave, uso, limite }) => ({ chave, quantidade: uso - limite }));
  if (!motivo) return { excedentes, saida: null };

  const aumentou = assentos.some((a) => a.limite > a.limiteAntes);
  const reduziu = assentos.some((a) => a.limite < a.limiteAntes);
  const saemPorMotivo =
    motivo === MotivoTrocaAssinatura.FALTA_DE_PAGAMENTO ||
    (motivo === MotivoTrocaAssinatura.PEDIDO_DA_CLINICA && (reduziu || reduziuContratacao(entrada)));
  const soAumentou = aumentou && !reduziu;
  return { excedentes, saida: saemPorMotivo && !soAumentou ? 'NA_HORA' : 'COM_PRAZO' };
}
