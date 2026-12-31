import {
  CHAVES_COTA,
  CHAVES_RECURSO,
  ROTULOS_COTA,
  ROTULOS_RECURSO,
  alterarCortesiaSchema,
  concederCortesiaSchema,
  type AlterarCortesiaInput,
  type ChaveCota,
  type ChaveRecurso,
  type ConcederCortesiaInput,
  type CortesiaBackoffice,
} from '@nutricao/shared';
import { formatarParaInputDateTime } from '@/utils/date';

export interface PrazoCortesia {
  semPrazo: boolean;
  /** `AAAA-MM-DD`. */
  dia: string;
}

export interface FormularioCortesia {
  /** `modo` vazio = a cortesia não mexe nesta cota. */
  cotas: Record<ChaveCota, { modo: '' | 'NUMERO' | 'ILIMITADO'; valor: string }>;
  recursos: Partial<Record<ChaveRecurso, boolean>>;
  prazo: PrazoCortesia;
}

export const LISTA_COTAS = Object.values(CHAVES_COTA);
export const LISTA_RECURSOS = Object.values(CHAVES_RECURSO);

export const FORMULARIO_CORTESIA_VAZIO: FormularioCortesia = {
  cotas: Object.fromEntries(LISTA_COTAS.map((c) => [c, { modo: '', valor: '' }])) as FormularioCortesia['cotas'],
  recursos: {},
  prazo: { semPrazo: false, dia: '' },
};

const descreverCota = (chave: ChaveCota, limite: number | null) =>
  `${ROTULOS_COTA[chave]}: ${limite === null ? 'ilimitado' : `até ${limite}`}`;

const descreverRecurso = (chave: ChaveRecurso, liberado: boolean) =>
  liberado ? ROTULOS_RECURSO[chave] : `${ROTULOS_RECURSO[chave]}: não liberado`;

/** O que a cortesia dá, com os nomes que a clínica vê. */
export function descreverBeneficios(
  { cotas, recursos }: Pick<CortesiaBackoffice, 'cotas' | 'recursos'>,
  incluir: (chave: ChaveCota | ChaveRecurso) => boolean = () => true,
): string[] {
  return [
    ...LISTA_COTAS.flatMap((chave) => {
      const limite = cotas?.[chave];
      return limite === undefined || !incluir(chave) ? [] : [descreverCota(chave, limite)];
    }),
    ...LISTA_RECURSOS.flatMap((chave) => {
      const liberado = recursos?.[chave];
      return liberado === undefined || !incluir(chave) ? [] : [descreverRecurso(chave, liberado)];
    }),
  ];
}

export function vigentesPrimeiro(cortesias: CortesiaBackoffice[]): CortesiaBackoffice[] {
  return [...cortesias.filter((c) => c.vigente), ...cortesias.filter((c) => !c.vigente)];
}

const mexeEm = ({ cotas, recursos }: CortesiaBackoffice, chave: ChaveCota | ChaveRecurso) =>
  ({ ...cotas, ...recursos })[chave] !== undefined;

/** Em cada chave vale só a vigente mais recente, e a API lista da mais nova para a mais antiga. */
const queVale = (cortesias: CortesiaBackoffice[], chave: ChaveCota | ChaveRecurso) =>
  cortesias.find((c) => c.vigente && mexeEm(c, chave));

const TODAS_AS_CHAVES = [...LISTA_COTAS, ...LISTA_RECURSOS];

/** O que volta a valer, de cortesias anteriores, quando `encerrada` terminar. */
export function beneficiosQueVoltam(cortesias: CortesiaBackoffice[], encerrada: CortesiaBackoffice): string[] {
  const outras = cortesias.filter((c) => c.id !== encerrada.id);
  return TODAS_AS_CHAVES.flatMap((chave) => {
    if (queVale(cortesias, chave)?.id !== encerrada.id) return [];
    const anterior = queVale(outras, chave);
    return anterior ? descreverBeneficios(anterior, (c) => c === chave) : [];
  });
}

/** O que deixa de valer, de cortesias vigentes, porque a nova mexe na mesma chave. */
export function beneficiosSubstituidos(cortesias: CortesiaBackoffice[], { cotas, recursos }: FormularioCortesia): string[] {
  const escolhidas = [...LISTA_COTAS.filter((c) => cotas[c].modo !== ''), ...LISTA_RECURSOS.filter((r) => recursos[r])];
  return escolhidas.flatMap((chave) => {
    const atual = queVale(cortesias, chave);
    return atual ? descreverBeneficios(atual, (c) => c === chave) : [];
  });
}

/** Último dia da cortesia em Brasília, no formato do campo de data. */
export function diaDoPrazo(validoAte: string | null): string {
  return formatarParaInputDateTime(validoAte).slice(0, 10);
}

type Montagem<T> = { dados: T } | { erro: string };

const faltaPrazo = ({ semPrazo, dia }: PrazoCortesia) => !semPrazo && !dia;
/** Sem a marcação explícita, uma data esquecida viraria cortesia para sempre. */
const ERRO_FALTA_PRAZO = { erro: 'Informe até quando vale, ou marque "Sem prazo"' };

/** Corpo do `POST`, só com as chaves escolhidas. */
export function montarConcessao(
  { cotas, recursos, prazo }: FormularioCortesia,
  motivo: string,
): Montagem<ConcederCortesiaInput> {
  const cotasEscolhidas: Partial<Record<ChaveCota, number | null>> = {};
  for (const chave of LISTA_COTAS) {
    const { modo, valor } = cotas[chave];
    if (modo === 'ILIMITADO') cotasEscolhidas[chave] = null;
    if (modo === 'NUMERO') {
      if (!/^\d{1,6}$/.test(valor.trim())) return { erro: `${ROTULOS_COTA[chave]}: informe a quantidade` };
      cotasEscolhidas[chave] = Number(valor);
    }
  }
  const recursosEscolhidos = Object.fromEntries(LISTA_RECURSOS.filter((r) => recursos[r]).map((r) => [r, true]));
  const temCota = Object.keys(cotasEscolhidas).length > 0;
  const temRecurso = Object.keys(recursosEscolhidos).length > 0;
  if ((temCota || temRecurso) && faltaPrazo(prazo)) return ERRO_FALTA_PRAZO;

  const lido = concederCortesiaSchema.safeParse({
    ...(temCota && { cotas: cotasEscolhidas }),
    ...(temRecurso && { recursos: recursosEscolhidos }),
    motivo,
    ...(!prazo.semPrazo && prazo.dia && { validoAte: prazo.dia }),
  });
  return lido.success ? { dados: lido.data } : { erro: lido.error.issues[0].message };
}

/** Corpo do `PATCH` que muda só o prazo; o motivo da concessão fica. */
export function montarPrazo(prazo: PrazoCortesia): Montagem<AlterarCortesiaInput> {
  if (faltaPrazo(prazo)) return ERRO_FALTA_PRAZO;
  const lido = alterarCortesiaSchema.safeParse({ validoAte: prazo.semPrazo ? null : prazo.dia });
  return lido.success ? { dados: lido.data } : { erro: lido.error.issues[0].message };
}
