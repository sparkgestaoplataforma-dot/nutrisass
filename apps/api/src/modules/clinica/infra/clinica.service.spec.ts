import { describe, it, expect, vi, beforeEach } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import * as clinicaService from './clinica.service';
import * as sessao from '@/modules/auth/application/sessao';

vi.mock('bcryptjs', () => ({ default: { hash: vi.fn().mockResolvedValue('hash') } }));

vi.mock('@/shared/providers/redis', () => ({
  redisSet: vi.fn().mockResolvedValue(undefined),
  redisDel: vi.fn().mockResolvedValue(undefined),
}));

describe('Clinica Service (TDD - Clean Architecture)', () => {
  const clinicaId = 'clinica-123';
  const userId = 'user-123';
  const sid = 'sessao-1';

  it('obterClinicaPorId deve consultar a clínica pelo clinicaId', async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, nome: 'Clínica Vida' } as never);

    const res = await clinicaService.obterClinicaPorId(clinicaId);

    expect(prismaMock.clinica.findUnique).toHaveBeenCalledWith({
      where: { id: clinicaId },
    });
    expect(res?.nome).toBe('Clínica Vida');
  });

  describe('perfil PROPRIETARIO (SAASN-200)', () => {
    beforeEach(() => {
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);
    });

    it.each(['CLINICA', 'AUTONOMO'] as const)(
      'deve gravar o criador da clínica como PROPRIETARIO no onboarding (%s)',
      async (tipo) => {
        prismaMock.usuario.findUnique.mockResolvedValue(null);
        prismaMock.usuario.create.mockResolvedValue({ id: userId } as never);
        prismaMock.clinica.create.mockResolvedValue({ id: clinicaId, tipo } as never);

        await clinicaService.realizarOnboardingClinica({
          tipo,
          clinica: { nome: 'Clínica Vida' },
          admin: { nome: 'Dona', email: 'dona@vida.com', cpf: '529.982.247-25', senha: '123456' },
        });

        expect(prismaMock.clinica.create.mock.calls[0][0].data).toMatchObject({
          tipo,
          vinculosUsuarios: { create: { usuarioId: userId, perfil: 'PROPRIETARIO', status: 'ATIVO' } },
        });
      },
    );

    it('deve recusar ir para AUTONOMO quando houver outro vínculo ativo além do proprietário (400), com a clínica bloqueada', async () => {
      prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(2);

      await expect(
        clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: 'AUTONOMO' }),
      ).rejects.toMatchObject({ statusCode: 400 });

      expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
      expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
        where: { clinicaId, status: 'ATIVO', perfil: { not: 'PROPRIETARIO' } },
      });
      expect(prismaMock.clinica.update).not.toHaveBeenCalled();
    });

    it.each([
      ['CLINICA', 'AUTONOMO'],
      ['AUTONOMO', 'CLINICA'],
    ] as const)(
      'deve manter o perfil PROPRIETARIO ao trocar o modo da clínica (%s → %s) e renovar a mesma sessão',
      async (atual, destino) => {
        prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: atual } as never);
        prismaMock.clinicaUsuario.count.mockResolvedValue(0);
        prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: 'PROPRIETARIO' } as never);
        const emitir = vi.spyOn(sessao, 'emitirSessao');

        const res = await clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: destino });

        expect(prismaMock.clinica.update).toHaveBeenCalledWith({
          where: { id: clinicaId },
          data: { tipo: destino },
        });
        expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
        expect(prismaMock.usuario.update).not.toHaveBeenCalled();
        expect(emitir).toHaveBeenCalledWith(userId, clinicaId, sid);
        expect(res).toMatchObject({ tipo: destino, perfil: 'PROPRIETARIO' });
        expect(res.tokens).toHaveProperty('accessToken');
      },
    );

    it('deve responder 400 quando a clínica já estiver no modo pedido', async () => {
      prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);

      await expect(
        clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: 'CLINICA' }),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.clinica.update).not.toHaveBeenCalled();
    });
  });
});
