import type { CortesiaBackoffice } from '@nutricao/shared';
import {
  FORMULARIO_CORTESIA_VAZIO,
  beneficiosQueVoltam,
  beneficiosSubstituidos,
  descreverBeneficios,
  diaDoPrazo,
  montarConcessao,
  montarPrazo,
  vigentesPrimeiro,
  type FormularioCortesia,
} from './cortesias';

const cortesia = (id: string, resto: Partial<CortesiaBackoffice> = {}): CortesiaBackoffice => ({
  id, cotas: null, recursos: null, motivo: 'parceria', validoAte: null, vigente: true,
  criadoEm: '2026-12-01T00:00:00.000Z', criadoPor: 'Ana', ...resto,
});
const formulario = (resto: Partial<FormularioCortesia> = {}): FormularioCortesia => ({
  ...FORMULARIO_CORTESIA_VAZIO, prazo: { semPrazo: true, dia: '' }, ...resto,
});
const comCota = (modo: 'NUMERO' | 'ILIMITADO', valor = '') =>
  formulario({ cotas: { ...FORMULARIO_CORTESIA_VAZIO.cotas, max_secretarias: { modo, valor } } });

describe('cortesias (SAASN-257)', () => {
  it('descreve os benefícios com os rótulos da interface', () => {
    expect(
      descreverBeneficios(cortesia('a', { cotas: { max_secretarias: 4, max_questionarios: null }, recursos: { relatorios_completos: true } })),
    ).toEqual(['Secretárias: até 4', 'Questionários: ilimitado', 'Relatórios completos']);
  });

  it('põe as vigentes antes das encerradas, sem mudar a ordem entre elas', () => {
    const lista = [cortesia('1', { vigente: false }), cortesia('2'), cortesia('3', { vigente: false }), cortesia('4')];
    expect(vigentesPrimeiro(lista).map((c) => c.id)).toEqual(['2', '4', '1', '3']);
  });

  it('monta só as chaves escolhidas', () => {
    expect(montarConcessao(comCota('NUMERO', '4'), 'parceria')).toEqual({ dados: { cotas: { max_secretarias: 4 }, motivo: 'parceria' } });
    expect(montarConcessao(comCota('ILIMITADO'), 'parceria')).toEqual({ dados: { cotas: { max_secretarias: null }, motivo: 'parceria' } });
    expect(montarConcessao(formulario({ recursos: { relatorios_completos: true } }), 'parceria')).toEqual({
      dados: { recursos: { relatorios_completos: true }, motivo: 'parceria' },
    });
  });

  it('recusa cortesia vazia, quantidade em branco e prazo esquecido', () => {
    expect(montarConcessao(formulario(), 'parceria')).toEqual({ erro: 'Informe ao menos uma cota ou um recurso' });
    expect(montarConcessao(comCota('NUMERO', ''), 'parceria')).toEqual({ erro: 'Secretárias: informe a quantidade' });
    // Sem data e sem marcar "sem prazo", a cortesia ficaria para sempre por engano.
    const semData = { ...comCota('NUMERO', '4'), prazo: { semPrazo: false, dia: '' } };
    expect(montarConcessao(semData, 'parceria')).toEqual({ erro: 'Informe até quando vale, ou marque "Sem prazo"' });
  });

  it('envia o último dia e recusa o que já passou', () => {
    const ate = (dia: string) => montarConcessao({ ...comCota('NUMERO', '4'), prazo: { semPrazo: false, dia } }, 'parceria');
    expect(ate('2090-01-31')).toMatchObject({ dados: { validoAte: '2090-01-31' } });
    expect(ate('2020-01-31')).toEqual({ erro: 'A data já passou' });
  });

  it('muda o prazo, inclusive para indeterminado', () => {
    expect(montarPrazo({ semPrazo: true, dia: '' })).toEqual({ dados: { validoAte: null } });
    expect(montarPrazo({ semPrazo: false, dia: '2090-01-31' })).toEqual({ dados: { validoAte: '2090-01-31' } });
    expect(montarPrazo({ semPrazo: false, dia: '' })).toHaveProperty('erro');
  });

  it('lê o último dia no fuso de Brasília', () => {
    expect(diaDoPrazo('2027-02-01T02:59:59.000Z')).toBe('2027-01-31');
    expect(diaDoPrazo(null)).toBe('');
  });

  it('avisa quando encerrar faz uma cortesia anterior voltar a valer', () => {
    const nova = cortesia('nova', { cotas: { max_secretarias: 4 } });
    const velha = cortesia('velha', { cotas: { max_secretarias: 10, max_questionarios: 9 } });
    expect(beneficiosQueVoltam([nova, velha], nova)).toEqual(['Secretárias: até 10']);
    // A velha não era a que valia nessa chave: encerrá-la não traz nada de volta.
    expect(beneficiosQueVoltam([nova, velha], velha)).toEqual([]);
    expect(beneficiosQueVoltam([nova, { ...velha, vigente: false }], nova)).toEqual([]);
  });

  it('avisa quais cortesias vigentes a nova substitui', () => {
    const atual = cortesia('a', { cotas: { max_secretarias: 10, max_questionarios: 9 } });
    expect(beneficiosSubstituidos([atual], comCota('NUMERO', '4'))).toEqual(['Secretárias: até 10']);
    expect(beneficiosSubstituidos([{ ...atual, vigente: false }], comCota('NUMERO', '4'))).toEqual([]);
  });
});
