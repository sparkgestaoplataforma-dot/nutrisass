import { StatusAssinatura, type MetricasBackoffice } from "@nutricao/shared";
import { prisma } from "@/shared/providers/prisma";
import { inicioDoMes, mesEmBrasilia, ultimosMeses } from "@/shared/utils/mes-brasilia";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";
import { calcularMrr, type Mrr } from "@/modules/backoffice/domain/calcular-mrr";

/**
 * Métricas da plataforma (SAASN-249, F3.5). LGPD (regra 05 §5): só números agregados; nenhum
 * `select` daqui lê nome de clínica, usuário ou paciente. Não há histórico de MRR: o banco só
 * guarda o preço contratado atual.
 */

const MESES_DO_HISTORICO = 12;

async function lerMrr(): Promise<Mrr> {
  const assinaturas = await prisma.assinaturaClinica.findMany({
    where: { status: { not: StatusAssinatura.GRATUITO }, clinica: { ativa: true } },
    select: {
      status: true,
      precoContratadoCentavos: true,
      clinica: { select: { ativa: true } },
      adicionais: { select: { quantidade: true, precoUnitarioContratadoCentavos: true } },
    },
  });
  return calcularMrr(assinaturas.map(({ clinica, ...a }) => ({ ...a, clinicaAtiva: clinica.ativa })));
}

/** Clínicas por plano e por status. A que não tem assinatura vale como Gratuito (regra 05 §1). */
async function lerDistribuicao(): Promise<Pick<MetricasBackoffice, "porPlano" | "porStatus">> {
  const [planos, status, semAssinatura] = await Promise.all([
    prisma.plano.findMany({
      select: { codigo: true, nome: true, _count: { select: { assinaturas: true } } },
      orderBy: [{ ordemExibicao: "asc" }, { codigo: "asc" }],
    }),
    prisma.assinaturaClinica.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.clinica.count({ where: { assinatura: null } }),
  ]);
  const porStatus = new Map(status.map((s) => [s.status, s._count._all]));

  return {
    porPlano: planos.map(({ codigo, nome, _count }) => ({
      codigo,
      nome,
      clinicas: _count.assinaturas + (codigo === CODIGO_PLANO_GRATUITO ? semAssinatura : 0),
    })),
    porStatus: Object.values(StatusAssinatura).map((s) => ({
      status: s,
      clinicas: (porStatus.get(s) ?? 0) + (s === StatusAssinatura.GRATUITO ? semAssinatura : 0),
    })),
  };
}

async function lerNovasClinicas(meses: string[]): Promise<MetricasBackoffice["novasClinicasPorMes"]> {
  const clinicas = await prisma.clinica.findMany({
    where: { criadoEm: { gte: inicioDoMes(meses[0]!) } },
    select: { criadoEm: true },
  });
  const porMes = new Map(meses.map((mes) => [mes, 0]));
  for (const { criadoEm } of clinicas) {
    const mes = mesEmBrasilia(criadoEm);
    // Fora da janela só se a virada do mês cair entre o cálculo dos meses e a leitura.
    if (porMes.has(mes)) porMes.set(mes, porMes.get(mes)! + 1);
  }
  return [...porMes].map(([mes, total]) => ({ mes, clinicas: total }));
}

async function lerEmails(meses: string[]): Promise<MetricasBackoffice["emails"]> {
  const linhas = await prisma.usoEmailMensal.findMany({
    where: { competencia: { in: meses } },
    select: { competencia: true, tipo: true, enviados: true, falhas: true },
    orderBy: [{ competencia: "asc" }, { tipo: "asc" }],
  });
  return linhas.map(({ competencia, ...contagem }) => ({ mes: competencia, ...contagem }));
}

export async function obterMetricas(): Promise<MetricasBackoffice> {
  const agora = new Date();
  const meses = ultimosMeses(agora, MESES_DO_HISTORICO);

  const [mrr, ativas, suspensas, distribuicao, cortesiasVigentes, novasClinicasPorMes, emails] = await Promise.all([
    lerMrr(),
    prisma.clinica.count({ where: { ativa: true } }),
    prisma.clinica.count({ where: { ativa: false } }),
    lerDistribuicao(),
    // Mesmo critério do motor de limites.
    prisma.cortesiaClinica.count({ where: { OR: [{ validoAte: null }, { validoAte: { gt: agora } }] } }),
    lerNovasClinicas(meses),
    lerEmails(meses),
  ]);

  return {
    ...mrr,
    clinicas: { total: ativas + suspensas, ativas, suspensas },
    ...distribuicao,
    cortesiasVigentes,
    novasClinicasPorMes,
    emails,
  };
}
