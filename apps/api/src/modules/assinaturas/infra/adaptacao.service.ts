import type { Prisma } from "@/shared/providers/prisma";
import { garantirClinicaTravada, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import type { AvisosEnviados } from "@/modules/assinaturas/domain/avisos-adaptacao";
import {
  assentosQueAumentaram,
  CHAVES_ASSENTO,
  selecionarExcedentes,
  selecionarReativaveis,
  type CotasDeAssento,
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
const DIAS_DE_PRORROGACAO = 7;
const DIA_EM_MS = 24 * 60 * 60 * 1000;

const fimDoPrazo = (inicio: Date, dias = DIAS_DE_ADAPTACAO) => new Date(inicio.getTime() + dias * DIA_EM_MS);

type DesfechoAdaptacao = "REGULARIZADO" | "DOWNGRADE_APLICADO";

/** Vínculo alterado: só ids, para a auditoria e para derrubar os sockets. */
export interface VinculoAlterado {
  id: string;
  usuarioId: string;
}

/** Quantos vínculos passam do limite em cada categoria de assento. */
export type ExcedentesDeAssento = Record<(typeof CHAVES_ASSENTO)[number], number>;

/** Período aberto da clínica, com o excedente que o mantém aberto. */
export interface PeriodoAberto extends AvisosEnviados {
  id: string;
  fimEm: Date;
  excedentes: ExcedentesDeAssento;
}

/** Limites de assento vistos na última avaliação do período (`null` = ilimitado). */
interface LimitesDoPeriodo {
  limiteProfissionais: number | null;
  limiteSecretarias: number | null;
}

const NENHUM_AVISO = {
  avisoInicioEm: null,
  aviso30Em: null,
  aviso7Em: null,
  aviso1Em: null,
} as const satisfies AvisosEnviados;

const selectPeriodo = {
  id: true,
  fimEm: true,
  avisoInicioEm: true,
  aviso30Em: true,
  aviso7Em: true,
  aviso1Em: true,
} as const satisfies Prisma.PeriodoAdaptacaoClinicaSelect;

const selectAssento = { id: true, usuarioId: true, perfil: true, criadoEm: true } as const;

function buscarVinculos(tx: TransacaoTravada, clinicaId: string, situacao: Prisma.ClinicaUsuarioWhereInput) {
  return tx.clinicaUsuario.findMany({ where: { ...situacao, clinicaId }, select: selectAssento });
}

const paraAlterado = ({ id, usuarioId }: VinculoAlterado): VinculoAlterado => ({ id, usuarioId });

/** Limites atuais e os vínculos acima deles em cada categoria de assento, na ordem em que sairiam. */
async function buscarExcedentes(tx: TransacaoTravada, clinicaId: string) {
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const ativos = await buscarVinculos(tx, clinicaId, { status: "ATIVO" });
  const categorias = CHAVES_ASSENTO.map((chave) => ({
    chave,
    vinculos: selecionarExcedentes(
      ativos.filter((v) => chaveCotaDoPerfil(v.perfil) === chave),
      cotas[chave],
    ).map(paraAlterado),
  }));
  return { cotas, categorias };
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
  const excedentes = (await buscarExcedentes(tx, clinicaId)).categorias.flatMap((categoria) => categoria.vinculos);
  if (excedentes.length > 0) {
    await tx.clinicaUsuario.updateMany({
      where: { clinicaId, id: { in: excedentes.map((v) => v.id) } },
      data: { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO", inativadoEm: agora },
    });
  }
  return excedentes;
}

/**
 * Reativa quem saiu por downgrade, do vínculo mais antigo para o mais recente, até a cota, e só na
 * categoria cujo limite subiu desde `cotasAntes`: mais secretárias não devolvem o acesso de um
 * profissional clínico. Nunca reverte uma inativação `MANUAL`, e o modo Autônomo não tem equipe a
 * reativar. Devolve quem voltou.
 */
export async function reativarVinculosDeDowngrade(
  tx: TransacaoTravada,
  clinicaId: string,
  cotasAntes: CotasDeAssento,
): Promise<VinculoAlterado[]> {
  garantirClinicaTravada(tx, clinicaId);
  const clinica = await tx.clinica.findUnique({ where: { id: clinicaId }, select: { tipo: true } });
  if (clinica?.tipo !== "CLINICA") return [];

  const inativados = await buscarVinculos(tx, clinicaId, { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO" });
  if (inativados.length === 0) return [];
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const ativos = await buscarVinculos(tx, clinicaId, { status: "ATIVO" });

  const reativados = assentosQueAumentaram(cotasAntes, cotas).flatMap((chave) => {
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
 * não há mais excedente. O prazo já aberto só recomeça numa nova redução da plataforma (SAASN-256):
 * o limite de uma categoria com excedente caiu desde a última avaliação. Compara limites, e não
 * excedentes, porque a clínica pode ter tirado alguém no meio e o número de excedentes ficar igual.
 * Modelo, questionário ou alimento acima da cota não abre período: continua utilizável para sempre.
 * Devolve o período que ficou aberto.
 */
export async function avaliarAdaptacao(
  tx: TransacaoTravada,
  clinicaId: string,
  agora: Date,
): Promise<PeriodoAberto | null> {
  garantirClinicaTravada(tx, clinicaId);
  const { cotas, categorias } = await buscarExcedentes(tx, clinicaId);
  if (categorias.every(({ vinculos }) => vinculos.length === 0)) {
    await encerrarAdaptacao(tx, clinicaId, "REGULARIZADO", agora);
    return null;
  }
  const excedentes = Object.fromEntries(categorias.map((c) => [c.chave, c.vinculos.length])) as ExcedentesDeAssento;
  const limites: LimitesDoPeriodo = {
    limiteProfissionais: cotas.max_profissionais_clinicos,
    limiteSecretarias: cotas.max_secretarias,
  };
  const aberto = await tx.periodoAdaptacaoClinica.findFirst({
    where: { clinicaId, encerradoEm: null },
    select: { ...selectPeriodo, limiteProfissionais: true, limiteSecretarias: true },
  });
  if (!aberto) {
    const criado = await tx.periodoAdaptacaoClinica.create({
      data: { clinicaId, inicioEm: agora, fimEm: fimDoPrazo(agora), ...limites },
      select: selectPeriodo,
    });
    return { ...criado, excedentes };
  }

  const { limiteProfissionais, limiteSecretarias, ...periodo } = aberto;
  const antes: CotasDeAssento = { max_profissionais_clinicos: limiteProfissionais, max_secretarias: limiteSecretarias };
  // Subir de `cotas` para `antes` é ter descido.
  if (assentosQueAumentaram(cotas, antes).some((chave) => excedentes[chave] > 0)) {
    return { ...periodo, ...(await recomecarPrazo(tx, clinicaId, agora, limites)), excedentes };
  }
  if (CHAVES_ASSENTO.some((chave) => cotas[chave] !== antes[chave])) {
    await tx.periodoAdaptacaoClinica.updateMany({ where: { clinicaId, encerradoEm: null }, data: limites });
  }
  return { ...periodo, excedentes };
}

/**
 * Dá 60 dias a partir de agora ao período aberto, com todos os avisos por mandar (SAASN-256): quando
 * a plataforma reduz de novo ou quando o aviso de início não saiu a tempo. Devolve o que mudou no período.
 */
export async function recomecarPrazo(
  tx: TransacaoTravada,
  clinicaId: string,
  agora: Date,
  limites?: LimitesDoPeriodo,
): Promise<Pick<PeriodoAberto, "fimEm"> & AvisosEnviados> {
  garantirClinicaTravada(tx, clinicaId);
  const prazo = { inicioEm: agora, fimEm: fimDoPrazo(agora), ...NENHUM_AVISO };
  await tx.periodoAdaptacaoClinica.updateMany({ where: { clinicaId, encerradoEm: null }, data: { ...prazo, ...limites } });
  return prazo;
}

/**
 * Dá mais 7 dias a partir de agora ao período aberto que venceu sem o aviso de 1 dia (SAASN-256), com
 * os avisos de 7 e 1 dia por mandar. Devolve o que mudou no período.
 */
export async function prorrogarPrazo(
  tx: TransacaoTravada,
  clinicaId: string,
  agora: Date,
): Promise<Pick<PeriodoAberto, "fimEm" | "aviso7Em" | "aviso1Em">> {
  garantirClinicaTravada(tx, clinicaId);
  const prazo = { fimEm: fimDoPrazo(agora, DIAS_DE_PRORROGACAO), aviso7Em: null, aviso1Em: null };
  await tx.periodoAdaptacaoClinica.updateMany({ where: { clinicaId, encerradoEm: null }, data: prazo });
  return prazo;
}

/**
 * Ajusta a equipe quando o limite de assentos subiu por cortesia ou pelo catálogo (SAASN-256):
 * reativa quem saiu por downgrade e reavalia o período. Sem aumento não faz nada: a vaga que abriu
 * porque alguém saiu não traz ninguém de volta, e a redução é detectada pelo job diário.
 * `cotasAntes` são os limites efetivos anteriores à mudança. Devolve quem voltou.
 */
export async function ajustarAoAumentoDeLimite(
  tx: TransacaoTravada,
  clinicaId: string,
  cotasAntes: CotasDeAssento,
  agora: Date,
): Promise<VinculoAlterado[]> {
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  if (assentosQueAumentaram(cotasAntes, cotas).length === 0) return [];
  const reativados = await reativarVinculosDeDowngrade(tx, clinicaId, cotasAntes);
  await avaliarAdaptacao(tx, clinicaId, agora);
  return reativados;
}
