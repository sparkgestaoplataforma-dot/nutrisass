import { montarEnvioQuestionario } from './envioQuestionario';

const respostas = [{ perguntaId: 'p1', nota: 2 }];

describe('montarEnvioQuestionario', () => {
  it('envia apenas as respostas (o questionário não coleta consentimento)', () => {
    const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 1, carregando: false });
    expect(envio).toEqual({ ok: true, payload: { respostas } });
  });

  it('enquanto o questionário carrega, o envio fica bloqueado', () => {
    expect(montarEnvioQuestionario({ respostas, totalPerguntas: 1, carregando: true })).toEqual({
      ok: false,
      pendencia: 'carregando',
    });
  });

  it('sem perguntas carregadas não há envio incompleto', () => {
    expect(montarEnvioQuestionario({ respostas: [], totalPerguntas: 0, carregando: false })).toEqual({
      ok: false,
      pendencia: 'carregando',
    });
  });

  it('perguntas sem resposta bloqueiam o envio', () => {
    expect(montarEnvioQuestionario({ respostas, totalPerguntas: 2, carregando: false })).toEqual({
      ok: false,
      pendencia: 'perguntas',
    });
  });
});
