import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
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
      prismaMock.plano.findUnique.mockResolvedValue({ id: 'plano-gratuito' } as never);
      // Vínculo do ator relido depois da trava (SAASN-214).
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil: 'PROPRIETARIO', status: 'ATIVO', clinica: { ativa: true } } as never);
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

  describe('perfil do ator relido depois da trava da clínica (SAASN-214)', () => {
    const vinculoDoAtor = (perfil: string, status = 'ATIVO') =>
      prismaMock.clinicaUsuario.findUnique.mockResolvedValue({ perfil, status, clinica: { ativa: true } } as never);

    beforeEach(() => {
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);
      prismaMock.clinica.findUnique.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);
      prismaMock.clinicaUsuario.count.mockResolvedValue(0);
    });

    /** O vínculo do ator foi relido pela clínica da sessão, depois de `comTravaDaClinica`. */
    function vinculoRelidoDepoisDaTrava() {
      expect(prismaMock.clinicaUsuario.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { clinicaId_usuarioId: { clinicaId, usuarioId: userId } } }),
      );
      expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
        prismaMock.clinicaUsuario.findUnique.mock.invocationCallOrder[0],
      );
    }

    it.each([
      ['já rebaixado a ADMIN', 'ADMIN', 'ATIVO'],
      ['com o vínculo INATIVO', 'PROPRIETARIO', 'INATIVO'],
    ])('deve retornar 403 quando o antigo dono, %s depois da trava, trocar o modo da clínica', async (_caso, perfil, status) => {
      vinculoDoAtor(perfil, status);

      await expect(
        clinicaService.alterarModoClinica({ clinicaId, userId, sid, tipo: 'AUTONOMO' }),
      ).rejects.toMatchObject({ statusCode: 403 });

      vinculoRelidoDepoisDaTrava();
      expect(prismaMock.clinica.update).not.toHaveBeenCalled();
    });

    it.each([
      ['já rebaixado a ADMIN', 'ADMIN', 'ATIVO'],
      ['com o vínculo INATIVO', 'PROPRIETARIO', 'INATIVO'],
    ])('deve retornar 403 quando o antigo dono, %s depois da trava, editar os dados da clínica', async (_caso, perfil, status) => {
      vinculoDoAtor(perfil, status);

      await expect(
        clinicaService.atualizarDadosClinica(clinicaId, userId, { nome: 'Outra' }),
      ).rejects.toMatchObject({ statusCode: 403 });

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      vinculoRelidoDepoisDaTrava();
      expect(prismaMock.clinica.update).not.toHaveBeenCalled();
    });

    it('deve permitir ao PROPRIETARIO editar os dados da clínica com ela travada (CNPJ vazio vira null)', async () => {
      vinculoDoAtor('PROPRIETARIO');
      prismaMock.clinica.update.mockResolvedValue({ id: clinicaId, nome: 'Nova' } as never);

      const res = await clinicaService.atualizarDadosClinica(clinicaId, userId, { nome: 'Nova', cnpj: '' });

      vinculoRelidoDepoisDaTrava();
      expect(prismaMock.clinica.update).toHaveBeenCalledWith({
        where: { id: clinicaId },
        data: { nome: 'Nova', cnpj: null },
      });
      expect(res).toMatchObject({ nome: 'Nova' });
    });
  });

  describe('assinatura GRATUITO da clínica nova (SAASN-206)', () => {
    const onboarding = {
      tipo: 'CLINICA' as const,
      clinica: { nome: 'Clínica Vida' },
      admin: { nome: 'Dona', email: 'dona@vida.com', cpf: '529.982.247-25', senha: '123456' },
    };
    let transacaoDesfeita: boolean;

    beforeEach(() => {
      transacaoDesfeita = false;
      // Uma falha dentro do callback que escapa do $transaction faz o Prisma desfazer tudo.
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) => {
        try {
          return await fn(prismaMock);
        } catch (err) {
          transacaoDesfeita = true;
          throw err;
        }
      }) as never);
      prismaMock.usuario.findUnique.mockResolvedValue(null);
      prismaMock.usuario.create.mockResolvedValue({ id: userId } as never);
      prismaMock.clinica.create.mockResolvedValue({ id: clinicaId, tipo: 'CLINICA' } as never);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('deve criar a assinatura GRATUITO no onboarding', async () => {
      prismaMock.plano.findUnique.mockResolvedValue({ id: 'plano-gratuito' } as never);
      prismaMock.assinaturaClinica.create.mockResolvedValue({ id: 'assinatura-1' } as never);
      vi.spyOn(sessao, 'emitirSessao').mockResolvedValue({ accessToken: 'a', refreshToken: 'r' });

      await clinicaService.realizarOnboardingClinica(onboarding);

      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(prismaMock.assinaturaClinica.create).toHaveBeenCalledWith({
        data: { clinicaId, planoId: 'plano-gratuito', status: 'GRATUITO', precoContratadoCentavos: 0 },
      });
      expect(transacaoDesfeita).toBe(false);
    });

    it('deve desfazer clínica e vínculo se a criação da assinatura falhar (transação única)', async () => {
      prismaMock.plano.findUnique.mockResolvedValue({ id: 'plano-gratuito' } as never);
      prismaMock.assinaturaClinica.create.mockRejectedValue(new Error('falha ao gravar a assinatura'));
      const emitir = vi.spyOn(sessao, 'emitirSessao');

      await expect(clinicaService.realizarOnboardingClinica(onboarding)).rejects.toThrow(
        'falha ao gravar a assinatura',
      );

      // Clínica, vínculo PROPRIETARIO e assinatura estão no mesmo $transaction, que foi desfeito.
      expect(prismaMock.$transaction).toHaveBeenCalledOnce();
      expect(prismaMock.clinica.create).toHaveBeenCalledOnce();
      expect(transacaoDesfeita).toBe(true);
      expect(emitir).not.toHaveBeenCalled();
    });

    it('deve desfazer a clínica e não abrir sessão quando o plano GRATUITO não existir', async () => {
      prismaMock.plano.findUnique.mockResolvedValue(null);
      const emitir = vi.spyOn(sessao, 'emitirSessao');

      await expect(clinicaService.realizarOnboardingClinica(onboarding)).rejects.toThrow(
        /plano GRATUITO não encontrado/i,
      );
      expect(transacaoDesfeita).toBe(true);
      expect(prismaMock.assinaturaClinica.create).not.toHaveBeenCalled();
      expect(emitir).not.toHaveBeenCalled();
    });
  });

  describe('transferência de propriedade (SAASN-202)', () => {
    const donoId = 'dono-1';
    const destinoId = 'destino-1';
    type Vinculo = { perfil: string; status: 'ATIVO' | 'INATIVO' };
    type ChaveVinculo = { where: { clinicaId_usuarioId: { clinicaId: string; usuarioId: string } } };

    /**
     * Vínculos `ClinicaUsuario` da clínica em memória. O `update` aplica o índice único
     * parcial `clinica_usuario_um_proprietario`: um segundo PROPRIETARIO na mesma clínica
     * falha como no Postgres (P2002).
     */
    function vinculosDaClinica(iniciais: Record<string, Vinculo>) {
      const vinculos = new Map(Object.entries(iniciais).map(([id, v]) => [id, { ...v }]));
      const doOutroLado = (args: ChaveVinculo) => {
        expect(args.where.clinicaId_usuarioId.clinicaId).toBe(clinicaId);
        return args.where.clinicaId_usuarioId.usuarioId;
      };

      prismaMock.clinicaUsuario.findUnique.mockImplementation((async (args: ChaveVinculo) => {
        const vinculo = vinculos.get(doOutroLado(args));
        return vinculo ? { ...vinculo, clinica: { ativa: true } } : null;
      }) as never);

      // Leitura do dono atual (`transferirPropriedadeNaTransacao`, SAASN-251).
      prismaMock.clinicaUsuario.findFirst.mockImplementation((async (args: unknown) => {
        expect(args).toMatchObject({ where: { clinicaId, perfil: 'PROPRIETARIO' } });
        const dono = [...vinculos].find(([, v]) => v.perfil === 'PROPRIETARIO');
        return dono ? { usuarioId: dono[0] } : null;
      }) as never);

      prismaMock.clinicaUsuario.update.mockImplementation((async (
        args: ChaveVinculo & { data: { perfil: string } },
      ) => {
        const usuarioId = doOutroLado(args);
        const outroDono = [...vinculos].some(
          ([id, v]) => id !== usuarioId && v.perfil === 'PROPRIETARIO',
        );
        if (args.data.perfil === 'PROPRIETARIO' && outroDono) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        vinculos.get(usuarioId)!.perfil = args.data.perfil;
        return { ...vinculos.get(usuarioId) };
      }) as never);

      return {
        perfil: (id: string) => vinculos.get(id)?.perfil,
        proprietarios: () => [...vinculos.values()].filter((v) => v.perfil === 'PROPRIETARIO').length,
      };
    }

    beforeEach(() => {
      prismaMock.$transaction.mockImplementation((async (fn: (tx: typeof prismaMock) => unknown) =>
        fn(prismaMock)) as never);
    });

    it.each(['ADMIN', 'NUTRICIONISTA'])(
      'deve transferir a propriedade e rebaixar o antigo dono a ADMIN na mesma transação (destino %s)',
      async (perfilDestino) => {
        const clinica = vinculosDaClinica({
          [donoId]: { perfil: 'PROPRIETARIO', status: 'ATIVO' },
          [destinoId]: { perfil: perfilDestino, status: 'ATIVO' },
        });

        const res = await clinicaService.transferirPropriedade(clinicaId, donoId, destinoId);

        expect(prismaMock.$transaction).toHaveBeenCalledOnce();
        expect(prismaMock.$queryRaw).toHaveBeenCalledOnce();
        // A clínica é travada antes de ler os vínculos.
        expect(prismaMock.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
          prismaMock.clinicaUsuario.findUnique.mock.invocationCallOrder[0],
        );
        expect(clinica.perfil(destinoId)).toBe('PROPRIETARIO');
        expect(clinica.perfil(donoId)).toBe('ADMIN');
        expect(res).toEqual({ proprietarioId: destinoId, perfil: 'ADMIN' });
      },
    );

    it('deve manter exatamente um PROPRIETARIO na clínica após a transferência', async () => {
      const clinica = vinculosDaClinica({
        [donoId]: { perfil: 'PROPRIETARIO', status: 'ATIVO' },
        [destinoId]: { perfil: 'NUTRICIONISTA', status: 'ATIVO' },
        'outro-1': { perfil: 'ADMIN', status: 'ATIVO' },
      });

      await clinicaService.transferirPropriedade(clinicaId, donoId, destinoId);
      expect(clinica.proprietarios()).toBe(1);

      // Segunda transferência do antigo dono (ex.: requisição concorrente que esperou a
      // trava): ele já é ADMIN, então nada muda.
      await expect(
        clinicaService.transferirPropriedade(clinicaId, donoId, 'outro-1'),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(clinica.proprietarios()).toBe(1);
      expect(clinica.perfil('outro-1')).toBe('ADMIN');
    });

    it.each([
      ['sem vínculo com a clínica', undefined],
      ['com vínculo INATIVO', { perfil: 'NUTRICIONISTA', status: 'INATIVO' } as Vinculo],
    ])('deve retornar 404 quando o destino estiver %s', async (_caso, vinculoDestino) => {
      const clinica = vinculosDaClinica({
        [donoId]: { perfil: 'PROPRIETARIO', status: 'ATIVO' },
        ...(vinculoDestino && { [destinoId]: vinculoDestino }),
      });

      await expect(
        clinicaService.transferirPropriedade(clinicaId, donoId, destinoId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
      expect(clinica.perfil(donoId)).toBe('PROPRIETARIO');
    });

    it('deve retornar 400 quando o destino for SECRETARIA', async () => {
      vinculosDaClinica({
        [donoId]: { perfil: 'PROPRIETARIO', status: 'ATIVO' },
        [destinoId]: { perfil: 'SECRETARIA', status: 'ATIVO' },
      });

      await expect(
        clinicaService.transferirPropriedade(clinicaId, donoId, destinoId),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });

    it('deve retornar 400 quando o destino for o próprio proprietário, sem abrir transação', async () => {
      await expect(
        clinicaService.transferirPropriedade(clinicaId, donoId, donoId),
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(prismaMock.$transaction).not.toHaveBeenCalled();
      expect(prismaMock.clinicaUsuario.update).not.toHaveBeenCalled();
    });
  });
});
