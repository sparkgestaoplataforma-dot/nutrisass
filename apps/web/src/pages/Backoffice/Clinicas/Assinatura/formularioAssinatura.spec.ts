import type { AssinaturaBackoffice } from '@nutricao/shared';
import { CATALOGO, PLUS, SEM_ASSINATURA } from './fixturesAssinatura';
import { alternarAdicional, formularioInicial, lerFormulario, trocarPlano, type FormularioAssinatura } from './formularioAssinatura';

function ler(assinatura: AssinaturaBackoffice, mudar: (f: FormularioAssinatura) => FormularioAssinatura) {
  const contexto = { assinatura, catalogo: CATALOGO };
  return lerFormulario(mudar(formularioInicial(assinatura, CATALOGO)), contexto);
}
const comMotivo = (f: FormularioAssinatura): FormularioAssinatura => ({ ...f, motivo: 'CONTRATACAO' });

describe('formulário da assinatura (SAASN-257)', () => {
  it('vende o Pro para quem não tem assinatura, em centavos inteiros', () => {
    const { pedido, erros } = ler(SEM_ASSINATURA, (f) => ({
      ...comMotivo(trocarPlano(f, 'PRO', { assinatura: SEM_ASSINATURA, catalogo: CATALOGO })),
      precoPlano: '99,90',
      diaVencimento: '5',
      observacao: '  ',
    }));
    expect(erros).toEqual({});
    expect(pedido).toEqual({
      atualizadoEm: null, planoCodigo: 'PRO', precoContratadoCentavos: 9990, diaVencimento: 5, adicionais: [], motivo: 'CONTRATACAO',
    });
  });

  it('sugere o preço do catálogo no plano novo e o contratado ao voltar ao atual', () => {
    const contexto = { assinatura: PLUS, catalogo: CATALOGO };
    const pro = trocarPlano(formularioInicial(PLUS, CATALOGO), 'PRO', contexto);
    expect(pro.precoPlano).toBe('109,90');
    expect(trocarPlano(pro, 'PLUS', contexto).precoPlano).toBe('29,90');
  });

  it('não envia o preço que não mudou: vale o já contratado', () => {
    const { pedido } = ler(PLUS, (f) => comMotivo({ ...f, diaVencimento: '15' }));
    expect(pedido).toEqual({
      atualizadoEm: PLUS.atualizadoEm, planoCodigo: 'PLUS', diaVencimento: 15,
      adicionais: [{ codigo: 'RELATORIOS', quantidade: 1 }], motivo: 'CONTRATACAO',
    });
  });

  it('mantém quem já está gravado a R$ 0, mas recusa zerar um preço', () => {
    const deGraca = { ...PLUS, adicionais: [], plano: { ...PLUS.plano, precoContratadoCentavos: 0 } };
    expect(ler(deGraca, comMotivo).pedido).not.toBeNull();
    const zerado = ler(PLUS, (f) => comMotivo({ ...f, precoPlano: '0,00' }));
    expect(zerado.pedido).toBeNull();
    expect(zerado.erros.precoPlano).toContain('cortesia');
  });

  it('exige preço, vencimento de 1 a 28 e motivo', () => {
    const { erros, pedido, depois } = ler(PLUS, (f) => ({ ...f, precoPlano: '29.90', diaVencimento: '31' }));
    expect(Object.keys(erros).sort()).toEqual(['diaVencimento', 'motivo', 'precoPlano']);
    expect(pedido).toBeNull();
    expect(depois).toBeNull();
  });

  it('mostra o resultado antes de o motivo ser escolhido', () => {
    const { depois, pedido } = ler(PLUS, (f) => f);
    expect(depois?.status).toBe('ATIVA');
    expect(pedido).toBeNull();
  });

  it('volta ao Gratuito sem preço nem vencimento', () => {
    const contexto = { assinatura: PLUS, catalogo: CATALOGO };
    const { pedido, depois } = ler(PLUS, (f) => comMotivo({ ...trocarPlano(f, 'GRATUITO', contexto), adicionais: {} }));
    expect(pedido).toEqual({ atualizadoEm: PLUS.atualizadoEm, planoCodigo: 'GRATUITO', adicionais: [], motivo: 'CONTRATACAO' });
    expect(depois).toMatchObject({ status: 'GRATUITO', precoPlanoCentavos: 0, diaVencimento: null });
  });

  it('cobra vencimento do Gratuito com adicional, que é uma assinatura paga', () => {
    const contexto = { assinatura: SEM_ASSINATURA, catalogo: CATALOGO };
    const comPacote = (f: FormularioAssinatura) => comMotivo(alternarAdicional(f, 'PROFISSIONAIS_5', contexto));
    expect(ler(SEM_ASSINATURA, comPacote).erros).toHaveProperty('diaVencimento');
    const { pedido, depois } = ler(SEM_ASSINATURA, (f) => ({ ...comPacote(f), diaVencimento: '1' }));
    expect(pedido?.adicionais).toEqual([{ codigo: 'PROFISSIONAIS_5', quantidade: 1, precoUnitarioContratadoCentavos: 2990 }]);
    expect(depois?.status).toBe('ATIVA');
  });

  it('separa o adicional que o plano novo já inclui e não exige preço dele', () => {
    const contexto = { assinatura: PLUS, catalogo: CATALOGO };
    const { retirados, depois, pedido } = ler(PLUS, (f) => {
      const pro = comMotivo(trocarPlano(f, 'PRO', contexto));
      return { ...pro, adicionais: { RELATORIOS: { quantidade: '1', preco: '' } } };
    });
    expect(retirados.map((a) => a.codigo)).toEqual(['RELATORIOS']);
    expect(depois?.adicionais).toEqual([]);
    // Vai no pedido: tirá-lo da lista contaria como redução pedida pela clínica.
    expect(pedido?.adicionais).toEqual([{ codigo: 'RELATORIOS', quantidade: 1 }]);
  });

  it('pacote de assento nunca é redundante', () => {
    const contexto = { assinatura: PLUS, catalogo: CATALOGO };
    const { retirados } = ler(PLUS, (f) => alternarAdicional(trocarPlano(f, 'PRO', contexto), 'PROFISSIONAIS_5', contexto));
    expect(retirados.map((a) => a.codigo)).toEqual(['RELATORIOS']);
  });

  it('adicional fora de venda entra sem preço sugerido', () => {
    const contexto = { assinatura: SEM_ASSINATURA, catalogo: CATALOGO };
    const { erros } = ler(SEM_ASSINATURA, (f) => comMotivo({ ...alternarAdicional(f, 'MODELOS', contexto), diaVencimento: '1' }));
    expect(Object.keys(erros)).toEqual(['adicional:MODELOS']);
    expect(erros['adicional:MODELOS']).toContain('preço');
  });

  it('confere a quantidade só do adicional multiplicável', () => {
    const { erros } = ler(PLUS, (f) => comMotivo({ ...f, adicionais: { PROFISSIONAIS_5: { quantidade: '0', preco: '10,00' } } }));
    expect(erros).toHaveProperty('adicional:PROFISSIONAIS_5');
    const { pedido } = ler(PLUS, (f) => comMotivo({ ...f, adicionais: { RELATORIOS: { quantidade: '3', preco: '12,90' } } }));
    expect(pedido?.adicionais).toEqual([{ codigo: 'RELATORIOS', quantidade: 1 }]);
  });

  it('assinatura com status Gratuito abre no Gratuito, mesmo com um plano pago gravado', () => {
    const incoerente: AssinaturaBackoffice = { ...PLUS, status: 'GRATUITO', adicionais: [] };
    expect(formularioInicial(incoerente, CATALOGO)).toMatchObject({ planoCodigo: 'GRATUITO', precoPlano: '', diaVencimento: '' });
  });

  it('não descarta em silêncio um adicional que falta no catálogo carregado', () => {
    const { erros, pedido } = ler(PLUS, (f) => comMotivo({ ...f, adicionais: { NOVO: { quantidade: '1', preco: '1,00' } } }));
    expect(erros).toHaveProperty('geral');
    expect(pedido).toBeNull();
  });
});
