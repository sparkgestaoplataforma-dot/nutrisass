import type { CreatePacienteQuestionarioAvaliacaoInput } from '@nutricao/shared';

type Resposta = CreatePacienteQuestionarioAvaliacaoInput['respostas'][number];

interface EstadoEnvio {
  respostas: Resposta[];
  totalPerguntas: number;
  /** Questionário ainda carregando (ou sem perguntas carregadas): nada pode ser enviado. */
  carregando: boolean;
}

export type ResultadoEnvio =
  | { ok: true; payload: CreatePacienteQuestionarioAvaliacaoInput }
  | { ok: false; pendencia: 'carregando' | 'perguntas' };

/**
 * Valida o que falta antes de enviar e monta o payload. O questionário não coleta
 * consentimento de compartilhamento: o termo tem fluxo próprio, com verificação de
 * identidade do paciente.
 */
export function montarEnvioQuestionario(estado: EstadoEnvio): ResultadoEnvio {
  if (estado.carregando || estado.totalPerguntas === 0) return { ok: false, pendencia: 'carregando' };
  if (estado.respostas.length < estado.totalPerguntas) return { ok: false, pendencia: 'perguntas' };
  return { ok: true, payload: { respostas: estado.respostas } };
}
