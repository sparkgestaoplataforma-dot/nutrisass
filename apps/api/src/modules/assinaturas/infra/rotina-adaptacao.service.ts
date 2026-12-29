import { TipoEmail } from "@nutricao/shared";
import { env } from "@/config/env";
import { pedirDerrubadaDeSockets } from "@/shared/providers/derrubar-sockets";
import { enviarEmail } from "@/shared/providers/email";
import { prisma } from "@/shared/providers/prisma";
import {
  avisoDevido,
  COLUNA_DO_AVISO,
  diasRestantes,
  foiAvisado,
  type AvisoAdaptacao,
} from "@/modules/assinaturas/domain/avisos-adaptacao";
import { emailPeriodoAdaptacao } from "@/modules/assinaturas/infra/adaptacao.emails";
import {
  aplicarDowngradeSuave,
  avaliarAdaptacao,
  encerrarAdaptacao,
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

    if (diasRestantes(agora, periodo.fimEm) < 0) {
      if (foiAvisado(periodo)) {
        const inativados = await aplicarDowngradeSuave(tx, clinicaId, agora);
        await encerrarAdaptacao(tx, clinicaId, "DOWNGRADE_APLICADO", agora);
        return { inativados, pendente: null };
      }
      console.error(`[Adaptação] Clínica ${clinicaId}: o prazo venceu sem nenhum aviso entregue e recomeça hoje.`);
      periodo = { ...periodo, fimEm: await recomecarPrazo(tx, clinicaId, agora) };
    }

    const dias = diasRestantes(agora, periodo.fimEm);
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

/** Envia e só então grava a coluna: o aviso que falhou é tentado de novo na próxima execução. */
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
      chaveIdempotencia: `adaptacao:${periodo.id}:${aviso}`,
    }),
    TipoEmail.PERIODO_ADAPTACAO,
  );
  if (!enviado) throw new FalhaDaRotina(`aviso ${aviso} não enviado`);
  await prisma.periodoAdaptacaoClinica.updateMany({
    where: { id: periodo.id, clinicaId },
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
      where: { ativa: true },
      select: { id: true },
      orderBy: { id: "asc" },
      take: LOTE_DE_CLINICAS,
      ...(ultima && { cursor: { id: ultima }, skip: 1 }),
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
