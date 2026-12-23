import { CHAVES_COTA, CODIGOS_ERRO, type ChaveCota } from "@nutricao/shared";
import { AppError } from "@/shared/middlewares/errorHandler";
import { garantirClinicaTravada, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import { lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";
import { contarUso } from "@/modules/assinaturas/infra/contadores-uso";

/** Como cada cota aparece na mensagem ao usuário. */
const ROTULO_COTA: Record<ChaveCota, string> = {
  [CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS]: "profissional(is) clínico(s)",
  [CHAVES_COTA.MAX_SECRETARIAS]: "secretária(s)",
  [CHAVES_COTA.MAX_TEMPLATES_PLANO]: "modelo(s) de plano alimentar",
  [CHAVES_COTA.MAX_QUESTIONARIOS]: "questionário(s) ativo(s)",
  [CHAVES_COTA.MAX_ALIMENTOS_CUSTOM]: "alimento(s) personalizado(s)",
};

/**
 * Trava de cota (SAASN-208, regra 05 §1): obrigatória antes de gravar o que ocupa a cota
 * (criar, reativar ou trocar de categoria), dentro do `comTravaDaClinica` do service.
 *
 * 1. O `tx` só se obtém pelo `comTravaDaClinica` (SAASN-219), que já travou a clínica como
 *    primeira instrução da transação: duas criações simultâneas não passam juntas, porque a
 *    segunda espera a primeira terminar e já conta o registro dela. O `prisma` global ou o
 *    `tx` de um `$transaction` comum não compilam aqui.
 * 2. Lê os limites pela própria transação, depois da trava e sem cache.
 * 3. `null` = ilimitado; senão, `uso + incremento > limite` → `402 QUOTA_EXCEEDED`.
 *
 * Itens que já existem acima da cota (depois de um downgrade) continuam utilizáveis: a
 * trava só barra o que é novo. `clinicaId` vem sempre da sessão, nunca do payload, e tem de
 * ser o mesmo passado ao `comTravaDaClinica`: outro id é recusado com erro interno (SAASN-225).
 */
export async function assertQuota(
  tx: TransacaoTravada,
  clinicaId: string,
  chave: ChaveCota,
  incremento = 1,
): Promise<void> {
  if (!Number.isInteger(incremento) || incremento < 1) {
    throw new Error(`assertQuota: incremento inválido (${incremento}); use um inteiro >= 1.`);
  }
  garantirClinicaTravada(tx, clinicaId);

  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const limite = cotas[chave];
  if (limite === null) return;

  const uso = await contarUso(tx, clinicaId, chave);
  if (uso + incremento > limite) {
    throw new AppError(
      `O plano da clínica permite até ${limite} ${ROTULO_COTA[chave]}. Mude de plano ou contrate um adicional para continuar.`,
      402,
      CODIGOS_ERRO.QUOTA_EXCEEDED,
    );
  }
}
