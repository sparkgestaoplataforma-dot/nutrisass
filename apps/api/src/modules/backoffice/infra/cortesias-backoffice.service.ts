import {
  fimDoDiaEmBrasilia,
  type AlterarCortesiaInput,
  type ConcederCortesiaInput,
  type CortesiaBackoffice,
  type EncerrarCortesiaInput,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { ajustarAoAumentoDeLimite } from "@/modules/assinaturas/infra/adaptacao.service";
import { invalidarEntitlements, lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { comTravaDaClinica, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import { registrarAuditoria } from "./auditoria";

/**
 * Cortesias no painel do operador (SAASN-248, F3.4c): limites ou recursos sem cobrança.
 *
 * - Os valores de uma cortesia não mudam: cria-se outra, e a mais recente vence (regra 05 §1).
 * - Encerrar grava `validoAte = agora`. A linha nunca é apagada: é o histórico.
 * - Toda escrita roda com a clínica travada e descarta o cache dos limites depois do commit.
 * - Conceder e encerrar podem aumentar o limite de assentos; quem saiu por downgrade volta na mesma
 *   transação (SAASN-256). A redução fica para o job diário, que abre o período de adaptação.
 */

/** Quem fez a ação, para a auditoria. */
interface AutorDaAcao {
  operadorId: string;
  ip?: string;
}

/** `select` fechado (regra 05 §5): de quem concedeu, só o nome. */
const SELECT_CORTESIA = {
  id: true,
  cotasJson: true,
  recursosJson: true,
  motivo: true,
  validoAte: true,
  criadoEm: true,
  criadoPorOperador: { select: { nome: true } },
} as const satisfies Prisma.CortesiaClinicaSelect;

type CortesiaLida = Prisma.CortesiaClinicaGetPayload<{ select: typeof SELECT_CORTESIA }>;

/** Mesmo critério do motor: a que vence exatamente agora já não vale. */
const estaVigente = (validoAte: Date | null, agora: Date) => validoAte === null || validoAte.getTime() > agora.getTime();

const paraIso = (data: Date | null) => data?.toISOString() ?? null;

function paraCortesia(cortesia: CortesiaLida, agora: Date): CortesiaBackoffice {
  return {
    id: cortesia.id,
    // Gravados por aqui, já validados pelos schemas de cortesia. O motor revalida ao usar.
    cotas: cortesia.cotasJson as CortesiaBackoffice["cotas"],
    recursos: cortesia.recursosJson as CortesiaBackoffice["recursos"],
    motivo: cortesia.motivo,
    validoAte: paraIso(cortesia.validoAte),
    vigente: estaVigente(cortesia.validoAte, agora),
    criadoEm: cortesia.criadoEm.toISOString(),
    criadoPor: cortesia.criadoPorOperador?.nome ?? null,
  };
}

/** Todas as cortesias da clínica, inclusive as encerradas, da mais nova para a mais antiga. */
export async function listarCortesias(clinicaId: string): Promise<CortesiaBackoffice[]> {
  const clinica = await prisma.clinica.findUnique({ where: { id: clinicaId }, select: { id: true } });
  if (!clinica) throw new AppError("Clínica não encontrada", 404);

  const cortesias = await prisma.cortesiaClinica.findMany({
    where: { clinicaId },
    select: SELECT_CORTESIA,
    // Mesma ordem do motor, invertida: a primeira de cada chave é a que vence.
    orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
  });
  const agora = new Date();
  return cortesias.map((cortesia) => paraCortesia(cortesia, agora));
}

export async function concederCortesia(
  clinicaId: string,
  { cotas, recursos, motivo, validoAte }: ConcederCortesiaInput,
  autor: AutorDaAcao,
): Promise<CortesiaBackoffice> {
  const cortesia = await comTravaDaClinica(clinicaId, async (tx) => {
    // Com a clínica travada: entre duas concessões simultâneas, a última a gravar é a mais recente.
    const agora = new Date();
    const { cotas: cotasAntes } = await lerEntitlementsNaTransacao(tx, clinicaId);
    const criada = await tx.cortesiaClinica.create({
      data: {
        clinicaId,
        cotasJson: cotas,
        recursosJson: recursos,
        motivo,
        validoAte: validoAte ? fimDoDiaEmBrasilia(validoAte) : null,
        criadoPorOperadorId: autor.operadorId,
        criadoEm: agora,
      },
      select: SELECT_CORTESIA,
    });
    const reativados = await ajustarAoAumentoDeLimite(tx, clinicaId, cotasAntes, agora);
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.CONCEDER_CORTESIA,
      alvoTipo: "CortesiaClinica",
      alvoId: criada.id,
      detalhes: {
        clinicaId,
        motivo,
        antes: null,
        depois: { cotas: cotas ?? null, recursos: recursos ?? null, validoAte: paraIso(criada.validoAte) },
        vinculosReativados: reativados.map((v) => v.id),
      },
    });
    return paraCortesia(criada, agora);
  });

  await invalidarEntitlements(clinicaId);
  return cortesia;
}

/** Cortesia vigente desta clínica. 404 sem distinguir "não existe" de "é de outra clínica". */
async function lerVigente(tx: TransacaoTravada, clinicaId: string, cortesiaId: string, agora: Date) {
  const cortesia = await tx.cortesiaClinica.findFirst({
    where: { id: cortesiaId, clinicaId },
    select: { motivo: true, validoAte: true },
  });
  if (!cortesia) throw new AppError("Cortesia não encontrada", 404);
  if (!estaVigente(cortesia.validoAte, agora)) throw new AppError("Esta cortesia já terminou", 409);
  return cortesia;
}

/** Muda o prazo ou o motivo de uma cortesia vigente. */
export async function alterarCortesia(
  clinicaId: string,
  cortesiaId: string,
  dados: AlterarCortesiaInput,
  autor: AutorDaAcao,
): Promise<CortesiaBackoffice> {
  const cortesia = await comTravaDaClinica(clinicaId, async (tx) => {
    const agora = new Date();
    const atual = await lerVigente(tx, clinicaId, cortesiaId, agora);

    const alterada = await tx.cortesiaClinica.update({
      where: { id: cortesiaId, clinicaId },
      // `undefined` mantém o valor; `null` tira o prazo.
      data: { motivo: dados.motivo, validoAte: dados.validoAte ? fimDoDiaEmBrasilia(dados.validoAte) : dados.validoAte },
      select: SELECT_CORTESIA,
    });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.ALTERAR_CORTESIA,
      alvoTipo: "CortesiaClinica",
      alvoId: cortesiaId,
      detalhes: {
        clinicaId,
        antes: { motivo: atual.motivo, validoAte: paraIso(atual.validoAte) },
        depois: { motivo: alterada.motivo, validoAte: paraIso(alterada.validoAte) },
      },
    });
    return paraCortesia(alterada, agora);
  });

  await invalidarEntitlements(clinicaId);
  return cortesia;
}

