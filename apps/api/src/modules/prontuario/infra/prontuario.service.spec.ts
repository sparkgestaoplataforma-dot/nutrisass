import { describe, it, expect } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import * as prontuarioService from './prontuario.service';

const clinicaId = 'clinica-123';
const pacienteId = 'paciente-123';
/** Profissional da sessão (responsável pelo registro). */
const usuarioId = 'usuario-123';

const consultaVinculo = {
  where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
  select: { status: true },
};

/**
 * Simula o vínculo `ClinicaPaciente` do paciente com a clínica da sessão (null = sem
 * vínculo). Por padrão o paciente não consentiu o compartilhamento do histórico.
 */
function vinculoPaciente(status: 'ATIVO' | 'INATIVO' | null) {
  prismaMock.clinicaPaciente.findUnique.mockResolvedValue(
    status ? ({ status } as never) : null,
  );
  prismaMock.clinicaPaciente.findMany.mockResolvedValue([]);
}

/** Paciente consentiu: vínculos ATIVOS com a clínica da sessão e com outra clínica. */
function pacienteComConsentimento() {
  prismaMock.clinicaPaciente.findMany.mockResolvedValue([
    { clinicaId, status: 'ATIVO' },
    { clinicaId: 'outra-clinica', status: 'ATIVO' },
  ] as never);
}

const incluirResponsavelEOrigem = {
  usuario: { select: { id: true, nome: true } },
  clinica: { select: { nome: true } },
};

