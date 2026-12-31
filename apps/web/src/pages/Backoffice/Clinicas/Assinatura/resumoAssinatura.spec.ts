import type { CortesiaBackoffice, MeusLimites } from '@nutricao/shared';
import { CATALOGO, PLUS } from './fixturesAssinatura';
import { alternarAdicional, formularioInicial, lerFormulario, trocarPlano, type FormularioAssinatura } from './formularioAssinatura';
import { estadoAtual, preverAssentos, resumirTroca, totalMensalCentavos } from './resumoAssinatura';

const contexto = { assinatura: PLUS, catalogo: CATALOGO };
const antes = estadoAtual(PLUS, CATALOGO);
const ler = (mudar: (f: FormularioAssinatura) => FormularioAssinatura) => {
  const { depois, retirados } = lerFormulario(mudar(formularioInicial(PLUS, CATALOGO)), contexto);
  return { depois: depois!, retirados };
};
const linha = (linhas: ReturnType<typeof resumirTroca>, rotulo: string) => linhas.find((l) => l.rotulo === rotulo);
/** O Intl separa o "R$" com espaço não separável. */
const semNbsp = (texto?: string) => texto?.replace(/\u00a0/g, ' ');

describe('resumo da troca (SAASN-257)', () => {
  it('soma o plano e os adicionais por quantidade', () => {
    expect(totalMensalCentavos(antes)).toBe(4280);
    const { depois } = ler((f) => ({
      ...f, adicionais: { ...f.adicionais, PROFISSIONAIS_5: { quantidade: '3', preco: '29,90' } },
    }));
    expect(totalMensalCentavos(depois)).toBe(2990 + 1290 + 3 * 2990);
  });

  it('compara antes e depois, marcando só o que muda', () => {
    const linhas = resumirTroca(antes, ler((f) => trocarPlano(f, 'PRO', contexto)).depois);
    expect(linha(linhas, 'Plano')).toEqual({ rotulo: 'Plano', antes: 'Plus', depois: 'Pro', mudou: true });
    expect(linha(linhas, 'Dia de vencimento')?.mudou).toBe(false);
    expect(linha(linhas, 'Relatórios')).toMatchObject({ depois: '—', mudou: true });
    const total = linha(linhas, 'Total mensal');
    expect([semNbsp(total?.antes), semNbsp(total?.depois)]).toEqual(['R$ 42,80', 'R$ 109,90']);
  });

  it('mostra que salvar cancela a tolerância e a saída agendada de um adicional', () => {
    const agendada = {
      ...PLUS, status: 'EM_TOLERANCIA' as const, adicionais: [{ ...PLUS.adicionais[0], removerNoFimDoCiclo: true }],
    };
    const { depois } = lerFormulario(formularioInicial(agendada, CATALOGO), { assinatura: agendada, catalogo: CATALOGO });
    const linhas = resumirTroca(estadoAtual(agendada, CATALOGO), depois!);
    expect(linha(linhas, 'Situação')).toEqual({ rotulo: 'Situação', antes: 'Em tolerância', depois: 'Ativa', mudou: true });
    expect(linha(linhas, 'Relatórios')?.antes).toContain('sai no fim do ciclo');
    expect(linha(linhas, 'Relatórios')?.mudou).toBe(true);
  });
});

