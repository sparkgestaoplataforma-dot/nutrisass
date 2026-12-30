import { CODIGOS_ERRO, type ClinicaDisponivel, type Perfil, type TipoClinica } from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";

/**
 * Ponto único de verificação dos vínculos entre identidades globais
 * (`Usuario`, `Paciente`) e clínicas (`ClinicaUsuario`, `ClinicaPaciente`).
 *
 * Regras:
 * - Perfil e tipo da clínica vêm SEMPRE do vínculo, nunca do token ou do cliente.
 * - Somente vínculos de usuário ATIVOS autorizam operações.
 * - O vínculo do paciente autoriza o uso da identidade na clínica; sozinho, ele NÃO
 *   libera acesso a registros históricos de outras clínicas. Isso só acontece, para
 *   LEITURA, com um aceite VIGENTE do termo de compartilhamento solicitado por esta
 *   clínica (`escopoLeituraHistorico`); escrita e exclusão continuam filtradas pelo
 *   `clinicaId` do próprio registro.
 * - Vínculo de paciente encerrado (INATIVO): a clínica lê o próprio histórico,
 *   mas não cria nem altera registros.
 */

export interface VinculoUsuarioAtivo {
  usuarioId: string;
  clinicaId: string;
  email: string;
  perfil: Perfil;
  tipoClinica: TipoClinica;
}

/**
 * Vínculo válido para operar na clínica: vínculo ATIVO em clínica ativa
 * (`Clinica.ativa = false` bloqueia todos os usuários daquela clínica).
 */
export async function buscarVinculoUsuarioAtivo(
  usuarioId: string,
  clinicaId: string,
): Promise<VinculoUsuarioAtivo | null> {
  const vinculo = await prisma.clinicaUsuario.findUnique({
    where: { clinicaId_usuarioId: { clinicaId, usuarioId } },
    select: {
      perfil: true,
      status: true,
      usuario: { select: { email: true } },
      clinica: { select: { tipo: true, ativa: true } },
    },
  });

  if (!vinculo || vinculo.status !== "ATIVO" || vinculo.clinica.ativa === false) return null;

  return {
    usuarioId,
    clinicaId,
    email: vinculo.usuario.email,
    perfil: vinculo.perfil,
    tipoClinica: vinculo.clinica.tipo,
  };
}

/**
 * Clínicas em que o usuário possui vínculo válido (vínculo ATIVO em clínica ativa),
 * com o perfil de cada vínculo — as opções da tela de seleção de clínica.
 */
export async function listarClinicasAtivasDoUsuario(usuarioId: string): Promise<ClinicaDisponivel[]> {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { usuarioId, status: "ATIVO", clinica: { ativa: true } },
    select: {
      perfil: true,
      clinica: { select: { id: true, nome: true, tipo: true, logomarca: true } },
    },
    orderBy: { clinica: { nome: "asc" } },
  });

  return vinculos.map((v) => ({
    clinicaId: v.clinica.id,
    nome: v.clinica.nome,
    logomarca: v.clinica.logomarca,
    perfil: v.perfil,
    tipoClinica: v.clinica.tipo,
  }));
}

declare const marcaTravaDaClinica: unique symbol;

/**
 * Transação que já começou travando a linha da clínica (SAASN-219). Só se obtém pelo
 * `comTravaDaClinica`: o `PrismaClient` global e o `tx` de um `$transaction` comum não têm
 * a marca e não compilam onde este tipo é exigido (ex.: `assertQuota`). Marca só de tipo,
 * sem custo em runtime.
 */
export type TransacaoTravada = Prisma.TransactionClient & { readonly [marcaTravaDaClinica]: true };

/**
 * Bloqueia a linha da clínica até o fim da transação. Interna: use `comTravaDaClinica`,
 * que garante a trava como primeira instrução.
 *
 * `FOR NO KEY UPDATE`, e não `FOR UPDATE`: conflita consigo mesmo (quem trava a mesma
 * clínica continua em fila), mas não conflita com o `FOR KEY SHARE` que o Postgres faz em
 * toda checagem de FK. Com `FOR UPDATE`, todo INSERT com `clinica_id` dessa clínica
 * (agendamento, medida, evolução...) esperava a trava, e um service que gravasse uma
 * linha-filha antes de travar entrava em deadlock com outra requisição igual.
 *
 * Depende do isolamento READ COMMITTED (padrão do Prisma no Postgres): com REPEATABLE READ,
 * as leituras depois da trava veriam o snapshot de antes da transação concorrente.
 */
