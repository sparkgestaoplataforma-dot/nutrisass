import type { Prisma } from "@/shared/providers/prisma";
import { garantirClinicaTravada, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import {
  CHAVES_ASSENTO,
  selecionarExcedentes,
  selecionarReativaveis,
} from "@/modules/assinaturas/domain/excedente-assentos";
import { chaveCotaDoPerfil } from "@/modules/assinaturas/infra/contadores-uso";
import { lerEntitlementsNaTransacao } from "@/modules/assinaturas/infra/entitlements.service";

/**
 * Downgrade suave e período de adaptação (SAASN-254, regra 05 §4). Nada é apagado: só a situação
 * do vínculo `ClinicaUsuario` muda, sempre filtrada pela clínica travada. O `Usuario` global e os
 * vínculos dele com outras clínicas ficam intactos.
 *
 * Todas as funções rodam no `comTravaDaClinica` de quem chama e leem os limites pela transação.
 * Quem chama descarta o cache dos limites e derruba os sockets de quem saiu, depois do commit.
 */

const DIAS_DE_ADAPTACAO = 60;
const DIA_EM_MS = 24 * 60 * 60 * 1000;

type DesfechoAdaptacao = "REGULARIZADO" | "DOWNGRADE_APLICADO";

/** Vínculo alterado: só ids, para a auditoria e para derrubar os sockets. */
export interface VinculoAlterado {
  id: string;
  usuarioId: string;
}

const selectAssento = { id: true, usuarioId: true, perfil: true, criadoEm: true } as const;

function buscarVinculos(tx: TransacaoTravada, clinicaId: string, situacao: Prisma.ClinicaUsuarioWhereInput) {
  return tx.clinicaUsuario.findMany({ where: { ...situacao, clinicaId }, select: selectAssento });
}

const paraAlterado = ({ id, usuarioId }: VinculoAlterado): VinculoAlterado => ({ id, usuarioId });

/** Vínculos acima do limite nas duas categorias de assento, na ordem em que sairiam. */
async function buscarExcedentes(tx: TransacaoTravada, clinicaId: string): Promise<VinculoAlterado[]> {
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const ativos = await buscarVinculos(tx, clinicaId, { status: "ATIVO" });
  return CHAVES_ASSENTO.flatMap((chave) =>
    selecionarExcedentes(
      ativos.filter((v) => chaveCotaDoPerfil(v.perfil) === chave),
      cotas[chave],
    ),
  ).map(paraAlterado);
}

/**
 * Inativa os assentos excedentes, do vínculo mais recente para o mais antigo, nunca o
 * proprietário. Repetir não muda nada. Devolve quem saiu.
 */
export async function aplicarDowngradeSuave(
  tx: TransacaoTravada,
  clinicaId: string,
  agora = new Date(),
): Promise<VinculoAlterado[]> {
  garantirClinicaTravada(tx, clinicaId);
  const excedentes = await buscarExcedentes(tx, clinicaId);
  if (excedentes.length > 0) {
    await tx.clinicaUsuario.updateMany({
      where: { clinicaId, id: { in: excedentes.map((v) => v.id) } },
      data: { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO", inativadoEm: agora },
    });
  }
  return excedentes;
}

/**
 * Reativa quem saiu por downgrade, do vínculo mais antigo para o mais recente, até a cota. Nunca
 * reverte uma inativação `MANUAL`, e o modo Autônomo não tem equipe a reativar. Devolve quem voltou.
 */
export async function reativarVinculosDeDowngrade(tx: TransacaoTravada, clinicaId: string): Promise<VinculoAlterado[]> {
  garantirClinicaTravada(tx, clinicaId);
  const clinica = await tx.clinica.findUnique({ where: { id: clinicaId }, select: { tipo: true } });
  if (clinica?.tipo !== "CLINICA") return [];

  const inativados = await buscarVinculos(tx, clinicaId, { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO" });
  if (inativados.length === 0) return [];
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const ativos = await buscarVinculos(tx, clinicaId, { status: "ATIVO" });

  const reativados = CHAVES_ASSENTO.flatMap((chave) => {
    const daCategoria = (v: (typeof ativos)[number]) => chaveCotaDoPerfil(v.perfil) === chave;
    return selecionarReativaveis(inativados.filter(daCategoria), ativos.filter(daCategoria).length, cotas[chave]);
  }).map(paraAlterado);
  if (reativados.length > 0) {
    await tx.clinicaUsuario.updateMany({
      where: { clinicaId, id: { in: reativados.map((v) => v.id) } },
      data: { status: "ATIVO", motivoInativacao: null, inativadoEm: null },
    });
  }
  return reativados;
}

/** Encerra o período aberto da clínica, se houver. */
export async function encerrarAdaptacao(
  tx: TransacaoTravada,
  clinicaId: string,
  desfecho: DesfechoAdaptacao,
  agora: Date,
): Promise<void> {
  garantirClinicaTravada(tx, clinicaId);
  await tx.periodoAdaptacaoClinica.updateMany({
    where: { clinicaId, encerradoEm: null },
    data: { encerradoEm: agora, desfecho },
  });
}

/**
 * Abre 60 dias se há assento excedente e nenhum período aberto; encerra como `REGULARIZADO` se
 * não há mais excedente. O prazo já aberto não recomeça. Modelo, questionário ou alimento acima da
 * cota não abre período: continua utilizável para sempre.
 */
export async function avaliarAdaptacao(tx: TransacaoTravada, clinicaId: string, agora: Date): Promise<void> {
  garantirClinicaTravada(tx, clinicaId);
  const excedentes = await buscarExcedentes(tx, clinicaId);
  if (excedentes.length === 0) {
    await encerrarAdaptacao(tx, clinicaId, "REGULARIZADO", agora);
    return;
  }
  const aberto = await tx.periodoAdaptacaoClinica.findFirst({
    where: { clinicaId, encerradoEm: null },
    select: { id: true },
  });
  if (aberto) return;
  await tx.periodoAdaptacaoClinica.create({
    data: { clinicaId, inicioEm: agora, fimEm: new Date(agora.getTime() + DIAS_DE_ADAPTACAO * DIA_EM_MS) },
    select: { id: true },
  });
}