describe('previsão de assentos (SAASN-257)', () => {
  const uso = (profissionais: number, limite: number | null, secretarias = 1): MeusLimites['quotas'] => ({
    max_profissionais_clinicos: { uso: profissionais, limite },
    max_secretarias: { uso: secretarias, limite: 1 },
    max_templates_plano: { uso: 0, limite: null },
    max_questionarios: { uso: 0, limite: null },
    max_alimentos_custom: { uso: 0, limite: null },
  });
  const cortesia = (id: string, maximo: number | null, vigente = true): CortesiaBackoffice => ({
    id, cotas: { max_profissionais_clinicos: maximo }, recursos: null, motivo: 'teste', validoAte: null, vigente,
    criadoEm: '2026-12-01T00:00:00.000Z', criadoPor: null,
  });
  const prever = (
    mudar: (f: FormularioAssinatura) => FormularioAssinatura,
    quotas: MeusLimites['quotas'],
    motivo: FormularioAssinatura['motivo'] = 'DECISAO_DA_PLATAFORMA',
    cortesias: CortesiaBackoffice[] = [],
  ) => preverAssentos({ antes, ...ler(mudar), catalogo: CATALOGO, cortesias, quotas, motivo });
  const para = (codigo: string) => (f: FormularioAssinatura) => trocarPlano(f, codigo, contexto);

  it('conta quantos ficam acima do limite do plano novo', () => {
    expect(prever(para('PRO'), uso(8, 10))).toEqual({
      excedentes: [{ chave: 'max_profissionais_clinicos', quantidade: 3 }], saida: 'COM_PRAZO',
    });
    expect(prever(para('PRO'), uso(5, 10)).excedentes).toEqual([]);
  });

  it('soma os pacotes por cima do plano', () => {
    const comPacote = (f: FormularioAssinatura) => alternarAdicional(f, 'PROFISSIONAIS_5', contexto);
    expect(prever(comPacote, uso(8, 10)).excedentes).toEqual([{ chave: 'max_profissionais_clinicos', quantidade: 2 }]);
  });

  it('usa a cortesia vigente mais recente, só quando ela é maior que o plano', () => {
    const excedente = (cortesias: CortesiaBackoffice[]) => prever(para('PRO'), uso(8, 10), '', cortesias).excedentes[0]?.quantidade ?? 0;
    // A API lista da mais nova para a mais antiga.
    expect(excedente([cortesia('nova', 6), cortesia('velha', 20)])).toBe(2);
    expect(excedente([cortesia('nova', 2)])).toBe(3);
    expect(excedente([cortesia('nova', null)])).toBe(0);
    expect(excedente([cortesia('encerrada', 20, false)])).toBe(3);
  });

  it('diz que saem na hora por pedido da clínica ou falta de pagamento', () => {
    expect(prever(para('PRO'), uso(8, 10), 'PEDIDO_DA_CLINICA').saida).toBe('NA_HORA');
    expect(prever(para('PRO'), uso(8, 10), 'FALTA_DE_PAGAMENTO').saida).toBe('NA_HORA');
    expect(prever(para('PRO'), uso(8, 10), '').saida).toBeNull();
  });

  it('o aumento de limite nunca tira ninguém', () => {
    expect(prever(para('PRO'), uso(8, 1), 'FALTA_DE_PAGAMENTO').saida).toBe('COM_PRAZO');
  });

  it('com o mesmo limite, o pedido da clínica só tira se ela passar a contratar menos', () => {
    // Plus e Gratuito têm o mesmo limite de assentos.
    expect(prever(para('GRATUITO'), uso(3, 1), 'PEDIDO_DA_CLINICA').saida).toBe('NA_HORA');
    expect(prever((f) => ({ ...f, adicionais: {} }), uso(3, 1), 'PEDIDO_DA_CLINICA').saida).toBe('NA_HORA');
    expect(prever((f) => ({ ...f, diaVencimento: '20' }), uso(3, 1), 'PEDIDO_DA_CLINICA').saida).toBe('COM_PRAZO');
    expect(prever((f) => ({ ...f, diaVencimento: '20' }), uso(3, 1), 'FALTA_DE_PAGAMENTO').saida).toBe('NA_HORA');
  });

  it('a saída do adicional redundante não conta como redução pedida pela clínica', () => {
    // Uso 8 com limite igual antes e depois: só o adicional sai, e quem o tira é o sistema.
    expect(prever(para('PRO'), { ...uso(8, 5), max_secretarias: { uso: 1, limite: 3 } }, 'PEDIDO_DA_CLINICA').saida).toBe('COM_PRAZO');
  });
});
