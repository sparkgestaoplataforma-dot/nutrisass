import { CHAVES_COTA, Perfil, type CotasClinica } from "@nutricao/shared";

/**
 * Quem sai e quem volta quando o limite de assentos muda (SAASN-254, regra 05 §4). Regras puras:
 * cada função recebe os vínculos de UMA categoria de assento da clínica e o limite dela
 * (`null` = ilimitado).
 */

/** Cotas que contam assentos. Só elas inativam alguém ou abrem período de adaptação. */
export const CHAVES_ASSENTO = [CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS, CHAVES_COTA.MAX_SECRETARIAS] as const;

export type CotasDeAssento = Pick<CotasClinica, (typeof CHAVES_ASSENTO)[number]>;

export interface VinculoAssento {
  id: string;
  perfil: Perfil;
  criadoEm: Date;
}

/** Do vínculo mais antigo para o mais recente; na mesma data, pelo `id`. */
function porAntiguidade(a: VinculoAssento, b: VinculoAssento): number {
  return a.criadoEm.getTime() - b.criadoEm.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Vínculos ativos que excedem o limite, do mais recente para o mais antigo. O proprietário ocupa
 * assento, mas nunca é escolhido.
 */
export function selecionarExcedentes<V extends VinculoAssento>(ativos: readonly V[], limite: number | null): V[] {
  if (limite === null) return [];
  const excedente = Math.max(0, ativos.length - limite);
  return ativos
    .filter((v) => v.perfil !== Perfil.PROPRIETARIO)
    .sort((a, b) => porAntiguidade(b, a))
    .slice(0, excedente);
}

/** Vínculos inativados por downgrade que cabem nas vagas livres, do mais antigo para o mais recente. */
export function selecionarReativaveis<V extends VinculoAssento>(
  inativados: readonly V[],
  ocupados: number,
  limite: number | null,
): V[] {
  const vagas = limite === null ? inativados.length : Math.max(0, limite - ocupados);
  return [...inativados].sort(porAntiguidade).slice(0, vagas);
}

/** Se algum limite de assento subiu ou desceu. Os dois podem acontecer na mesma troca. */
export function mudancaDeAssentos(antes: CotasDeAssento, depois: CotasDeAssento): { aumentou: boolean; reduziu: boolean } {
  const valor = (limite: number | null) => limite ?? Infinity;
  return {
    aumentou: CHAVES_ASSENTO.some((c) => valor(depois[c]) > valor(antes[c])),
    reduziu: CHAVES_ASSENTO.some((c) => valor(depois[c]) < valor(antes[c])),
  };
}
