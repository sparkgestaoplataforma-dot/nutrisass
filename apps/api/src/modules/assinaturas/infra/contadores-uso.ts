import { CHAVES_COTA, PERFIS_CLINICOS, Perfil, ehPerfilClinico, type ChaveCota } from "@nutricao/shared";
import type { Prisma } from "@/shared/providers/prisma";

/**
 * Contador único do uso de cada cota da clínica (SAASN-208, regra 05 §2). Usado pela
 * trava (`assertQuota`) e pela tela de limites (F1.5): a regra de contagem de uma chave
 * existe só aqui.
 *
 * Toda contagem filtra pelo `clinicaId` recebido, que vem da sessão de quem chama
 * (nunca do payload). Assento = vínculo `ClinicaUsuario` ATIVO na clínica, nunca o
 * `Usuario` global; o proprietário é clínico e ocupa assento.
 */
export async function contarUso(tx: Prisma.TransactionClient, clinicaId: string, chave: ChaveCota): Promise<number> {
  switch (chave) {
    case CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS:
      return tx.clinicaUsuario.count({
        where: { clinicaId, status: "ATIVO", perfil: { in: [...PERFIS_CLINICOS] } },
      });
    case CHAVES_COTA.MAX_SECRETARIAS:
      return tx.clinicaUsuario.count({ where: { clinicaId, status: "ATIVO", perfil: "SECRETARIA" } });
    case CHAVES_COTA.MAX_TEMPLATES_PLANO:
      return tx.planoAlimentar.count({ where: { clinicaId, isTemplate: true } });
    case CHAVES_COTA.MAX_QUESTIONARIOS:
      return tx.questionario.count({ where: { clinicaId, ativo: true } });
    case CHAVES_COTA.MAX_ALIMENTOS_CUSTOM:
      // A TACO (`clinicaId` nulo) fica de fora pelo próprio filtro. O alimento excluído em uso
      // é só ocultado e continua ocupando a vaga até sair do último plano ou modelo
      // (SAASN-240): senão, criar, usar e excluir em ciclo contornaria a cota.
      return tx.alimento.count({
        where: { clinicaId, OR: [{ ativo: true }, { planosAlimentos: { some: {} } }] },
      });
    default: {
      const desconhecida: never = chave;
      throw new Error(`Chave de cota sem contador: ${String(desconhecida)}`);
    }
  }
}

/**
 * Cota de assento ocupada por um vínculo com este perfil (SAASN-220), pela mesma regra do
 * `contarUso`: `PERFIS_CLINICOS` (o proprietário incluído) → `max_profissionais_clinicos`;
 * `SECRETARIA` → `max_secretarias`. Um perfil novo sem cota definida falha aqui, em vez de
 * ser contado na categoria errada.
 */
export function chaveCotaDoPerfil(perfil: Perfil): ChaveCota {
  if (ehPerfilClinico(perfil)) return CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS;
  if (perfil === Perfil.SECRETARIA) return CHAVES_COTA.MAX_SECRETARIAS;
  throw new Error(`Perfil sem cota de assento: ${String(perfil)}`);
}
