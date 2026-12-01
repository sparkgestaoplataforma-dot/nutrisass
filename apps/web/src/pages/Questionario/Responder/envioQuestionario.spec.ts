import { exibirTermoCompartilhamento, montarEnvioQuestionario } from './envioQuestionario';

const respostas = [{ perguntaId: 'p1', nota: 2 }];

describe('termo de compartilhamento no questionário', () => {
  describe('exibirTermoCompartilhamento', () => {
    it('exibe o termo para paciente com termoAssinado = false', () => {
      expect(exibirTermoCompartilhamento({ termoAssinado: false }, false)).toBe(true);
    });

    it('não exibe novamente depois do aceite (termoAssinado = true)', () => {
      expect(exibirTermoCompartilhamento({ termoAssinado: true }, false)).toBe(false);
    });

    it('enquanto a situação é carregada, não exibe', () => {
      expect(exibirTermoCompartilhamento(undefined, false)).toBe(false);
    });

    it('se a situação não puder ser carregada, exibe (a API decide se a resposta é exigida)', () => {
      expect(exibirTermoCompartilhamento(undefined, true)).toBe(true);
    });
  });

  describe('montarEnvioQuestionario', () => {
    it('sem nenhuma opção escolhida, o envio fica pendente da resposta ao termo', () => {
      const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 1, exibirTermo: true, consentimento: null });
      expect(envio).toEqual({ ok: false, pendencia: 'termo' });
    });

    it('recusa não bloqueia: envia com consentimentoCompartilhamento = false', () => {
      const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 1, exibirTermo: true, consentimento: false });
      expect(envio).toEqual({ ok: true, payload: { respostas, consentimentoCompartilhamento: false } });
    });

    it('aceite envia consentimentoCompartilhamento = true', () => {
      const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 1, exibirTermo: true, consentimento: true });
      expect(envio).toEqual({ ok: true, payload: { respostas, consentimentoCompartilhamento: true } });
    });

    it('com o termo já assinado, envia apenas as respostas', () => {
      const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 1, exibirTermo: false, consentimento: null });
      expect(envio).toEqual({ ok: true, payload: { respostas } });
    });

    it('perguntas sem resposta continuam bloqueando o envio (antes do termo)', () => {
      const envio = montarEnvioQuestionario({ respostas, totalPerguntas: 2, exibirTermo: true, consentimento: null });
      expect(envio).toEqual({ ok: false, pendencia: 'perguntas' });
    });
  });
});
