/**
 * Avisos do período de adaptação ao proprietário (SAASN-256, regra 05 §4): no início e a 30, 7 e
 * 1 dia do fim. Regras puras; os dias são os do calendário de Brasília.
 */

export type AvisoAdaptacao = "INICIO" | "DIAS_30" | "DIAS_7" | "DIAS_1";

/** Coluna de `PeriodoAdaptacaoClinica` que guarda quando cada aviso foi entregue. */
export const COLUNA_DO_AVISO = {
  INICIO: "avisoInicioEm",
  DIAS_30: "aviso30Em",
  DIAS_7: "aviso7Em",
  DIAS_1: "aviso1Em",
} as const satisfies Record<AvisoAdaptacao, string>;

export type AvisosEnviados = Record<(typeof COLUNA_DO_AVISO)[AvisoAdaptacao], Date | null>;

const DIA_EM_MS = 24 * 60 * 60 * 1000;

/** Número do dia em Brasília: a diferença entre dois é quantos dias os separam. */
function diaEmBrasilia(data: Date): number {
  // "en-CA" formata como AAAA-MM-DD.
  return Date.parse(data.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })) / DIA_EM_MS;
}

/** 0 no último dia, que ainda vale inteiro; negativo quando o prazo venceu. */
export function diasRestantes(agora: Date, fimEm: Date): number {
  return diaEmBrasilia(fimEm) - diaEmBrasilia(agora);
}

/** O aviso mais urgente a esta distância do fim. */
function avisoDoDia(dias: number): AvisoAdaptacao {
  return dias <= 1 ? "DIAS_1" : dias <= 7 ? "DIAS_7" : dias <= 30 ? "DIAS_30" : "INICIO";
}

/**
 * O aviso a mandar hoje, ou `null` se já foi. Só o mais urgente: depois de dias parado, o job não
 * manda os que ficaram para trás.
 */
export function avisoDevido(dias: number, enviados: AvisosEnviados): AvisoAdaptacao | null {
  const aviso = avisoDoDia(dias);
  return enviados[COLUNA_DO_AVISO[aviso]] === null ? aviso : null;
}

/**
 * Se já passou a hora do aviso de início e ele não saiu. O prazo então recomeça: o primeiro aviso é
 * sempre o de início, e ninguém perde acesso sem ele.
 */
export function perdeuOInicio(dias: number, enviados: AvisosEnviados): boolean {
  return enviados.avisoInicioEm === null && avisoDoDia(dias) !== "INICIO";
}

/**
 * Se o prazo venceu sem o aviso de 1 dia: a clínica estava suspensa, o job ficou parado ou o envio
 * falhou. O prazo então é prorrogado, para ninguém ser surpreendido pela retirada do acesso.
 */
export function perdeuAVespera(dias: number, enviados: AvisosEnviados): boolean {
  return enviados.aviso1Em === null && dias < 0;
}
