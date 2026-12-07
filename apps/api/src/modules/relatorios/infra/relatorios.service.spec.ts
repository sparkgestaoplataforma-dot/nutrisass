import { describe, it, expect } from 'vitest';
import { prismaMock } from '@/shared/providers/__mocks__/prisma';
import * as relatoriosService from './relatorios.service';

describe('Relatorios Service (TDD - Clean Architecture)', () => {
  const clinicaId = 'clinica-123';

  it('gerarRelatorioAgendamentos deve consolidar total, realizados e cancelados apenas da clínica', async () => {
    // O nome do paciente vem da ficha DESTA clínica (vínculo), não da identidade global.
    const paciente = { id: 'p1', vinculos: [{ nome: 'Ana (ficha da clínica)', telefone: null }] };
    prismaMock.agendamento.findMany.mockResolvedValue([
      { id: '1', status: 'REALIZADO', paciente },
      { id: '2', status: 'CANCELADO', paciente },
      { id: '3', status: 'DESISTIU', paciente },
      { id: '4', status: 'AGENDADO', paciente },
    ] as any);

    const res = await relatoriosService.gerarRelatorioAgendamentos(clinicaId, {
      dataInicio: '2026-06-01',
      dataFim: '2026-06-30',
    });

    expect(prismaMock.agendamento.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ clinicaId }),
      }),
    );
    expect(res.agendamentos[0].paciente).toEqual({ id: 'p1', nome: 'Ana (ficha da clínica)', telefone: null });
    expect(res.resumo).toEqual({
      total: 4,
      realizados: 1,
      cancelados: 2,
    });
  });
});

