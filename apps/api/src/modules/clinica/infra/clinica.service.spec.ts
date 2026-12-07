import { describe, it, expect, vi } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import * as clinicaService from './clinica.service';
import * as sessao from '@/modules/auth/application/sessao';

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

  it('alterarModoClinica deve bloquear migração para AUTONOMO se houver mais de 1 vínculo ATIVO', async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);
    prismaMock.clinicaUsuario.count.mockResolvedValue(3);

    await expect(
      clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: 'AUTONOMO' }),
    ).rejects.toMatchObject({ statusCode: 400 });

    expect(prismaMock.clinicaUsuario.count).toHaveBeenCalledWith({
      where: { clinicaId, status: 'ATIVO' },
    });
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('alterarModoClinica grava o novo perfil no vínculo da clínica (não na identidade global) e renova a mesma sessão', async () => {
    prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);
    prismaMock.clinicaUsuario.count.mockResolvedValue(1);
    prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
      fn(prismaMock)) as never);
    const emitir = vi.spyOn(sessao, 'emitirSessao');

    const res = await clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: 'AUTONOMO' });

    expect(prismaMock.clinica.update).toHaveBeenCalledWith({
      where: { id: clinicaId },
      data: { tipo: 'AUTONOMO' },
    });
    expect(prismaMock.clinicaUsuario.update).toHaveBeenCalledWith({
      where: { clinicaId_usuarioId: { clinicaId, usuarioId: userId } },
      data: { perfil: 'NUTRICIONISTA' },
    });
    expect(prismaMock.usuario.update).not.toHaveBeenCalled();
    expect(emitir).toHaveBeenCalledWith(userId, clinicaId, sid);
    expect(res).toMatchObject({ tipo: 'AUTONOMO', perfil: 'NUTRICIONISTA' });
    expect(res.tokens).toHaveProperty('accessToken');
  });
});
