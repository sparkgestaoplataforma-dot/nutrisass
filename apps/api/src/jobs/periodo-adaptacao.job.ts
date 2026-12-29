import { variaveisAusentesDoJob } from "@/config/validar-env-job";
import { prisma } from "@/shared/providers/prisma";
import { redis } from "@/shared/providers/redis";
import { executarRotinaDeAdaptacao } from "@/modules/assinaturas/infra/rotina-adaptacao.service";

/**
 * Ponto de entrada do job diário do período de adaptação (SAASN-256): `npm run job:adaptacao`,
 * sobre o build. Roda uma vez e termina; quem agenda é o cron do Railway, às 6h de Brasília
 * (9h UTC). Sai com código 1 se faltar configuração ou se alguma clínica falhou, para o cron acusar.
 */
try {
  const ausentes = variaveisAusentesDoJob(process.env);
  if (ausentes.length > 0) {
    console.error(`[Adaptação] O job não rodou. Defina: ${ausentes.join(", ")}.`);
    process.exitCode = 1;
  } else {
    const { clinicas, falhas } = await executarRotinaDeAdaptacao();
    console.log(`[Adaptação] ${clinicas} clínicas verificadas, ${falhas} com falha.`);
    if (falhas > 0) process.exitCode = 1;
  }
} catch (erro) {
  console.error("[Adaptação] O job parou antes do fim:", erro instanceof Error ? erro.name : "erro desconhecido");
  process.exitCode = 1;
} finally {
  // Conexão aberta seguraria o processo.
  await prisma.$disconnect();
  redis?.disconnect();
}
