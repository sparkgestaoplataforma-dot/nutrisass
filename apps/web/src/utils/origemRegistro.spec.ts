import { nomeClinicaDeOrigem, registroDeOutraClinica } from './origemRegistro';

describe('origem de registros do histórico compartilhado', () => {
  const daClinicaA = { clinicaId: 'clinica-a', clinica: { nome: 'Clínica A' } };

  it('registro da clínica ativa é editável (não é de outra clínica)', () => {
    expect(registroDeOutraClinica(daClinicaA, 'clinica-a')).toBe(false);
  });

  it('registro originado em outra clínica é somente leitura', () => {
    expect(registroDeOutraClinica(daClinicaA, 'clinica-b')).toBe(true);
  });

  it('sem clínica ativa conhecida, trata como de outra clínica (não oferece edição)', () => {
    expect(registroDeOutraClinica(daClinicaA, undefined)).toBe(true);
  });

  it('registro sem clinicaId (formato antigo) não é bloqueado no cliente; a API decide', () => {
    expect(registroDeOutraClinica({}, 'clinica-b')).toBe(false);
  });

  it('nome da clínica de origem, com texto padrão quando ausente', () => {
    expect(nomeClinicaDeOrigem(daClinicaA)).toBe('Clínica A');
    expect(nomeClinicaDeOrigem({ clinicaId: 'x' })).toBe('outra clínica');
  });
});
