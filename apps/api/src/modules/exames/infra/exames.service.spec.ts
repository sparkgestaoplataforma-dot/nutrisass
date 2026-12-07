import { describe, it, expect } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import * as examesService from './exames.service';

const clinicaId = 'clinica-123';
const pacienteId = 'paciente-123';
/** Profissional da sessão (responsável pelo registro). */
const usuarioId = 'usuario-123';

const consultaVinculo = {
  where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
  select: { status: true },
};

const includeItens = { itens: { include: { exameBase: true } } };

function vinculoPaciente(status: 'ATIVO' | 'INATIVO' | null) {
  prismaMock.clinicaPaciente.findUnique.mockResolvedValue(
    status ? ({ status } as never) : null,
  );
  prismaMock.assinaturaTermo.findFirst.mockResolvedValue(null); // sem aceite do termo de compartilhamento
}

describe('Exames Service', () => {
  describe('Exames Base', () => {
    it('listarExamesBase deve filtrar por clinicaId e busca sem acento', async () => {
      prismaMock.exameBase.findMany.mockResolvedValue([
        { id: '1', nome: 'Ácido Úrico', codigo: 'AU01', isBase: true },
        { id: '2', nome: 'Glicemia de Jejum', codigo: 'GJ01', isBase: true },
      ] as never);

      const res = await examesService.listarExamesBase(clinicaId, {
        tipo: 'base',
        search: 'acido',
        page: 1,
        limit: 20,
      });

      expect(prismaMock.exameBase.findMany).toHaveBeenCalledWith({
        where: { clinicaId, ativo: true, isBase: true },
        orderBy: { nome: 'asc' },
      });
      expect(res.data).toHaveLength(1);
      expect(res.data[0].nome).toBe('Ácido Úrico');
    });

    it('criarExameBase grava clinicaId da sessão e isBase=false', async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue(null);
      prismaMock.exameBase.create.mockResolvedValue({ id: 'ex-new' } as never);

      await examesService.criarExameBase(clinicaId, { codigo: 'HB01', nome: 'Hemoglobina' });

      expect(prismaMock.exameBase.findFirst).toHaveBeenCalledWith({
        where: { clinicaId, codigo: 'HB01' },
      });
      expect(prismaMock.exameBase.create).toHaveBeenCalledWith({
        data: { codigo: 'HB01', nome: 'Hemoglobina', clinicaId, isBase: false },
      });
    });

    it('editarExameBase deve bloquear edição de exame base padrão (403)', async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({
        id: 'ex-1',
        clinicaId,
        isBase: true,
      } as never);

      await expect(
        examesService.editarExameBase('ex-1', clinicaId, { nome: 'Alterado' }),
      ).rejects.toMatchObject({ statusCode: 403 });
      expect(prismaMock.exameBase.update).not.toHaveBeenCalled();
    });

    it('editarExameBase repassa somente os campos validados pelo schema de edição', async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue({
        id: 'ex-1',
        clinicaId,
        isBase: false,
      } as never);
      prismaMock.exameBase.update.mockResolvedValue({ id: 'ex-1' } as never);

      await examesService.editarExameBase('ex-1', clinicaId, { nome: 'Alterado', unidade: 'mg/dL' });

      expect(prismaMock.exameBase.findFirst).toHaveBeenCalledWith({
        where: { id: 'ex-1', clinicaId, ativo: true },
      });
      expect(prismaMock.exameBase.update).toHaveBeenCalledWith({
        where: { id: 'ex-1' },
        data: { nome: 'Alterado', unidade: 'mg/dL' },
      });
    });

    it('editarExameBase de outra clínica lança 404', async () => {
      prismaMock.exameBase.findFirst.mockResolvedValue(null);

      await expect(
        examesService.editarExameBase('ex-outra', clinicaId, { nome: 'X' }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.exameBase.update).not.toHaveBeenCalled();
    });
  });

  describe('Solicitações e Resultados', () => {
    it('listarSolicitacoesPaciente filtra pelo clinicaId da solicitação (paciente compartilhado)', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.solicitacaoExame.findMany.mockResolvedValue([{ id: 'sol-1' }] as never);

      const res = await examesService.listarSolicitacoesPaciente(pacienteId, clinicaId);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.solicitacaoExame.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId },
        include: { usuario: { select: { id: true, nome: true } }, clinica: { select: { nome: true } }, ...includeItens },
        orderBy: { dataSolicitada: 'desc' },
      });
      expect(res).toEqual([{ id: 'sol-1' }]);
    });

    it('listarSolicitacoesPaciente permite leitura com vínculo INATIVO', async () => {
      vinculoPaciente('INATIVO');
      prismaMock.solicitacaoExame.findMany.mockResolvedValue([]);

      await examesService.listarSolicitacoesPaciente(pacienteId, clinicaId);

      expect(prismaMock.solicitacaoExame.findMany).toHaveBeenCalledTimes(1);
    });

    it('listarSolicitacoesPaciente sem vínculo lança 404 e não consulta solicitações', async () => {
      vinculoPaciente(null);

      await expect(
        examesService.listarSolicitacoesPaciente(pacienteId, clinicaId),
      ).rejects.toMatchObject({ statusCode: 404, message: 'Paciente não encontrado' });
      expect(prismaMock.solicitacaoExame.findMany).not.toHaveBeenCalled();
    });

    it('solicitarExamePaciente valida exames da mesma clínica e grava clinicaId', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.exameBase.count.mockResolvedValue(2);
      prismaMock.solicitacaoExame.create.mockResolvedValue({ id: 'sol-1' } as never);

      const res = await examesService.solicitarExamePaciente(
        pacienteId,
        clinicaId,
        ['ex-1', 'ex-2', 'ex-1'],
        usuarioId,
      );

      expect(prismaMock.exameBase.count).toHaveBeenCalledWith({
        where: { id: { in: ['ex-1', 'ex-2'] }, clinicaId },
      });
      expect(prismaMock.solicitacaoExame.create).toHaveBeenCalledWith({
        data: {
          pacienteId,
          clinicaId,
          usuarioId,
          itens: { create: [{ exameBaseId: 'ex-1' }, { exameBaseId: 'ex-2' }] },
        },
        include: includeItens,
      });
      expect(res.id).toBe('sol-1');
    });

    it('solicitarExamePaciente com vínculo INATIVO lança 404 e não grava', async () => {
      vinculoPaciente('INATIVO');

      await expect(
        examesService.solicitarExamePaciente(pacienteId, clinicaId, ['ex-1'], usuarioId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.exameBase.count).not.toHaveBeenCalled();
      expect(prismaMock.solicitacaoExame.create).not.toHaveBeenCalled();
    });

    it('lancarExameExternoPaciente grava clinicaId da sessão e data do resultado', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.exameBase.count.mockResolvedValue(1);
      prismaMock.solicitacaoExame.create.mockResolvedValue({ id: 'sol-ext' } as never);

      await examesService.lancarExameExternoPaciente(pacienteId, clinicaId, {
        dataResultado: '2026-06-01',
        itens: [{ exameBaseId: 'ex-1', resultado: '95' }],
      }, usuarioId);

      const data = new Date('2026-06-01');
      expect(prismaMock.solicitacaoExame.create).toHaveBeenCalledWith({
        data: {
          pacienteId,
          clinicaId,
          usuarioId,
          dataSolicitada: data,
          itens: { create: [{ exameBaseId: 'ex-1', resultado: '95', dataResultado: data }] },
        },
        include: includeItens,
      });
    });

    it('lancarExameExternoPaciente com vínculo INATIVO lança 404 e não grava', async () => {
      vinculoPaciente('INATIVO');

      await expect(
        examesService.lancarExameExternoPaciente(pacienteId, clinicaId, {
          dataResultado: '2026-06-01',
          itens: [{ exameBaseId: 'ex-1', resultado: '95' }],
        }, usuarioId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.create).not.toHaveBeenCalled();
    });

    it('registrarResultadoExame busca o item pelo clinicaId da solicitação', async () => {
      prismaMock.solicitacaoExameItem.findFirst.mockResolvedValue({
        solicitacao: { pacienteId },
      } as never);
      vinculoPaciente('ATIVO');
      prismaMock.solicitacaoExameItem.update.mockResolvedValue({
        id: 'item-1',
        resultado: '92',
      } as never);

      const res = await examesService.registrarResultadoExame(clinicaId, {
        itemId: 'item-1',
        dataResultado: '2026-06-15',
        resultado: '92',
      });

      expect(prismaMock.solicitacaoExameItem.findFirst).toHaveBeenCalledWith({
        where: { id: 'item-1', solicitacao: { clinicaId } },
        select: { solicitacao: { select: { pacienteId: true } } },
      });
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.solicitacaoExameItem.update).toHaveBeenCalledWith({
        where: { id: 'item-1' },
        data: { dataResultado: new Date('2026-06-15'), resultado: '92' },
        include: { exameBase: true },
      });
      expect(res.resultado).toBe('92');
    });

    it('registrarResultadoExame com vínculo INATIVO lança 404 e não atualiza', async () => {
      prismaMock.solicitacaoExameItem.findFirst.mockResolvedValue({
        solicitacao: { pacienteId },
      } as never);
      vinculoPaciente('INATIVO');

      await expect(
        examesService.registrarResultadoExame(clinicaId, {
          itemId: 'item-1',
          dataResultado: '2026-06-15',
          resultado: '92',
        }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExameItem.update).not.toHaveBeenCalled();
    });

    it('excluirSolicitacaoExame remove solicitação da própria clínica', async () => {
      prismaMock.solicitacaoExame.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.solicitacaoExame.delete.mockResolvedValue({ id: 'sol-1' } as never);

      await examesService.excluirSolicitacaoExame('sol-1', clinicaId);

      expect(prismaMock.solicitacaoExame.findFirst).toHaveBeenCalledWith({
        where: { id: 'sol-1', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.solicitacaoExame.delete).toHaveBeenCalledWith({ where: { id: 'sol-1' } });
    });

    it('excluirSolicitacaoExame de outra clínica lança 404 e não exclui', async () => {
      prismaMock.solicitacaoExame.findFirst.mockResolvedValue(null);

      await expect(
        examesService.excluirSolicitacaoExame('sol-outra', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.delete).not.toHaveBeenCalled();
    });

    it('excluirSolicitacaoExame com vínculo INATIVO lança 404 e não exclui', async () => {
      prismaMock.solicitacaoExame.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('INATIVO');

      await expect(
        examesService.excluirSolicitacaoExame('sol-1', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.solicitacaoExame.delete).not.toHaveBeenCalled();
    });
  });
});
