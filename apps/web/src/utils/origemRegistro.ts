/**
 * Clínica de origem de um registro do histórico clínico. Com o consentimento do
 * paciente, a API devolve também registros de outras clínicas vinculadas; eles são
 * SOMENTE LEITURA — a clínica de origem é a proprietária.
 */
export interface OrigemRegistro {
  clinicaId?: string;
  clinica?: { nome: string } | null;
}

/**
 * Indica se o registro foi criado em outra clínica (sem ações de edição/exclusão).
 * Esconder as ações é apenas UX: a API recusa (404) qualquer alteração de registro
 * de outra clínica.
 */
export function registroDeOutraClinica(registro: OrigemRegistro, clinicaIdAtiva: string | undefined): boolean {
  if (!registro.clinicaId) return false;
  return registro.clinicaId !== clinicaIdAtiva;
}

export function nomeClinicaDeOrigem(registro: OrigemRegistro): string {
  return registro.clinica?.nome ?? 'outra clínica';
}