/**
 * Encerra na hora. Quem ficar acima da cota não perde nada aqui: o job diário abre os 60 dias. O
 * limite também pode subir, quando a cortesia anterior era maior e volta a valer.
 */
export async function encerrarCortesia(
  clinicaId: string,
  cortesiaId: string,
  { motivo }: EncerrarCortesiaInput,
  autor: AutorDaAcao,
): Promise<CortesiaBackoffice> {
  const cortesia = await comTravaDaClinica(clinicaId, async (tx) => {
    const agora = new Date();
    const atual = await lerVigente(tx, clinicaId, cortesiaId, agora);
    const { cotas: cotasAntes } = await lerEntitlementsNaTransacao(tx, clinicaId);

    const encerrada = await tx.cortesiaClinica.update({
      where: { id: cortesiaId, clinicaId },
      data: { validoAte: agora },
      select: SELECT_CORTESIA,
    });
    const reativados = await ajustarAoAumentoDeLimite(tx, clinicaId, cotasAntes, agora);
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.ENCERRAR_CORTESIA,
      alvoTipo: "CortesiaClinica",
      alvoId: cortesiaId,
      detalhes: {
        clinicaId,
        motivo,
        antes: { validoAte: paraIso(atual.validoAte) },
        depois: { validoAte: agora.toISOString() },
        vinculosReativados: reativados.map((v) => v.id),
      },
    });
    return paraCortesia(encerrada, agora);
  });

  await invalidarEntitlements(clinicaId);
  return cortesia;
}