describe('Prontuario Service', () => {
  describe('Evoluções Clínicas', () => {
    it('listarEvolucoesPaciente filtra pelo clinicaId do próprio registro (paciente compartilhado)', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.evolucaoClinica.findMany.mockResolvedValue([
        { id: 'ev-1', estadoClinico: 'Bem' },
      ] as never);

      const res = await prontuarioService.listarEvolucoesPaciente(pacienteId, clinicaId);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.evolucaoClinica.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId },
        include: incluirResponsavelEOrigem,
        orderBy: { criadoEm: 'desc' },
      });
      expect(res).toEqual([{ id: 'ev-1', estadoClinico: 'Bem' }]);
    });

    it('listarEvolucoesPaciente permite ler o histórico com vínculo encerrado (INATIVO)', async () => {
      vinculoPaciente('INATIVO');
      prismaMock.evolucaoClinica.findMany.mockResolvedValue([]);

      await prontuarioService.listarEvolucoesPaciente(pacienteId, clinicaId);

      expect(prismaMock.evolucaoClinica.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId },
        include: incluirResponsavelEOrigem,
        orderBy: { criadoEm: 'desc' },
      });
    });

    it('listarEvolucoesPaciente com consentimento do paciente inclui as evoluções das outras clínicas vinculadas', async () => {
      vinculoPaciente('ATIVO');
      pacienteComConsentimento();
      prismaMock.evolucaoClinica.findMany.mockResolvedValue([]);

      await prontuarioService.listarEvolucoesPaciente(pacienteId, clinicaId);

      expect(prismaMock.evolucaoClinica.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId: { in: [clinicaId, 'outra-clinica'] } },
        include: incluirResponsavelEOrigem,
        orderBy: { criadoEm: 'desc' },
      });
    });

    it('editarEvolucaoPaciente: o consentimento não permite alterar evolução de outra clínica (404)', async () => {
      vinculoPaciente('ATIVO');
      pacienteComConsentimento();
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue(null);

      await expect(
        prontuarioService.editarEvolucaoPaciente('ev-de-outra-clinica', clinicaId, { estadoClinico: 'x' }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.findFirst).toHaveBeenCalledWith({
        where: { id: 'ev-de-outra-clinica', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.evolucaoClinica.update).not.toHaveBeenCalled();
    });

    it('listarEvolucoesPaciente lança 404 sem vínculo e não consulta registros', async () => {
      vinculoPaciente(null);

      await expect(
        prontuarioService.listarEvolucoesPaciente(pacienteId, clinicaId),
      ).rejects.toMatchObject({ statusCode: 404, message: 'Paciente não encontrado' });
      expect(prismaMock.evolucaoClinica.findMany).not.toHaveBeenCalled();
    });

    it('criarEvolucaoPaciente grava o clinicaId e o profissional da sessão e o pacienteId da rota', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.evolucaoClinica.create.mockResolvedValue({ id: 'ev-1' } as never);

      await prontuarioService.criarEvolucaoPaciente(pacienteId, clinicaId, {
        pacienteId: 'outro-paciente',
        estadoClinico: 'Estável',
        medicamentos: 'Nenhum',
      }, usuarioId);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.evolucaoClinica.create).toHaveBeenCalledWith({
        data: { estadoClinico: 'Estável', medicamentos: 'Nenhum', pacienteId, clinicaId, usuarioId },
      });
    });

    it('criarEvolucaoPaciente com vínculo INATIVO lança 404 e não grava', async () => {
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.criarEvolucaoPaciente(pacienteId, clinicaId, {
          pacienteId,
          estadoClinico: 'Estável',
        }, usuarioId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.create).not.toHaveBeenCalled();
    });

    it('editarEvolucaoPaciente busca pelo clinicaId do registro e envia apenas os campos validados', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.evolucaoClinica.update.mockResolvedValue({
        id: 'ev-1',
        estadoClinico: 'Melhor',
      } as never);

      const res = await prontuarioService.editarEvolucaoPaciente('ev-1', clinicaId, {
        estadoClinico: 'Melhor',
        outros: 'Sem queixas',
      });

      expect(prismaMock.evolucaoClinica.findFirst).toHaveBeenCalledWith({
        where: { id: 'ev-1', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.evolucaoClinica.update).toHaveBeenCalledWith({
        where: { id: 'ev-1' },
        data: { estadoClinico: 'Melhor', outros: 'Sem queixas' },
      });
      expect(res.estadoClinico).toBe('Melhor');
    });

    it('editarEvolucaoPaciente de outra clínica lança 404 e não atualiza', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue(null);

      await expect(
        prontuarioService.editarEvolucaoPaciente('ev-outra', clinicaId, { estadoClinico: 'X' }),
      ).rejects.toMatchObject({ statusCode: 404, message: 'Evolução não encontrada' });
      expect(prismaMock.evolucaoClinica.update).not.toHaveBeenCalled();
    });

    it('editarEvolucaoPaciente com vínculo INATIVO lança 404 e não atualiza', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.editarEvolucaoPaciente('ev-1', clinicaId, { estadoClinico: 'X' }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.update).not.toHaveBeenCalled();
    });

    it('excluirEvolucaoPaciente remove a evolução da própria clínica', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.evolucaoClinica.delete.mockResolvedValue({ id: 'ev-1' } as never);

      await prontuarioService.excluirEvolucaoPaciente('ev-1', clinicaId);

      expect(prismaMock.evolucaoClinica.findFirst).toHaveBeenCalledWith({
        where: { id: 'ev-1', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.evolucaoClinica.delete).toHaveBeenCalledWith({ where: { id: 'ev-1' } });
    });

    it('excluirEvolucaoPaciente com vínculo INATIVO lança 404 e não exclui', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.excluirEvolucaoPaciente('ev-1', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.delete).not.toHaveBeenCalled();
    });

    it('excluirEvolucaoPaciente de outra clínica lança 404 e não exclui', async () => {
      prismaMock.evolucaoClinica.findFirst.mockResolvedValue(null);

      await expect(
        prontuarioService.excluirEvolucaoPaciente('ev-outra', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.evolucaoClinica.delete).not.toHaveBeenCalled();
      expect(prismaMock.clinicaPaciente.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('Medidas Antropométricas', () => {
    it('listarMedidasPaciente filtra por { pacienteId, clinicaId } do próprio registro', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.medida.findMany.mockResolvedValue([{ id: 'med-1' }] as never);

      const res = await prontuarioService.listarMedidasPaciente(pacienteId, clinicaId);

      expect(prismaMock.clinicaPaciente.findUnique).toHaveBeenCalledWith(consultaVinculo);
      expect(prismaMock.medida.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId },
        include: incluirResponsavelEOrigem,
        orderBy: { data: 'desc' },
      });
      expect(res).toHaveLength(1);
    });

    it('listarMedidasPaciente permite leitura com vínculo INATIVO', async () => {
      vinculoPaciente('INATIVO');
      prismaMock.medida.findMany.mockResolvedValue([]);

      await prontuarioService.listarMedidasPaciente(pacienteId, clinicaId);

      expect(prismaMock.medida.findMany).toHaveBeenCalledWith({
        where: { pacienteId, clinicaId },
        include: incluirResponsavelEOrigem,
        orderBy: { data: 'desc' },
      });
    });

    it('listarMedidasPaciente sem vínculo lança 404 e não consulta medidas', async () => {
      vinculoPaciente(null);

      await expect(
        prontuarioService.listarMedidasPaciente(pacienteId, clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.findMany).not.toHaveBeenCalled();
    });

    it('criarMedidaPaciente converte a data e grava clinicaId e profissional da sessão', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.medida.create.mockResolvedValue({ id: 'med-1', peso: 72.5 } as never);

      const res = await prontuarioService.criarMedidaPaciente(pacienteId, clinicaId, {
        pacienteId: 'outro-paciente',
        data: '2026-06-10',
        peso: 72.5,
      }, usuarioId);

      expect(prismaMock.medida.create).toHaveBeenCalledWith({
        data: {
          peso: 72.5,
          pacienteId,
          clinicaId,
          usuarioId,
          data: new Date('2026-06-10'),
        },
      });
      expect(res.id).toBe('med-1');
    });

    it('criarMedidaPaciente persiste dobras Pollock e composição corporal', async () => {
      vinculoPaciente('ATIVO');
      prismaMock.medida.create.mockResolvedValue({
        id: 'med-comp-1',
        percentualGordura: 15.8,
      } as never);

      const res = await prontuarioService.criarMedidaPaciente(pacienteId, clinicaId, {
        pacienteId,
        data: '2026-11-17',
        peso: 80,
        protocoloComposicao: 'POLLOCK_3',
        dobraPeitoral: 12,
        dobraAbdominal: 22,
        dobraCoxa: 18,
        percentualGordura: 15.8,
        massaGordaKg: 12.6,
        massaMagraKg: 67.4,
      }, usuarioId);

      expect(prismaMock.medida.create).toHaveBeenCalledWith({
        data: {
          peso: 80,
          protocoloComposicao: 'POLLOCK_3',
          dobraPeitoral: 12,
          dobraAbdominal: 22,
          dobraCoxa: 18,
          percentualGordura: 15.8,
          massaGordaKg: 12.6,
          massaMagraKg: 67.4,
          pacienteId,
          clinicaId,
          usuarioId,
          data: new Date('2026-11-17'),
        },
      });
      expect(res.percentualGordura).toBe(15.8);
    });

    it('criarMedidaPaciente com vínculo INATIVO lança 404 e não grava', async () => {
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.criarMedidaPaciente(pacienteId, clinicaId, {
          pacienteId,
          data: '2026-06-10',
          peso: 70,
        }, usuarioId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.create).not.toHaveBeenCalled();
    });

    it('editarMedidaPaciente busca pelo clinicaId do registro e atualiza somente os campos enviados', async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.medida.update.mockResolvedValue({ id: 'med-1', peso: 71 } as never);

      const res = await prontuarioService.editarMedidaPaciente('med-1', clinicaId, { peso: 71 });

      expect(prismaMock.medida.findFirst).toHaveBeenCalledWith({
        where: { id: 'med-1', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.medida.update).toHaveBeenCalledWith({
        where: { id: 'med-1' },
        data: { peso: 71 },
      });
      expect(res.peso).toBe(71);
    });

    it('editarMedidaPaciente atualiza campos de bioimpedância e converte a data', async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.medida.update.mockResolvedValue({ id: 'med-1', aguaCorporalPct: 55.2 } as never);

      const res = await prontuarioService.editarMedidaPaciente('med-1', clinicaId, {
        data: '2026-05-15',
        protocoloComposicao: 'BIOIMPEDANCIA',
        aguaCorporalPct: 55.2,
        massaMuscularKg: 34.1,
        gorduraVisceral: 6,
      });

      expect(prismaMock.medida.update).toHaveBeenCalledWith({
        where: { id: 'med-1' },
        data: {
          protocoloComposicao: 'BIOIMPEDANCIA',
          aguaCorporalPct: 55.2,
          massaMuscularKg: 34.1,
          gorduraVisceral: 6,
          data: new Date('2026-05-15'),
        },
      });
      expect(res.aguaCorporalPct).toBe(55.2);
    });

    it('editarMedidaPaciente de outra clínica lança 404 e não atualiza', async () => {
      prismaMock.medida.findFirst.mockResolvedValue(null);

      await expect(
        prontuarioService.editarMedidaPaciente('med-outra', clinicaId, { peso: 71 }),
      ).rejects.toMatchObject({ statusCode: 404, message: 'Medida não encontrada' });
      expect(prismaMock.medida.update).not.toHaveBeenCalled();
    });

    it('editarMedidaPaciente com vínculo INATIVO lança 404 e não atualiza', async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.editarMedidaPaciente('med-1', clinicaId, { peso: 71 }),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.update).not.toHaveBeenCalled();
    });

    it('excluirMedidaPaciente remove medida da própria clínica', async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('ATIVO');
      prismaMock.medida.delete.mockResolvedValue({ id: 'med-1' } as never);

      await prontuarioService.excluirMedidaPaciente('med-1', clinicaId);

      expect(prismaMock.medida.findFirst).toHaveBeenCalledWith({
        where: { id: 'med-1', clinicaId },
        select: { pacienteId: true },
      });
      expect(prismaMock.medida.delete).toHaveBeenCalledWith({ where: { id: 'med-1' } });
    });

    it('excluirMedidaPaciente com vínculo INATIVO lança 404 e não exclui', async () => {
      prismaMock.medida.findFirst.mockResolvedValue({ pacienteId } as never);
      vinculoPaciente('INATIVO');

      await expect(
        prontuarioService.excluirMedidaPaciente('med-1', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.delete).not.toHaveBeenCalled();
    });

    it('excluirMedidaPaciente de outra clínica lança 404 e não exclui', async () => {
      prismaMock.medida.findFirst.mockResolvedValue(null);

      await expect(
        prontuarioService.excluirMedidaPaciente('med-outra', clinicaId),
      ).rejects.toMatchObject({ statusCode: 404 });
      expect(prismaMock.medida.delete).not.toHaveBeenCalled();
    });
  });
});
