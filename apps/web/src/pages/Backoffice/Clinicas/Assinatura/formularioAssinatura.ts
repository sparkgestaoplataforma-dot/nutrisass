import {
  trocarAssinaturaSchema,
  type AdicionalBackoffice,
  type AssinaturaBackoffice,
  type CatalogoBackoffice,
  type MotivoTrocaAssinatura,
  type TrocarAssinaturaInput,
} from '@nutricao/shared';
import { centavosParaCampo, lerCentavos } from '@/utils/dinheiro';
import { CODIGO_PLANO_GRATUITO, ehRedundante, estadoAtual, type EstadoAssinatura } from './resumoAssinatura';

/** Os campos como estão na tela: texto, até `lerFormulario`. */
export interface FormularioAssinatura {
  planoCodigo: string;
  precoPlano: string;
  diaVencimento: string;
  /** Só os marcados, por código. */
  adicionais: Record<string, { quantidade: string; preco: string }>;
  motivo: MotivoTrocaAssinatura | '';
  observacao: string;
}

export interface ContextoAssinatura {
  assinatura: AssinaturaBackoffice;
  catalogo: CatalogoBackoffice;
}

export interface LeituraFormulario {
  /** Por campo: `precoPlano`, `diaVencimento`, `motivo`, `geral` e `adicional:<código>`. */
  erros: Record<string, string>;
  /** Como a assinatura fica; `null` enquanto faltar preço, quantidade ou vencimento. */
  depois: EstadoAssinatura | null;
  /** Adicionais marcados que o plano escolhido já inclui. */
  retirados: AdicionalBackoffice[];
  /** Corpo do `PUT`; `null` se houver erro. */
  pedido: TrocarAssinaturaInput | null;
}

export const ehGratuito = (planoCodigo: string) => planoCodigo === CODIGO_PLANO_GRATUITO;

export function formularioInicial(assinatura: AssinaturaBackoffice, catalogo: CatalogoBackoffice): FormularioAssinatura {
  const atual = estadoAtual(assinatura, catalogo);
  return {
    planoCodigo: atual.planoCodigo,
    precoPlano: ehGratuito(atual.planoCodigo) ? '' : centavosParaCampo(atual.precoPlanoCentavos),
    diaVencimento: atual.diaVencimento === null ? '' : String(atual.diaVencimento),
    adicionais: Object.fromEntries(
      atual.adicionais.map((a) => [
        a.codigo,
        { quantidade: String(a.quantidade), preco: centavosParaCampo(a.precoUnitarioCentavos) },
      ]),
    ),
    motivo: '',
    observacao: '',
  };
}

/** Troca o plano e sugere o preço dele: o contratado, se for o atual, ou o do catálogo. */
export function trocarPlano(
  formulario: FormularioAssinatura,
  planoCodigo: string,
  { assinatura, catalogo }: ContextoAssinatura,
): FormularioAssinatura {
  const atual = estadoAtual(assinatura, catalogo);
  const doCatalogo = catalogo.planos.find((p) => p.codigo === planoCodigo)?.precoCentavos ?? 0;
  const preco = planoCodigo === atual.planoCodigo ? atual.precoPlanoCentavos : doCatalogo;
  return { ...formulario, planoCodigo, precoPlano: ehGratuito(planoCodigo) ? '' : centavosParaCampo(preco) };
}

/**
 * Marca ou desmarca um adicional. O já contratado volta como estava. O fora de venda entra sem
 * preço: a API não usa o do catálogo, e o operador precisa digitar.
 */
export function alternarAdicional(
  formulario: FormularioAssinatura,
  codigo: string,
  { assinatura, catalogo }: ContextoAssinatura,
): FormularioAssinatura {
  const { [codigo]: marcado, ...outros } = formulario.adicionais;
  if (marcado) return { ...formulario, adicionais: outros };

  const contratado = assinatura.adicionais.find((a) => a.codigo === codigo);
  const item = catalogo.adicionais.find((a) => a.codigo === codigo);
  const preco = contratado?.precoUnitarioContratadoCentavos ?? (item?.ativo ? item.precoCentavos : 0);
  const novo = {
    quantidade: String(contratado?.quantidade ?? 1),
    preco: contratado || preco > 0 ? centavosParaCampo(preco) : '',
  };
  return { ...formulario, adicionais: { ...outros, [codigo]: novo } };
}

type PrecoLido = { centavos: number; enviar?: number } | { erro: string };

/**
 * O preço igual ao contratado não é enviado: a API mantém o que está gravado, inclusive R$ 0, que
 * ela recusa como preço novo.
 */
