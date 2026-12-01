import type { CreatePacienteQuestionarioAvaliacaoInput } from '@nutricao/shared';

type Resposta = CreatePacienteQuestionarioAvaliacaoInput['respostas'][number];

/**
 * O termo de compartilhamento do histórico é exibido enquanto o paciente não o
 * aceitou. Sem conseguir consultar a situação, ele também é exibido: a API exige a
 * resposta apenas de quem ainda não aceitou.
 */
export function exibirTermoCompartilhamento(
  situacao: { termoAssinado: boolean } | undefined,
  erroAoConsultar: boolean,
): boolean {
  if (situacao) return !situacao.termoAssinado;
  return erroAoConsultar;
}

interface EstadoEnvio {
  respostas: Resposta[];
  totalPerguntas: number;
  exibirTermo: boolean;
  /** `null` = nenhuma opção escolhida (nenhuma vem pré-selecionada). */
  consentimento: boolean | null;
}

export type ResultadoEnvio =
  | { ok: true; payload: CreatePacienteQuestionarioAvaliacaoInput }
  | { ok: false; pendencia: 'perguntas' | 'termo' };

/**
 * Valida o que falta antes de enviar e monta o payload. A resposta ao termo é
 * obrigatória quando ele está visível; "Não autorizo" é uma resposta válida e não
 * impede a conclusão.
 */
export function montarEnvioQuestionario(estado: EstadoEnvio): ResultadoEnvio {
  if (estado.respostas.length < estado.totalPerguntas) return { ok: false, pendencia: 'perguntas' };

  if (!estado.exibirTermo) return { ok: true, payload: { respostas: estado.respostas } };

  if (estado.consentimento === null) return { ok: false, pendencia: 'termo' };

  return {
    ok: true,
    payload: { respostas: estado.respostas, consentimentoCompartilhamento: estado.consentimento },
  };
}
