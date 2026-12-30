import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import { obterCatalogo, obterMinhaAssinatura } from './catalogo.service';

const COTAS_PLUS = {
  max_profissionais_clinicos: 3,
  max_secretarias: 2,
  max_templates_plano: null,
  max_questionarios: 10,
  max_alimentos_custom: 100,
};

function plano(codigo: string, ordemExibicao: number, extra: Record<string, unknown> = {}) {
  return {
    codigo,
    nome: codigo.charAt(0) + codigo.slice(1).toLowerCase(),
    descricao: `Plano ${codigo}`,
    precoCentavos: ordemExibicao * 9900,
    ordemExibicao,
    destaqueAncora: codigo === 'PLUS',
    cotasJson: COTAS_PLUS,
    recursosJson: { relatorios_completos: true },
    ...extra,
  };
}

function adicional(codigo: string, ativo: boolean, extra: Record<string, unknown> = {}) {
  return {
    codigo,
    nome: `Adicional ${codigo}`,
    descricao: `Descrição ${codigo}`,
    precoCentavos: 4900,
    multiplicavel: true,
    efeitoJson: { tipo: 'PACOTE_COTA', cota: 'max_secretarias', incremento: 5 },
    ativo,
    ...extra,
  };
}

describe('Catálogo Service — obterCatalogo (SAASN-236)', () => {
  let consoleError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    prismaMock.adicional.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it('deve listar só os planos ativos, na ordem de exibição, com cotas e recursos validados', async () => {
    prismaMock.plano.findMany.mockResolvedValue([
      plano('GRATUITO', 0, { recursosJson: {} }),
      plano('PLUS', 1),
    ] as never);

    const catalogo = await obterCatalogo();

    const [args] = prismaMock.plano.findMany.mock.calls[0]!;
    expect(args?.where).toEqual({ ativo: true });
    expect(args?.orderBy).toEqual([{ ordemExibicao: 'asc' }, { codigo: 'asc' }]);
    expect(catalogo.planos).toEqual([
      {
        codigo: 'GRATUITO',
        nome: 'Gratuito',
        descricao: 'Plano GRATUITO',
        precoCentavos: 0,
        ordemExibicao: 0,
        destaqueAncora: false,
        cotas: COTAS_PLUS,
        // Recurso ausente no JSON vale `false` (padrão do recursosJsonSchema).
        recursos: { relatorios_completos: false },
      },
      {
        codigo: 'PLUS',
        nome: 'Plus',
        descricao: 'Plano PLUS',
        precoCentavos: 9900,
        ordemExibicao: 1,
        destaqueAncora: true,
        cotas: COTAS_PLUS,
        recursos: { relatorios_completos: true },
      },
    ]);
  });

  it('deve listar os adicionais inativos como indisponíveis e sem preço', async () => {
    prismaMock.plano.findMany.mockResolvedValue([]);
    prismaMock.adicional.findMany.mockResolvedValue([
      adicional('PACOTE_SECRETARIAS', false),
      adicional('RELATORIOS_COMPLETOS', true, {
        multiplicavel: false,
        efeitoJson: { tipo: 'LIBERA_RECURSO', recurso: 'relatorios_completos' },
      }),
    ] as never);

    const catalogo = await obterCatalogo();

    const [args] = prismaMock.adicional.findMany.mock.calls[0]!;
    expect(args?.where).toBeUndefined();
    expect(catalogo.adicionais).toEqual([
      {
        codigo: 'PACOTE_SECRETARIAS',
        nome: 'Adicional PACOTE_SECRETARIAS',
        descricao: 'Descrição PACOTE_SECRETARIAS',
        multiplicavel: true,
        efeito: { tipo: 'PACOTE_COTA', cota: 'max_secretarias', incremento: 5 },
        disponivel: false,
        precoCentavos: null,
      },
      {
        codigo: 'RELATORIOS_COMPLETOS',
        nome: 'Adicional RELATORIOS_COMPLETOS',
        descricao: 'Descrição RELATORIOS_COMPLETOS',
        multiplicavel: false,
        efeito: { tipo: 'LIBERA_RECURSO', recurso: 'relatorios_completos' },
        disponivel: true,
        precoCentavos: 4900,
      },
    ]);
  });

  it('deve omitir do catálogo o plano com cotasJson inválido, sem derrubar a resposta', async () => {
    prismaMock.plano.findMany.mockResolvedValue([
      plano('GRATUITO', 0),
      plano('PLUS', 1, { cotasJson: { ...COTAS_PLUS, max_secretarias: -1 } }),
      plano('PRO', 2, { recursosJson: { relatorios_completos: 'sim' } }),
      plano('PREMIUM', 3, { cotasJson: { max_secretarias: 2 } }),
    ] as never);
    prismaMock.adicional.findMany.mockResolvedValue([
      adicional('PACOTE_SECRETARIAS', false),
      adicional('QUEBRADO', false, { efeitoJson: { tipo: 'DESCONHECIDO' } }),
    ] as never);

    const catalogo = await obterCatalogo();

    expect(catalogo.planos.map((p) => p.codigo)).toEqual(['GRATUITO']);
    expect(catalogo.adicionais.map((a) => a.codigo)).toEqual(['PACOTE_SECRETARIAS']);
    expect(consoleError).toHaveBeenCalledTimes(4);
    expect(consoleError.mock.calls.map((chamada: unknown[]) => String(chamada[0])).join('\n')).toMatch(
      /PLUS[\s\S]*PRO[\s\S]*PREMIUM[\s\S]*QUEBRADO/,
    );
  });

  it('deve ignorar chave desconhecida (migration mais nova que o código) sem tirar o plano da vitrine', async () => {
    prismaMock.plano.findMany.mockResolvedValue([
      plano('PLUS', 1, {
        cotasJson: { ...COTAS_PLUS, max_cota_de_amanha: 5 },
        recursosJson: { relatorios_completos: true, recurso_de_amanha: true },
      }),
    ] as never);

    const catalogo = await obterCatalogo();

    expect(catalogo.planos).toHaveLength(1);
    expect(catalogo.planos[0]!.cotas).toEqual(COTAS_PLUS);
    expect(catalogo.planos[0]!.recursos).toEqual({ relatorios_completos: true });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('não deve ler os ids nem o preço interno além dos campos da vitrine', async () => {
    prismaMock.plano.findMany.mockResolvedValue([plano('GRATUITO', 0, { id: 'uuid-do-plano' })] as never);
    prismaMock.adicional.findMany.mockResolvedValue([adicional('PACOTE_SECRETARIAS', false, { id: 'uuid-do-adicional' })] as never);

    const catalogo = await obterCatalogo();

    const texto = JSON.stringify(catalogo);
    expect(texto).not.toMatch(/uuid-do-|"id"|"ativo"|cotasJson|efeitoJson/);
    expect(prismaMock.plano.findMany.mock.calls[0]![0]?.select).not.toHaveProperty('id');
    expect(prismaMock.adicional.findMany.mock.calls[0]![0]?.select).not.toHaveProperty('id');
  });
});

describe('Catálogo Service — obterMinhaAssinatura (SAASN-236)', () => {
  const clinicaId = 'clinica-da-sessao';
  let consoleWarn: ReturnType<typeof vi.spyOn>;

  const ASSINATURA_PLUS = {
    status: 'ATIVA',
    precoContratadoCentavos: 7900,
    diaVencimento: 10,
    fimCicloAtual: new Date('2027-01-10T03:00:00.000Z'),
    toleranciaAte: null,
    plano: { codigo: 'PLUS', nome: 'Plus', precoCentavos: 9900 },
    adicionais: [
      {
        quantidade: 2,
        precoUnitarioContratadoCentavos: 2500,
        removerNoFimDoCiclo: false,
        adicional: { codigo: 'PACOTE_SECRETARIAS', nome: 'Pacote de secretárias', precoCentavos: 4900 },
      },
      {
        quantidade: 1,
        precoUnitarioContratadoCentavos: 1900,
        removerNoFimDoCiclo: true,
        adicional: { codigo: 'RELATORIOS_COMPLETOS', nome: 'Relatórios completos', precoCentavos: 2900 },
      },
    ],
  };

  beforeEach(() => {
    consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleWarn.mockRestore();
  });

  it('deve devolver a assinatura da clínica da sessão com os preços contratados, não os do catálogo', async () => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue(ASSINATURA_PLUS as never);

    const minha = await obterMinhaAssinatura(clinicaId);

    const [args] = prismaMock.assinaturaClinica.findUnique.mock.calls[0]!;
    expect(args.where).toEqual({ clinicaId });
    expect(minha).toEqual({
      status: 'ATIVA',
      plano: { codigo: 'PLUS', nome: 'Plus', precoContratadoCentavos: 7900 },
      adicionais: [
        {
          codigo: 'PACOTE_SECRETARIAS',
          nome: 'Pacote de secretárias',
          quantidade: 2,
          precoUnitarioContratadoCentavos: 2500,
          removerNoFimDoCiclo: false,
        },
        {
          codigo: 'RELATORIOS_COMPLETOS',
          nome: 'Relatórios completos',
          quantidade: 1,
          precoUnitarioContratadoCentavos: 1900,
          removerNoFimDoCiclo: true,
        },
      ],
      totalMensalCentavos: 7900 + 2 * 2500 + 1900,
      diaVencimento: 10,
      proximoVencimento: '2027-01-10T03:00:00.000Z',
      toleranciaAte: null,
    });
    expect(JSON.stringify(minha)).not.toMatch(/9900|4900|2900/);
  });

  it('deve somar o total mensal com plano e adicionais (quantidade × preço unitário contratado)', async () => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue({
      ...ASSINATURA_PLUS,
      precoContratadoCentavos: 14900,
      adicionais: [
        { ...ASSINATURA_PLUS.adicionais[0], quantidade: 3, precoUnitarioContratadoCentavos: 3000 },
        { ...ASSINATURA_PLUS.adicionais[1], quantidade: 1, precoUnitarioContratadoCentavos: 0 },
      ],
    } as never);

    const minha = await obterMinhaAssinatura(clinicaId);

    expect(minha.totalMensalCentavos).toBe(14900 + 3 * 3000);
  });

  it('deve devolver o prazo de tolerância só quando a assinatura está EM_TOLERANCIA', async () => {
    const toleranciaAte = new Date('2026-12-30T03:00:00.000Z');
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue({
      ...ASSINATURA_PLUS,
      status: 'EM_TOLERANCIA',
      toleranciaAte,
    } as never);
    expect((await obterMinhaAssinatura(clinicaId)).toleranciaAte).toBe('2026-12-30T03:00:00.000Z');

    prismaMock.assinaturaClinica.findUnique.mockResolvedValue({ ...ASSINATURA_PLUS, toleranciaAte } as never);
    expect((await obterMinhaAssinatura(clinicaId)).toleranciaAte).toBeNull();
  });

  it('deve devolver o Gratuito quando a clínica não tiver assinatura', async () => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue(null);
    prismaMock.plano.findUnique.mockResolvedValue({ codigo: 'GRATUITO', nome: 'Gratuito' } as never);

    const minha = await obterMinhaAssinatura(clinicaId);

    expect(prismaMock.plano.findUnique).toHaveBeenCalledWith({
      where: { codigo: 'GRATUITO' },
      select: { codigo: true, nome: true },
    });
    expect(minha).toEqual({
      status: 'GRATUITO',
      plano: { codigo: 'GRATUITO', nome: 'Gratuito', precoContratadoCentavos: 0 },
      adicionais: [],
      totalMensalCentavos: 0,
      diaVencimento: null,
      proximoVencimento: null,
      toleranciaAte: null,
    });
    expect(consoleWarn).toHaveBeenCalledWith(expect.stringContaining(clinicaId));
  });

  it('deve devolver o Gratuito pelo código quando nem o plano GRATUITO puder ser lido', async () => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue(null);
    prismaMock.plano.findUnique.mockResolvedValue(null);

    const minha = await obterMinhaAssinatura(clinicaId);

    expect(minha.plano).toEqual({ codigo: 'GRATUITO', nome: 'GRATUITO', precoContratadoCentavos: 0 });
    expect(minha.status).toBe('GRATUITO');
  });

  it('não deve expor os ids do gateway', async () => {
    prismaMock.assinaturaClinica.findUnique.mockResolvedValue({
      ...ASSINATURA_PLUS,
      gatewayProvedor: 'stripe',
      gatewayClienteId: 'cus_123',
      gatewayAssinaturaId: 'sub_456',
    } as never);

    const minha = await obterMinhaAssinatura(clinicaId);

    const [args] = prismaMock.assinaturaClinica.findUnique.mock.calls[0]!;
    expect(args.select).toBeDefined();
    expect(Object.keys(args.select!)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/gateway/)]),
    );
    expect(JSON.stringify(minha)).not.toMatch(/gateway|stripe|cus_123|sub_456/);
  });
});