function lerPreco(texto: string, contratado: number | undefined): PrecoLido {
  const centavos = lerCentavos(texto);
  if (centavos === null) return { erro: 'Informe o preço em reais, como 109,90' };
  if (centavos === contratado) return { centavos };
  if (centavos === 0) return { erro: 'Use um preço maior que zero. Para liberar de graça, conceda uma cortesia.' };
  return { centavos, enviar: centavos };
}

function lerInteiro(texto: string, minimo: number, maximo: number): number | null {
  if (!/^\d{1,3}$/.test(texto.trim())) return null;
  const numero = Number(texto);
  return numero >= minimo && numero <= maximo ? numero : null;
}

/** Lê os campos: os erros, como a assinatura fica e o corpo do `PUT`. */
export function lerFormulario(
  formulario: FormularioAssinatura,
  { assinatura, catalogo }: ContextoAssinatura,
): LeituraFormulario {
  const erros: Record<string, string> = {};
  const plano = catalogo.planos.find((p) => p.codigo === formulario.planoCodigo);
  if (!plano) {
    return { erros: { geral: 'O plano não está no catálogo. Recarregue a página.' }, depois: null, retirados: [], pedido: null };
  }

  const atual = estadoAtual(assinatura, catalogo);
  const gratuito = ehGratuito(plano.codigo);
  const precoPlano: PrecoLido = gratuito
    ? { centavos: 0 }
    : lerPreco(formulario.precoPlano, plano.codigo === atual.planoCodigo ? atual.precoPlanoCentavos : undefined);
  if ('erro' in precoPlano) erros.precoPlano = precoPlano.erro;

  const retirados: AdicionalBackoffice[] = [];
  const adicionaisDepois: EstadoAssinatura['adicionais'] = [];
  const adicionaisPedidos: TrocarAssinaturaInput['adicionais'] = [];
  for (const [codigo, campos] of Object.entries(formulario.adicionais)) {
    const item = catalogo.adicionais.find((a) => a.codigo === codigo);
    if (!item) {
      erros.geral = `O adicional ${codigo} não está no catálogo. Recarregue a página.`;
      continue;
    }
    const quantidade = item.multiplicavel ? lerInteiro(campos.quantidade, 1, 100) : 1;
    if (ehRedundante(plano, item)) {
      // Vai no pedido mesmo assim: fora da lista, contaria como redução pedida pela clínica.
      retirados.push(item);
      adicionaisPedidos.push({ codigo, quantidade: quantidade ?? 1 });
      continue;
    }
    const contratado = assinatura.adicionais.find((a) => a.codigo === codigo);
    const preco = lerPreco(campos.preco, contratado?.precoUnitarioContratadoCentavos);
    if (quantidade === null) {
      erros[`adicional:${codigo}`] = 'Informe a quantidade, de 1 a 100';
    } else if ('erro' in preco) {
      erros[`adicional:${codigo}`] = preco.erro;
    } else {
      adicionaisPedidos.push({
        codigo,
        quantidade,
        ...(preco.enviar !== undefined && { precoUnitarioContratadoCentavos: preco.enviar }),
      });
      // Salvar mantém o adicional: a saída agendada deixa de valer.
      const { nome } = item;
      adicionaisDepois.push({ codigo, nome, quantidade, precoUnitarioCentavos: preco.centavos, removerNoFimDoCiclo: false });
    }
  }

  const algumMantido = Object.keys(formulario.adicionais).length > retirados.length;
  const semCobranca = gratuito && !algumMantido;
  const diaVencimento = semCobranca ? null : lerInteiro(formulario.diaVencimento, 1, 28);
  if (!semCobranca && diaVencimento === null) erros.diaVencimento = 'Informe um dia de 1 a 28';

  const depois: EstadoAssinatura | null =
    Object.keys(erros).length > 0 || 'erro' in precoPlano
      ? null
      : {
          status: semCobranca ? 'GRATUITO' : 'ATIVA',
          planoCodigo: plano.codigo,
          planoNome: plano.nome,
          precoPlanoCentavos: precoPlano.centavos,
          diaVencimento,
          adicionais: adicionaisDepois,
        };
  if (!formulario.motivo) erros.motivo = 'Escolha o motivo';
  if (!depois || !formulario.motivo || 'erro' in precoPlano) return { erros, depois, retirados, pedido: null };

  const observacao = formulario.observacao.trim();
  const lido = trocarAssinaturaSchema.safeParse({
    atualizadoEm: assinatura.atualizadoEm,
    planoCodigo: plano.codigo,
    ...(precoPlano.enviar !== undefined && { precoContratadoCentavos: precoPlano.enviar }),
    ...(diaVencimento !== null && { diaVencimento }),
    adicionais: adicionaisPedidos,
    motivo: formulario.motivo,
    ...(observacao && { observacao }),
  });
  if (!lido.success) return { erros: { geral: lido.error.issues[0].message }, depois, retirados, pedido: null };
  return { erros, depois, retirados, pedido: lido.data };
}
