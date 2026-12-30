import { TipoEmail } from "@nutricao/shared";
import { env } from "@/config/env";
import { pedirDerrubadaDeSockets } from "@/shared/providers/derrubar-sockets";
import { enviarEmail } from "@/shared/providers/email";
import { prisma } from "@/shared/providers/prisma";
import {
  avisoDevido,
  COLUNA_DO_AVISO,
  diasRestantes,
  perdeuAVespera,
  perdeuOInicio,
  type AvisoAdaptacao,
} from "@/modules/assinaturas/domain/avisos-adaptacao";
import { emailPeriodoAdaptacao } from "@/modules/assinaturas/infra/adaptacao.emails";
import {
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
  prorrogarPrazo,
  recomecarPrazo,
  type PeriodoAberto,
  type VinculoAlterado,
} from "@/modules/assinaturas/infra/adaptacao.service";
import { invalidarEntitlements } from "@/modules/assinaturas/infra/entitlements.service";
import { caixaNotificacoes } from "@/modules/notificacoes/infra/notificacoes.service";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";

/**
 * Rotina diária do período de adaptação (SAASN-256, regra 05 §4.3): detecta quem ficou acima do
 * limite de assentos, avisa o proprietário e aplica o downgrade suave no fim do prazo. Pode rodar
 * mais de uma vez no dia sem repetir aviso nem inativação. Os logs levam só ids.
 */

const LOTE_DE_CLINICAS = 100;

interface AvisoPendente {
  periodo: PeriodoAberto;
  aviso: AvisoAdaptacao;
  dias: number;
  clinicaNome: string;
  /** `null` = clínica sem proprietário ativo. */
  proprietario: { nome: string; email: string } | null;
}

/** O que falta fazer depois do commit. */
interface Pendencias {
  inativados: VinculoAlterado[];
  pendente: AvisoPendente | null;
}

/** Com a clínica travada: abre, encerra ou vence o período, e diz que aviso sai hoje. */
function ajustarPeriodo(clinicaId: string, agora: Date): Promise<Pendencias> {
  return comTravaDaClinica(clinicaId, async (tx) => {
    const nada: Pendencias = { inativados: [], pendente: null };
    const clinica = await tx.clinica.findUnique({ where: { id: clinicaId }, select: { nome: true, ativa: true } });
    if (!clinica?.ativa) return nada;

    let periodo = await avaliarAdaptacao(tx, clinicaId, agora);
    if (!periodo) return nada;

    let dias = diasRestantes(agora, periodo.fimEm);
    if (perdeuOInicio(dias, periodo)) {
      console.error(`[Adaptação] Clínica ${clinicaId}: o aviso de início não saiu a tempo, e o prazo recomeça hoje.`);
      periodo = { ...periodo, ...(await recomecarPrazo(tx, clinicaId, agora)) };
      dias = diasRestantes(agora, periodo.fimEm);
    } else if (perdeuAVespera(dias, periodo)) {
      console.error(`[Adaptação] Clínica ${clinicaId}: o prazo venceu sem o aviso de 1 dia, e ganha mais 7 dias.`);
      periodo = { ...periodo, ...(await prorrogarPrazo(tx, clinicaId, agora)) };
      dias = diasRestantes(agora, periodo.fimEm);
    }
    if (dias < 0) {
      const inativados = await aplicarDowngradeSuave(tx, clinicaId, agora);
      await encerrarAdaptacao(tx, clinicaId, "DOWNGRADE_APLICADO", agora);
      return { inativados, pendente: null };
    }

    const aviso = avisoDevido(dias, periodo);
    if (!aviso) return nada;
    const vinculo = await tx.clinicaUsuario.findFirst({
      where: { clinicaId, perfil: "PROPRIETARIO", status: "ATIVO" },
      select: { usuario: { select: { nome: true, email: true } } },
    });
    return {
      inativados: [],
      pendente: { periodo, aviso, dias, clinicaNome: clinica.nome, proprietario: vinculo?.usuario ?? null },
    };
  });
}

/**
 * Envia e só então grava a coluna: o aviso que falhou é tentado de novo na próxima execução. Grava só
 * no prazo que o e-mail anunciou: se ele recomeçou durante o envio, os avisos do novo ainda vão sair.
 */
async function avisar(clinicaId: string, pendente: AvisoPendente, agora: Date): Promise<void> {
  const { periodo, aviso, dias, clinicaNome, proprietario } = pendente;
  if (!proprietario) throw new FalhaDaRotina("sem proprietário ativo para avisar");
  const enviado = await enviarEmail(
    emailPeriodoAdaptacao({
      para: proprietario.email,
      nome: proprietario.nome,
      clinicaNome,
      excedentes: periodo.excedentes,
      fimEm: periodo.fimEm,
      dias,
      link: `${env.APP_WEB_URL}/configuracoes`,
      // Com o instante do fim: o prazo pode recomeçar no mesmo dia, e o provedor recusaria a chave
      // repetida com outro texto.
      chaveIdempotencia: `adaptacao:${periodo.id}:${aviso}:${periodo.fimEm.toISOString()}`,
    }),
    TipoEmail.PERIODO_ADAPTACAO,
  );
  if (!enviado) throw new FalhaDaRotina(`aviso ${aviso} não enviado`);
  await prisma.periodoAdaptacaoClinica.updateMany({
    where: { id: periodo.id, clinicaId, fimEm: periodo.fimEm, encerradoEm: null },
    data: { [COLUNA_DO_AVISO[aviso]]: agora },
  });
}

/** Falha com texto escrito aqui, seguro para o log. Dos outros erros, só o nome é logado. */
class FalhaDaRotina extends Error {}

async function processarClinica(clinicaId: string, agora: Date): Promise<void> {
  const { inativados, pendente } = await ajustarPeriodo(clinicaId, agora);
  if (inativados.length > 0) {
    await invalidarEntitlements(clinicaId);
    for (const { usuarioId } of inativados) await pedirDerrubadaDeSockets(caixaNotificacoes(usuarioId, clinicaId));
  }
  if (pendente) await avisar(clinicaId, pendente, agora);
}

/** Percorre as clínicas não suspensas. O erro de uma é contado e não para as outras. */
export async function executarRotinaDeAdaptacao(agora = new Date()): Promise<{ clinicas: number; falhas: number }> {
  let clinicas = 0;
  let falhas = 0;
  let ultima: string | undefined;
  for (;;) {
    const lote = await prisma.clinica.findMany({
      // Pelo valor do id, e não por `cursor`: se a última do lote fosse suspensa, a seguinte seria pulada.
      where: { ativa: true, ...(ultima && { id: { gt: ultima } }) },
      select: { id: true },
      orderBy: { id: "asc" },
      take: LOTE_DE_CLINICAS,
    });
    for (const { id } of lote) {
      try {
        await processarClinica(id, agora);
      } catch (erro) {
        falhas += 1;
        const motivo = erro instanceof FalhaDaRotina ? erro.message : erro instanceof Error ? erro.name : "erro desconhecido";
        console.error(`[Adaptação] Falha na clínica ${id}: ${motivo}`);
      }
    }
    clinicas += lote.length;
    if (lote.length < LOTE_DE_CLINICAS) return { clinicas, falhas };
    ultima = lote.at(-1)!.id;
  }
}
