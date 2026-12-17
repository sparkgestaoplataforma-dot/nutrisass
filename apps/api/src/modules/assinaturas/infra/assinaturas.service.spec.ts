import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LimitesClinica } from '@nutricao/shared';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import type { Prisma } from '@/shared/providers/prisma';
import { criarAssinaturaPadrao, obterMeusLimites } from './assinaturas.service';
import { obterEntitlements } from './entitlements.service';

vi.mock('./entitlements.service', () => ({ obterEntitlements: vi.fn() }));

describe('Assinaturas Service — criarAssinaturaPadrao (SAASN-206)', () => {
  const clinicaId = 'clinica-123';
  const tx = prismaMock as unknown as Prisma.TransactionClient;

  it('deve criar a assinatura GRATUITO com o plano GRATUITO do catálogo e preço contratado 0', async () => {
    prismaMock.plano.findUnique.mockResolvedValue({ id: 'plano-gratuito' } as never);
    prismaMock.assinaturaClinica.create.mockResolvedValue({ id: 'assinatura-1' } as never);

    await criarAssinaturaPadrao(tx, clinicaId);

    expect(prismaMock.plano.findUnique).toHaveBeenCalledWith({
      where: { codigo: 'GRATUITO' },
      select: { id: true },
    });
    expect(prismaMock.assinaturaClinica.create).toHaveBeenCalledWith({
      data: {
        clinicaId,
        planoId: 'plano-gratuito',
        status: 'GRATUITO',
        precoContratadoCentavos: 0,
      },
    });
  });

  it('criarAssinaturaPadrao deve falhar com erro claro se o plano GRATUITO não existir', async () => {
    prismaMock.plano.findUnique.mockResolvedValue(null);

    await expect(criarAssinaturaPadrao(tx, clinicaId)).rejects.toThrow(
      /plano GRATUITO não encontrado/i,
    );
    expect(prismaMock.assinaturaClinica.create).not.toHaveBeenCalled();
  });
});

describe('Assinaturas Service — obterMeusLimites (SAASN-209)', () => {
  const clinicaId = 'clinica-da-sessao';

  const LIMITES_PLUS: LimitesClinica = {
    status: 'ATIVA',
    planoCodigo: 'PLUS',
    cotas: {
      max_profissionais_clinicos: 3,
      max_secretarias: 2,
      max_templates_plano: null,
      max_questionarios: 10,
      max_alimentos_custom: 100,
    },
    recursos: { relatorios_completos: true },
    toleranciaAte: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(obterEntitlements).mockResolvedValue(LIMITES_PLUS);
    prismaMock.plano.findUnique.mockResolvedValue({ codigo: 'PLUS', nome: 'Plus' } as never);
    prismaMock.clinicaUsuario.count.mockImplementation((async (args: { where: { perfil: unknown } }) =>
      args.where.perfil === 'SECRETARIA' ? 1 : 2) as never);
    prismaMock.planoAlimentar.count.mockResolvedValue(7);
    prismaMock.questionario.count.mockResolvedValue(4);
    prismaMock.alimento.count.mockResolvedValue(0);
  });

  it('deve retornar limites e uso da clínica da sessão', async () => {
    const resultado = await obterMeusLimites(clinicaId);

    expect(resultado).toEqual({
      status: 'ATIVA',
      plano: { codigo: 'PLUS', nome: 'Plus' },
      toleranciaAte: null,
      quotas: {
        max_profissionais_clinicos: { limite: 3, uso: 2 },
        max_secretarias: { limite: 2, uso: 1 },
        max_templates_plano: { limite: null, uso: 7 },
        max_questionarios: { limite: 10, uso: 4 },
        max_alimentos_custom: { limite: 100, uso: 0 },
      },
      features: { relatorios_completos: true },
    });
  });

  it('não deve vazar dados de outra clínica: limites e contagens usam só a clínica recebida', async () => {
    await obterMeusLimites(clinicaId);

    expect(obterEntitlements).toHaveBeenCalledWith(clinicaId);
    const contagens = [
      ...prismaMock.clinicaUsuario.count.mock.calls,
      ...prismaMock.planoAlimentar.count.mock.calls,
      ...prismaMock.questionario.count.mock.calls,
      ...prismaMock.alimento.count.mock.calls,
    ];
    expect(contagens).toHaveLength(5);
    for (const [args] of contagens) {
      expect(args?.where?.clinicaId).toBe(clinicaId);
    }
  });

  it('não deve conter campos de preço ou gateway na resposta', async () => {
    // Mesmo que a linha do plano viesse completa, só o nome entra na resposta.
    prismaMock.plano.findUnique.mockResolvedValue({
      id: 'plano-plus',
      codigo: 'PLUS',
      nome: 'Plus',
      precoCentavos: 4990,
      gatewayPriceId: 'price_123',
    } as never);

    const resultado = await obterMeusLimites(clinicaId);

    expect(prismaMock.plano.findUnique).toHaveBeenCalledWith({
      where: { codigo: 'PLUS' },
      select: { codigo: true, nome: true },
    });
    expect(JSON.stringify(resultado)).not.toMatch(/preco|price|gateway|centavos|plano-plus/i);
  });

  it('deve repassar o status e o fim da tolerância da assinatura', async () => {
    vi.mocked(obterEntitlements).mockResolvedValue({
      ...LIMITES_PLUS,
      status: 'EM_TOLERANCIA',
      toleranciaAte: '2026-12-31T00:00:00.000Z',
    });

    const resultado = await obterMeusLimites(clinicaId);

    expect(resultado.status).toBe('EM_TOLERANCIA');
    expect(resultado.toleranciaAte).toBe('2026-12-31T00:00:00.000Z');
  });

  it('deve usar o código como nome quando o plano não estiver no catálogo', async () => {
    vi.mocked(obterEntitlements).mockResolvedValue({ ...LIMITES_PLUS, planoCodigo: 'GRATUITO' });
    prismaMock.plano.findUnique.mockResolvedValue(null);

    const resultado = await obterMeusLimites(clinicaId);

    expect(resultado.plano).toEqual({ codigo: 'GRATUITO', nome: 'GRATUITO' });
  });

  it('deve devolver só as cotas e os recursos conhecidos, com recurso ausente desligado', async () => {
    vi.mocked(obterEntitlements).mockResolvedValue({
      ...LIMITES_PLUS,
      cotas: { ...LIMITES_PLUS.cotas, chave_antiga: 5 } as never,
      recursos: { outro_recurso: true } as never,
    });

    const resultado = await obterMeusLimites(clinicaId);

    expect(Object.keys(resultado.quotas).sort()).toEqual([
      'max_alimentos_custom',
      'max_profissionais_clinicos',
      'max_questionarios',
      'max_secretarias',
      'max_templates_plano',
    ]);
    expect(resultado.features).toEqual({ relatorios_completos: false });
  });
});
