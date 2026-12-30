import type { StatusAssinatura } from "@nutricao/shared";

/** Assinatura com os preços contratados (*grandfathering*), nunca os do catálogo. */
export interface AssinaturaParaMrr {
  status: StatusAssinatura;
  /** `false` = clínica suspensa: não conta. */
  clinicaAtiva: boolean;
  precoContratadoCentavos: number;
  adicionais: { quantidade: number; precoUnitarioContratadoCentavos: number }[];
}

export interface Mrr {
  mrrCentavos: number;
  /** Parte do MRR em `EM_TOLERANCIA` ou `CANCELAMENTO_AGENDADO`. */
  mrrEmRiscoCentavos: number;
}

const ENTRA_NO_MRR: Readonly<Record<StatusAssinatura, "NAO" | "SIM" | "EM_RISCO">> = {
  GRATUITO: "NAO",
  ATIVA: "SIM",
  EM_TOLERANCIA: "EM_RISCO",
  CANCELAMENTO_AGENDADO: "EM_RISCO",
};

/** Receita mensal recorrente (SAASN-249). Função pura: quem chama lê o banco. */
export function calcularMrr(assinaturas: AssinaturaParaMrr[]): Mrr {
  let mrrCentavos = 0;
  let mrrEmRiscoCentavos = 0;
  for (const { status, clinicaAtiva, precoContratadoCentavos, adicionais } of assinaturas) {
    const situacao = ENTRA_NO_MRR[status];
    if (!clinicaAtiva || situacao === "NAO") continue;
    const mensal = adicionais.reduce(
      (total, a) => total + a.quantidade * a.precoUnitarioContratadoCentavos,
      precoContratadoCentavos,
    );
    mrrCentavos += mensal;
    if (situacao === "EM_RISCO") mrrEmRiscoCentavos += mensal;
  }
  return { mrrCentavos, mrrEmRiscoCentavos };
}