async function travarClinica(tx: Prisma.TransactionClient, clinicaId: string): Promise<void> {
  const linhas = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "clinicas" WHERE "id" = ${clinicaId} FOR NO KEY UPDATE`;
  // Sem linha não há trava nenhuma: o callback rodaria sem serializar nada (SAASN-225).
  if (linhas.length === 0) {
    throw new AppError("Clínica não encontrada", 404);
  }
}

/**
 * Prazo da transação travada (SAASN-225). A espera pela trava conta no `timeout`: com duas
 * gravações demoradas na mesma clínica, a segunda espera a primeira inteira. O padrão do
 * Prisma (5 s) estourava cedo demais; o P2028 de quem ainda assim passar do prazo vira 503
 * "tente novamente" no `errorHandler` (`prisma-errors.ts`).
 */
export const PRAZO_TRANSACAO_TRAVADA = { maxWait: 5_000, timeout: 15_000 } as const;

/**
 * Clínica que cada transação travou (SAASN-225). A marca de `TransacaoTravada` é só de tipo;
 * este registro permite conferir em runtime que quem conta (ex.: `assertQuota`) usa a mesma
 * clínica que foi travada. `WeakMap`: a entrada some junto com o `tx`.
 */
const clinicaTravadaPorTransacao = new WeakMap<object, string>();

/**
 * Marca o `tx` como travado na clínica. Uso restrito: só o `comTravaDaClinica`, que já travou
 * a linha, e o helper de specs `comoTransacaoTravada`. Chamar em outro lugar fura a trava.
 */
export function registrarClinicaTravada(tx: Prisma.TransactionClient, clinicaId: string): TransacaoTravada {
  clinicaTravadaPorTransacao.set(tx, clinicaId);
  return tx as TransacaoTravada;
}

/**
 * Garante que `clinicaId` é a clínica travada por este `tx` (SAASN-225): travar a clínica A
 * e contar a B não serializa nada. Erro interno (500): é bug de quem chamou, nunca do usuário.
 */
export function garantirClinicaTravada(tx: TransacaoTravada, clinicaId: string): void {
  const travada = clinicaTravadaPorTransacao.get(tx);
  if (travada !== clinicaId) {
    throw new Error(
      `Trava da clínica: a operação é na clínica ${clinicaId}, mas a transação travou ${travada ?? "nenhuma clínica"}.`,
    );
  }
}

/**
 * Abre a transação com a clínica travada (SAASN-219). A trava é a **primeira instrução** da
 * transação: nada é gravado antes dela. Serializa as operações que dependem da composição
 * da clínica (quem é o proprietário, quantos administradores restam, troca de modo, cotas
 * do `assertQuota`): a segunda requisição simultânea espera a primeira terminar e já lê o
 * estado atualizado. Um erro no callback rejeita a promessa e desfaz a transação inteira.
 */
export function comTravaDaClinica<T>(
  clinicaId: string,
  fn: (tx: TransacaoTravada) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await travarClinica(tx, clinicaId);
    return fn(registrarClinicaTravada(tx, clinicaId));
  }, PRAZO_TRANSACAO_TRAVADA);
}

/**
 * Perfil do ator relido com a clínica já travada (SAASN-214). O perfil da sessão
 * (`req.user.perfil`) é lido pelo authMiddleware antes da trava: se uma transferência de
 * propriedade terminar enquanto a requisição espera, ele já está velho. Toda decisão de
 * permissão tomada com a clínica travada usa este perfil. Vínculo ausente ou não ATIVO, ou
 * clínica suspensa enquanto a requisição esperava (SAASN-251) → 403 `VINCULO_INATIVO`, o mesmo
 * do authMiddleware: a tela volta para a seleção de clínica.
 */
export async function relerPerfilDoAtor(
  tx: Prisma.TransactionClient,
  clinicaId: string,
  usuarioId: string,
): Promise<Perfil> {
  const vinculo = await tx.clinicaUsuario.findUnique({
    where: { clinicaId_usuarioId: { clinicaId, usuarioId } },
    select: { perfil: true, status: true, clinica: { select: { ativa: true } } },
  });
  if (vinculo?.status !== "ATIVO" || vinculo.clinica.ativa === false) {
    throw new AppError(
      "Seu acesso a esta clínica foi encerrado. Selecione outra clínica.",
      403,
      CODIGOS_ERRO.VINCULO_INATIVO,
    );
  }
  return vinculo.perfil;
}

/**
 * Garante que o profissional informado possui vínculo ATIVO com a clínica e um
 * dos perfis permitidos. Responde 404 para não revelar identidades de outras clínicas.
 */
export async function garantirProfissionalVinculado(
  usuarioId: string,
  clinicaId: string,
  perfisPermitidos: readonly Perfil[],
): Promise<VinculoUsuarioAtivo> {
  const vinculo = await buscarVinculoUsuarioAtivo(usuarioId, clinicaId);
  if (!vinculo || !perfisPermitidos.includes(vinculo.perfil)) {
    throw new AppError("Profissional não encontrado", 404);
  }
  return vinculo;
}

/**
 * Garante que o paciente (identidade global) possui vínculo com a clínica.
 * - Padrão (escrita): exige vínculo ATIVO.
 * - `{ permitirEncerrado: true }` (leitura do histórico da própria clínica): aceita
 *   também vínculo INATIVO.
 * Responde 404 para não revelar a existência do paciente em outras clínicas.
 */
export async function garantirPacienteVinculado(
  pacienteId: string,
  clinicaId: string,
  opcoes: { permitirEncerrado?: boolean } = {},
): Promise<void> {
  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
    select: { status: true },
  });

  const permitido =
    vinculo?.status === "ATIVO" ||
    (opcoes.permitirEncerrado === true && vinculo?.status === "INATIVO");

  if (!permitido) throw new AppError("Paciente não encontrado", 404);
}

/**
 * Filtro Prisma de LEITURA do histórico clínico de um paciente (evoluções, medidas,
 * exames, avaliações e planos alimentares), comum a todos os modelos históricos.
 */
export interface EscopoHistorico {
  pacienteId: string;
  /**
   * Clínica da sessão (somente o próprio histórico). Ausente quando o paciente
   * autorizou esta clínica a consultar TODO o histórico (de qualquer clínica de origem).
   */
  clinicaId?: string;
}

/**
 * Aceite VIGENTE do termo de compartilhamento: concedido pelo paciente à clínica
 * solicitante informada, ainda não revogado. O aceite concedido a uma clínica nunca
 * autoriza outra.
 */
export function filtroAceiteCompartilhamentoVigente(
  pacienteId: string,
  clinicaSolicitanteId: string,
): Prisma.AceiteTermoWhereInput {
  return {
    pacienteId,
    clinicaSolicitanteId,
    status: "ACEITO",
    revogadoEm: null,
    termo: { tipo: "COMPARTILHAMENTO_DE_DADOS_PACIENTE" },
  };
}

/** Indica se o paciente autorizou a clínica a consultar todo o seu histórico clínico. */
export async function compartilhamentoHistoricoAutorizado(
  pacienteId: string,
  clinicaId: string,
): Promise<boolean> {
  const aceite = await prisma.aceiteTermo.findFirst({
    where: filtroAceiteCompartilhamentoVigente(pacienteId, clinicaId),
    select: { id: true },
  });
  return aceite != null;
}

/**
 * Define quais registros históricos a clínica da sessão pode CONSULTAR:
 * - exige vínculo do paciente com a clínica da sessão (ATIVO ou encerrado), senão 404;
 * - padrão: somente os registros da própria clínica (`clinicaId` do registro);
 * - com aceite VIGENTE do termo de compartilhamento solicitado por ESTA clínica e
 *   vínculo ATIVO: todo o histórico do paciente, independentemente da clínica que
 *   originou cada registro (a origem continua no `clinicaId` de cada registro).
 *
 * A autorização é consultada a cada leitura: a revogação vale imediatamente.
 * Vale apenas para leitura. Edição e exclusão continuam restritas ao `clinicaId` do
 * próprio registro: a clínica de origem segue sendo a proprietária.
 */
export async function escopoLeituraHistorico(
  pacienteId: string,
  clinicaId: string,
): Promise<EscopoHistorico> {
  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: { clinicaId_pacienteId: { clinicaId, pacienteId } },
    select: { status: true },
  });
  if (!vinculo) throw new AppError("Paciente não encontrado", 404);

  if (vinculo.status !== "ATIVO") return { pacienteId, clinicaId };

  return (await compartilhamentoHistoricoAutorizado(pacienteId, clinicaId))
    ? { pacienteId }
    : { pacienteId, clinicaId };
}

/**
 * Escopo de leitura de UM registro por id. Sem o paciente informado, a leitura fica
 * restrita à própria clínica; com ele, segue a autorização (`escopoLeituraHistorico`)
 * e o registro precisa pertencer a esse paciente.
 */
export async function escopoLeituraRegistro(
  clinicaId: string,
  pacienteId?: string,
): Promise<{ clinicaId?: string; pacienteId?: string }> {
  return pacienteId ? escopoLeituraHistorico(pacienteId, clinicaId) : { clinicaId };
}

/** Nome da clínica de origem do registro, para identificar históricos compartilhados. */
export const incluirClinicaDeOrigem = { clinica: { select: { nome: true } } } as const;

/**
 * Relação `paciente` de um registro da clínica com os dados cadastrais vindos da
 * ficha DESTA clínica (`ClinicaPaciente`), nunca de `Paciente` nem de outra clínica.
 * Use com `fichaDoPaciente` para achatar o resultado no formato `{ id, ...campos }`.
 */
export function pacienteNaClinica<S extends Prisma.ClinicaPacienteSelect>(clinicaId: string, campos: S) {
  return {
    select: {
      id: true,
      vinculos: { where: { clinicaId }, select: campos, take: 1 },
    },
  } as const;
}

/** Achata `{ id, vinculos: [ficha] }` em `{ id, ...ficha }`. */
export function fichaDoPaciente<P extends { vinculos: object[] }>(
  paciente: P,
): Omit<P, "vinculos"> & P["vinculos"][number] {
  const { vinculos, ...identidade } = paciente;
  return { ...identidade, ...vinculos[0] };
}
