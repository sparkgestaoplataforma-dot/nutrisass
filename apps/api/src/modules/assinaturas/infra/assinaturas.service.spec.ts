import { describe, it, expect } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import type { Prisma } from '@/shared/providers/prisma';
import { criarAssinaturaPadrao } from './assinaturas.service';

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
