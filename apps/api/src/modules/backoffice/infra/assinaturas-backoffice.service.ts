import {
  CHAVES_COTA,
  MotivoTrocaAssinatura,
  StatusAssinatura,
  efeitoAdicionalSchema,
  type AssentosExcedentes,
  type AssinaturaBackoffice,
  type CotasClinica,
  type EfeitoAdicional,
  type TrocaDeAssinatura,
  type TrocarAssinaturaInput,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";
import { adicionaisRedundantes, calcularCiclo, derivarStatus } from "@/modules/assinaturas/domain/compor-assinatura";
import { mudancaDeAssentos } from "@/modules/assinaturas/domain/excedente-assentos";
import {
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
  reativarVinculosDeDowngrade,
  type VinculoAlterado,
} from "@/modules/assinaturas/infra/adaptacao.service";
import { obterMinhaAssinatura } from "@/modules/assinaturas/infra/catalogo.service";
import { contarUso } from "@/modules/assinaturas/infra/contadores-uso";
import {
  invalidarEntitlements,
  lerEntitlementsNaTransacao,
  paraPlano,
} from "@/modules/assinaturas/infra/entitlements.service";
import { comTravaDaClinica, type TransacaoTravada } from "@/modules/vinculos/infra/vinculos.service";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import { derrubarSockets } from "@/shared/providers/derrubar-sockets";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { registrarAuditoria } from "@/modules/backoffice/infra/auditoria";

/**
 * Assinatura de uma clínica no painel do operador (SAASN-247, F3.4b): até o gateway existir
 * (Fase 4), Plus, Pro e adicionais são ativados por aqui.
 *
 * O `clinicaId` vem da URL (o operador não tem clínica na sessão) e filtra tudo. Só dados
 * financeiros da clínica saem daqui (regra 05 §5).
 */

/** Assinatura com os preços contratados e a versão (`atualizadoEm`) que o `PUT` exige. */
export async function obterAssinatura(clinicaId: string): Promise<AssinaturaBackoffice> {
  // A versão é lida ANTES dos dados: se alguém gravar entre as duas leituras, ela fica velha e o
  // PUT responde 409. Na ordem inversa, dados velhos sairiam com a versão nova.
  const clinica = await prisma.clinica.findUnique({
    where: { id: clinicaId },
    select: { assinatura: { select: { atualizadoEm: true } } },
  });
  if (!clinica) throw new AppError("Clínica não encontrada", 404);

  const dados = await obterMinhaAssinatura(clinicaId);
  return { ...dados, atualizadoEm: clinica.assinatura?.atualizadoEm.toISOString() ?? null };
}

/**
 * Assinatura gravada, pela transação travada. Duas consultas, uma por vez: relações irmãs num
 * select só viram queries concorrentes no mesmo client (SAASN-231).
 */
async function lerAssinaturaAtual(tx: TransacaoTravada, clinicaId: string) {
  const assinatura = await tx.assinaturaClinica.findUnique({
    where: { clinicaId },
    select: {
      id: true,
      status: true,
      precoContratadoCentavos: true,
      diaVencimento: true,
      inicioCicloAtual: true,
      fimCicloAtual: true,
      toleranciaAte: true,
      atualizadoEm: true,
      plano: { select: { codigo: true, precoCentavos: true } },
    },
  });
  if (!assinatura) return null;
  const adicionais = await tx.assinaturaAdicional.findMany({
    where: { assinaturaId: assinatura.id },
    select: {
      quantidade: true,
      precoUnitarioContratadoCentavos: true,
      removerNoFimDoCiclo: true,
      adicional: { select: { codigo: true } },
    },
    orderBy: { criadoEm: "asc" },
  });
  return {
    ...assinatura,
    adicionais: adicionais.map(({ adicional, ...contratado }) => ({ codigo: adicional.codigo, ...contratado })),
  };
}

type AssinaturaAtual = Awaited<ReturnType<typeof lerAssinaturaAtual>>;

/**
 * Plano que vale hoje e o preço dele. O status manda, como no motor de limites: `GRATUITO` (ou
 * sem assinatura) é o Gratuito a R$ 0, mesmo que o `planoId` gravado aponte para um plano pago.
 */
function planoVigente(atual: AssinaturaAtual): { codigo: string; precoCentavos: number; precoCatalogoCentavos: number } {
  if (!atual || atual.status === StatusAssinatura.GRATUITO) {
    return { codigo: CODIGO_PLANO_GRATUITO, precoCentavos: 0, precoCatalogoCentavos: 0 };
  }
  return {
    codigo: atual.plano.codigo,
    precoCentavos: atual.precoContratadoCentavos,
    precoCatalogoCentavos: atual.plano.precoCentavos,
  };
}

/** Plano pedido e o preço a gravar: o enviado, o já contratado ou o do catálogo, nesta ordem. */
async function resolverPlano(tx: TransacaoTravada, clinicaId: string, pedido: TrocarAssinaturaInput, atual: AssinaturaAtual) {
  const plano = await tx.plano.findUnique({
    where: { codigo: pedido.planoCodigo },
    select: { id: true, codigo: true, precoCentavos: true, ativo: true, cotasJson: true, recursosJson: true },
  });
  if (!plano) throw new AppError(`Plano ${pedido.planoCodigo} não existe no catálogo`, 422);

  const vigente = planoVigente(atual);
  const continua = plano.codigo === vigente.codigo;
  if (!plano.ativo && !continua) {
    throw new AppError(`O plano ${plano.codigo} está inativo e não pode ser escolhido`, 409);
  }
  const precoCentavos = pedido.precoContratadoCentavos ?? (continua ? vigente.precoCentavos : plano.precoCentavos);
  if (plano.codigo === CODIGO_PLANO_GRATUITO) {
    if (precoCentavos !== 0) throw new AppError("O plano Gratuito não tem preço", 422);
  } else if (precoCentavos === 0 && (!continua || pedido.precoContratadoCentavos === 0)) {
    // Quem já está gravado a R$ 0 continua, como nos adicionais: só a troca nova é recusada.
    throw new AppError("Plano pago precisa de preço maior que zero. Para liberar de graça, use uma cortesia.", 422);
  }
  return {
    id: plano.id,
    precoCentavos,
    precoCatalogoCentavos: plano.precoCentavos,
    ...paraPlano(plano, clinicaId),
  };
}

interface AdicionalResolvido {
  id: string;
  codigo: string;
  nome: string;
  efeito: EfeitoAdicional | null;
  quantidade: number;
  /** `undefined` = nenhum preço disponível: o operador precisa informar. */
  precoCentavos: number | undefined;
}

/** Adicionais pedidos, com o preço na mesma ordem do plano. O inativo não usa o do catálogo. */
async function resolverAdicionais(
  tx: TransacaoTravada,
  pedido: TrocarAssinaturaInput,
  atual: AssinaturaAtual,
): Promise<AdicionalResolvido[]> {
  if (pedido.adicionais.length === 0) return [];
  const catalogo = await tx.adicional.findMany({
    where: { codigo: { in: pedido.adicionais.map((a) => a.codigo) } },
    select: { id: true, codigo: true, nome: true, precoCentavos: true, multiplicavel: true, efeitoJson: true, ativo: true },
  });

  return pedido.adicionais.map(({ codigo, quantidade, precoUnitarioContratadoCentavos }) => {
    const item = catalogo.find((a) => a.codigo === codigo);
    if (!item) throw new AppError(`Adicional ${codigo} não existe no catálogo`, 422);
    if (!item.multiplicavel && quantidade !== 1) {
      throw new AppError(`O adicional ${codigo} só pode ser contratado uma vez`, 422);
    }
    const contratado = atual?.adicionais.find((a) => a.codigo === codigo);
    const doCatalogo = item.ativo && item.precoCentavos > 0 ? item.precoCentavos : undefined;
    const efeito = efeitoAdicionalSchema.safeParse(item.efeitoJson);
    return {
      id: item.id,
      codigo,
      nome: item.nome,
      efeito: efeito.success ? efeito.data : null,
      quantidade,
      precoCentavos: precoUnitarioContratadoCentavos ?? contratado?.precoUnitarioContratadoCentavos ?? doCatalogo,
    };
  });
}

/** Vencimento e ciclo do resultado. O ciclo em curso só muda se a assinatura não estava ativa ou se o dia mudou. */
function resolverCobranca(status: StatusAssinatura, diaVencimento: number | undefined, atual: AssinaturaAtual) {
  if (status === StatusAssinatura.GRATUITO) {
    return { diaVencimento: null, inicioCicloAtual: null, fimCicloAtual: null };
  }
  if (diaVencimento === undefined) {
    throw new AppError("Informe o dia de vencimento (1 a 28) da assinatura paga", 422);
  }
  if (
    atual?.status === StatusAssinatura.ATIVA &&
    atual.diaVencimento === diaVencimento &&
    atual.inicioCicloAtual &&
    atual.fimCicloAtual
  ) {
    return { diaVencimento, inicioCicloAtual: atual.inicioCicloAtual, fimCicloAtual: atual.fimCicloAtual };
  }
  const { inicio, fim } = calcularCiclo(new Date(), diaVencimento);
  return { diaVencimento, inicioCicloAtual: inicio, fimCicloAtual: fim };
}

/** Deixa os adicionais da assinatura iguais à lista: retira os demais, cria ou atualiza os dela. */
async function gravarAdicionais(tx: TransacaoTravada, assinaturaId: string, adicionais: (AdicionalResolvido & { precoCentavos: number })[]) {
  await tx.assinaturaAdicional.deleteMany({
    where: { assinaturaId, adicionalId: { notIn: adicionais.map((a) => a.id) } },
  });
  for (const { id: adicionalId, quantidade, precoCentavos } of adicionais) {
    // O adicional que está no estado final pedido fica: uma saída agendada deixa de valer.
    const dados = { quantidade, precoUnitarioContratadoCentavos: precoCentavos, removerNoFimDoCiclo: false };
    await tx.assinaturaAdicional.upsert({
      where: { assinaturaId_adicionalId: { assinaturaId, adicionalId } },
      create: { assinaturaId, adicionalId, ...dados },
      update: dados,
    });
  }
}

type ItemContratado = { codigo: string; quantidade: number };

/**
 * Se a clínica passa a contratar menos: plano que não é mais caro no catálogo, ou adicional
 * retirado ou em menor quantidade. O preço contratado e o vencimento não contam, nem a saída do
 * adicional redundante: quem o retira é o sistema, não a clínica.
 */
function reduziuContratacao(
  atual: AssinaturaAtual,
  plano: { codigo: string; precoCatalogoCentavos: number },
  adicionais: readonly ItemContratado[],
  redundantes: readonly ItemContratado[],
): boolean {
  const vigente = planoVigente(atual);
  if (plano.codigo !== vigente.codigo && plano.precoCatalogoCentavos <= vigente.precoCatalogoCentavos) return true;
  return (atual?.adicionais ?? []).some((antes) => {
    if (redundantes.some((r) => r.codigo === antes.codigo)) return false;
    return (adicionais.find((a) => a.codigo === antes.codigo)?.quantidade ?? 0) < antes.quantidade;
  });
}

/**
 * Ajusta a equipe ao limite recém-gravado (SAASN-254, regra 05 §4). Compara os limites efetivos,
 * com cortesias e adicionais. O excedente sai na hora por falta de pagamento ou quando a clínica
 * pede para reduzir, mesmo que o limite não mude: PLUS e Gratuito têm o mesmo, e quem deixa de
 * pagar não herda os 60 dias de uma redução anterior da plataforma. O pedido que só contrata mais
 * mantém o prazo, e a troca que só aumenta o limite nunca tira ninguém.
 */
async function ajustarAssentos(
  tx: TransacaoTravada,
  clinicaId: string,
  motivo: MotivoTrocaAssinatura,
  reduziuContrato: boolean,
  cotasAntes: CotasClinica,
): Promise<{ inativados: VinculoAlterado[]; reativados: VinculoAlterado[] }> {
  const agora = new Date();
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const { aumentou, reduziu } = mudancaDeAssentos(cotasAntes, cotas);

  const soAumentou = aumentou && !reduziu;
  const pediuReducao = motivo === MotivoTrocaAssinatura.PEDIDO_DA_CLINICA && (reduziuContrato || reduziu);
  const semPrazo = !soAumentou && (motivo === MotivoTrocaAssinatura.FALTA_DE_PAGAMENTO || pediuReducao);
  const inativados = semPrazo ? await aplicarDowngradeSuave(tx, clinicaId, agora) : [];
  const reativados = aumentou ? await reativarVinculosDeDowngrade(tx, clinicaId, cotasAntes) : [];
  if (semPrazo) {
    await encerrarAdaptacao(tx, clinicaId, inativados.length > 0 ? "DOWNGRADE_APLICADO" : "REGULARIZADO", agora);
  } else {
    await avaliarAdaptacao(tx, clinicaId, agora);
  }
  return { inativados, reativados };
}

/** Assentos que continuam acima do limite, cortesias incluídas: os que têm prazo para sair. */
async function contarAssentosExcedentes(tx: TransacaoTravada, clinicaId: string): Promise<AssentosExcedentes> {
  const { cotas } = await lerEntitlementsNaTransacao(tx, clinicaId);
  const excedente = async (chave: keyof AssentosExcedentes) => {
    const limite = cotas[chave];
    return limite === null ? 0 : Math.max(0, (await contarUso(tx, clinicaId, chave)) - limite);
  };
  return {
    [CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS]: await excedente(CHAVES_COTA.MAX_PROFISSIONAIS_CLINICOS),
    [CHAVES_COTA.MAX_SECRETARIAS]: await excedente(CHAVES_COTA.MAX_SECRETARIAS),
  };
}

/** Assinatura como vai para a auditoria: códigos e valores, nada de gente. */
function paraAuditoria(assinatura: {
  status: StatusAssinatura;
  planoCodigo: string;
  precoContratadoCentavos: number;
  diaVencimento: number | null;
  inicioCicloAtual: Date | null;
  fimCicloAtual: Date | null;
  toleranciaAte: Date | null;
  adicionais: {
    codigo: string;
    quantidade: number;
    precoUnitarioContratadoCentavos: number;
    removerNoFimDoCiclo: boolean;
  }[];
}): Prisma.InputJsonObject {
  return {
    status: assinatura.status,
    planoCodigo: assinatura.planoCodigo,
    precoContratadoCentavos: assinatura.precoContratadoCentavos,
    diaVencimento: assinatura.diaVencimento,
    inicioCicloAtual: assinatura.inicioCicloAtual?.toISOString() ?? null,
    fimCicloAtual: assinatura.fimCicloAtual?.toISOString() ?? null,
    toleranciaAte: assinatura.toleranciaAte?.toISOString() ?? null,
    adicionais: assinatura.adicionais.map(({ codigo, quantidade, precoUnitarioContratadoCentavos, removerNoFimDoCiclo }) => ({
      codigo,
      quantidade,
      precoUnitarioContratadoCentavos,
      removerNoFimDoCiclo,
    })),
  };
}

/**
 * Leva a assinatura da clínica ao estado pedido, criando-a se não existir. Assinatura, adicionais
 * e auditoria são gravados juntos, com a clínica travada: a troca entra na fila das criações que
 * contam cota (`assertQuota`). A equipe é ajustada ao novo limite na mesma transação. O cache dos
 * limites é descartado, e os sockets de quem saiu, derrubados, depois do commit.
 */
export async function trocarAssinatura(
  clinicaId: string,
  pedido: TrocarAssinaturaInput,
  autor: { operadorId: string; ip?: string },
): Promise<TrocaDeAssinatura> {
  const { inativados, ...resultado } = await comTravaDaClinica(clinicaId, async (tx) => {
    const atual = await lerAssinaturaAtual(tx, clinicaId);
    const versaoPedida = pedido.atualizadoEm === null ? null : new Date(pedido.atualizadoEm).getTime();
    if ((atual?.atualizadoEm.getTime() ?? null) !== versaoPedida) {
      throw new AppError("A assinatura mudou desde que foi aberta. Recarregue e tente de novo.", 409);
    }

    const { cotas: cotasAntes } = await lerEntitlementsNaTransacao(tx, clinicaId);
    const plano = await resolverPlano(tx, clinicaId, pedido, atual);
    const pedidos = await resolverAdicionais(tx, pedido, atual);
    const redundantes = adicionaisRedundantes(plano, pedidos);
    // O preço só é cobrado de quem fica: o redundante sai sem exigir nada do operador.
    const adicionais = pedidos
      .filter((a) => !redundantes.includes(a))
      .map((a) => {
        if (a.precoCentavos === undefined) throw new AppError(`Informe o preço do adicional ${a.codigo}`, 422);
        return { ...a, precoCentavos: a.precoCentavos };
      });

    const status = derivarStatus(plano.codigo, adicionais);
    const dados = {
      status,
      precoContratadoCentavos: plano.precoCentavos,
      ...resolverCobranca(status, pedido.diaVencimento, atual),
      toleranciaAte: null,
    };

    const { id: assinaturaId } = await tx.assinaturaClinica.upsert({
      where: { clinicaId },
      create: { clinicaId, planoId: plano.id, ...dados },
      update: { planoId: plano.id, ...dados },
      select: { id: true },
    });
    await gravarAdicionais(tx, assinaturaId, adicionais);
    const reduziuContrato = reduziuContratacao(atual, plano, adicionais, redundantes);
    const { inativados, reativados } = await ajustarAssentos(tx, clinicaId, pedido.motivo, reduziuContrato, cotasAntes);

    await registrarAuditoria(tx, {
      operadorId: autor.operadorId,
      ip: autor.ip,
      acao: ACOES_BACKOFFICE.TROCAR_ASSINATURA,
      alvoTipo: "Clinica",
      alvoId: clinicaId,
      detalhes: {
        assinaturaId,
        motivo: pedido.motivo,
        observacao: pedido.observacao ?? null,
        antes: atual && paraAuditoria({ ...atual, planoCodigo: atual.plano.codigo }),
        depois: paraAuditoria({
          ...dados,
          planoCodigo: plano.codigo,
          adicionais: adicionais.map((a) => ({
            ...a,
            precoUnitarioContratadoCentavos: a.precoCentavos,
            removerNoFimDoCiclo: false,
          })),
        }),
        adicionaisRemovidos: redundantes.map((a) => a.codigo),
        vinculosInativados: inativados.map((v) => v.id),
        vinculosReativados: reativados.map((v) => v.id),
      },
    });

    return {
      inativados,
      adicionaisRemovidos: redundantes.map(({ codigo, nome }) => ({ codigo, nome })),
      assentosExcedentes: await contarAssentosExcedentes(tx, clinicaId),
    };
  });

  await invalidarEntitlements(clinicaId);
  for (const { usuarioId } of inativados) derrubarSockets(caixaNotificacoes(usuarioId, clinicaId));
  return { assinatura: await obterAssinatura(clinicaId), ...resultado };
}
