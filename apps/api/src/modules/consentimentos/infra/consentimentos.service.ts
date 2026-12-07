import jwt from "jsonwebtoken";
import {
  normalizarCpf,
  type DecidirConsentimentoInput,
  type DecisaoConsentimentoResponse,
  type RevogarConsentimentoInput,
  type SituacaoCompartilhamentoHistorico,
  type SolicitacaoConsentimentoResponse,
  type TermoConsentimentoApresentado,
  type TipoTermo,
  type VerificarIdentidadeConsentimentoInput,
} from "@nutricao/shared";
import { env } from "@/config/env";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import { gerarToken, hashToken } from "@/shared/utils/token";
import { enviarEmail } from "@/shared/providers/email";
import {
  filtroAceiteCompartilhamentoVigente,
  garantirPacienteVinculado,
} from "@/modules/vinculos/infra/vinculos.service";
import { emailLinkRevogacao, emailSolicitacaoCompartilhamento } from "./consentimentos.emails.js";

/**
 * Termo de compartilhamento do histórico clínico (consentimento do paciente).
 *
 * - A CLÍNICA solicita (`criarSolicitacaoCompartilhamento`): cria uma `AssinaturaTermo`
 *   PENDENTE e envia o link ao e-mail de IDENTIDADE do paciente (`Paciente.email`,
 *   que a clínica solicitante não controla).
 * - O PACIENTE, pelo link público, confirma CPF + data de nascimento, lê o termo e
 *   aceita ou recusa. A posse do link, sozinha, não comprova a identidade.
 * - O aceite autoriza SOMENTE a clínica solicitante a consultar TODO o histórico do
 *   paciente (`escopoLeituraHistorico`), até ser revogado pelo próprio paciente pelo
 *   link de revogação. Nenhuma clínica revoga o aceite em nome do paciente.
 *
 * Tokens: 256 bits aleatórios (`randomBytes`), armazenados apenas como SHA-256, de
 * uso único, com validade, nunca registrados em log. Falhas de verificação de
 * identidade são contadas por solicitação (bloqueio após `MAX_TENTATIVAS`), além do
 * limite por IP nas rotas. Toda falha de link responde a mesma mensagem genérica.
 */

const TIPO_COMPARTILHAMENTO: TipoTermo = "COMPARTILHAMENTO_DE_DADOS_PACIENTE";
export const MAX_TENTATIVAS_IDENTIDADE = 5;
const VALIDADE_COMPROVANTE = "15m";
const TIPO_COMPROVANTE = "consentimento-identidade";

const MENSAGEM_LINK_INVALIDO = "Este link é inválido, expirou ou já foi utilizado.";
const MENSAGEM_IDENTIDADE_NAO_CONFERE = "Os dados informados não conferem com o cadastro.";

function linkInvalido(): AppError {
  return new AppError(MENSAGEM_LINK_INVALIDO, 404);
}

// ---------------------------------------------------------------------------
// Tokens (geração e hash compartilhados em `@/shared/utils/token`)
// ---------------------------------------------------------------------------

export { gerarToken, hashToken };

function linkConsentimento(token: string): string {
  return `${env.APP_WEB_URL}/consentimento/${token}`;
}

function linkRevogacao(token: string): string {
  return `${env.APP_WEB_URL}/consentimento/revogar/${token}`;
}

// ---------------------------------------------------------------------------
// Regras de domínio
// ---------------------------------------------------------------------------

interface Partes {
  pacienteId?: string | null;
  clinicaId?: string | null;
  usuarioId?: string | null;
  clinicaSolicitanteId?: string | null;
}

/**
 * Combinações válidas de signatário/solicitante por tipo de termo. O banco garante
 * ao menos um signatário (CHECK); o domínio garante a combinação exata.
 * - Compartilhamento de dados do paciente: assinado SOMENTE pelo paciente, a pedido
 *   de uma clínica.
 */
export function validarPartesAssinatura(tipo: TipoTermo, partes: Partes): void {
  if (tipo === "COMPARTILHAMENTO_DE_DADOS_PACIENTE") {
    const valido =
      !!partes.pacienteId && !!partes.clinicaSolicitanteId && !partes.clinicaId && !partes.usuarioId;
    if (!valido) {
      throw new AppError("Destinatários inválidos para o termo de compartilhamento", 400);
    }
  }
}

/** Data pura (UTC) no formato `YYYY-MM-DD`. */
function dataIso(data: Date): string {
  return data.toISOString().slice(0, 10);
}

/** CPF e data de nascimento informados conferem com a identidade global. */
export function identidadeConfere(
  paciente: { cpf: string | null; dataNascimento: Date | null },
  informado: { cpf: string; dataNascimento: string },
): boolean {
  if (!paciente.cpf || !paciente.dataNascimento) return false;
  return (
    normalizarCpf(informado.cpf) === paciente.cpf &&
    dataIso(paciente.dataNascimento) === informado.dataNascimento
  );
}

interface EstadoSolicitacao {
  status: string;
  utilizadoEm: Date | null;
  revogadoEm: Date | null;
  expiraEm: Date;
  tentativasFalhas: number;
}

/** Solicitação ainda pode receber a decisão do paciente. */
export function solicitacaoUtilizavel(s: EstadoSolicitacao, agora: Date): boolean {
  return (
    s.status === "PENDENTE" &&
    s.utilizadoEm === null &&
    s.revogadoEm === null &&
    s.expiraEm.getTime() > agora.getTime() &&
    s.tentativasFalhas < MAX_TENTATIVAS_IDENTIDADE
  );
}

/** Condição atômica (WHERE) equivalente a `solicitacaoUtilizavel`. */
function ondeUtilizavel(id: string, tokenHash: string, agora: Date): Prisma.AssinaturaTermoWhereInput {
  return {
    id,
    tokenHash,
    status: "PENDENTE",
    utilizadoEm: null,
    revogadoEm: null,
    expiraEm: { gt: agora },
    tentativasFalhas: { lt: MAX_TENTATIVAS_IDENTIDADE },
  };
}

/** Marca como EXPIRADA uma solicitação pendente vencida (sem efeito nos demais estados). */
async function marcarExpirada(id: string, agora: Date): Promise<void> {
  await prisma.assinaturaTermo.updateMany({
    where: { id, status: "PENDENTE", expiraEm: { lte: agora } },
    data: { status: "EXPIRADO" },
  });
}

async function registrarFalhaIdentidade(id: string): Promise<void> {
  await prisma.assinaturaTermo.updateMany({
    where: { id },
    data: { tentativasFalhas: { increment: 1 } },
  });
}

// ---------------------------------------------------------------------------
// Clínica: solicitação e situação
// ---------------------------------------------------------------------------

export type ResultadoSolicitacao =
  | { situacao: "JA_AUTORIZADO" }
  | { situacao: "SOLICITADO"; assinaturaId: string; token: string; expiraEm: Date };

/**
 * Cria a solicitação PENDENTE dentro da transação do chamador (ex.: junto com a
 * criação do vínculo). Não envia e-mail — o envio acontece após o commit.
 * - Aceite vigente para esta clínica: nada é criado (`JA_AUTORIZADO`).
 * - Solicitações pendentes anteriores do mesmo contexto deixam de valer (EXPIRADO se
 *   vencidas; senão canceladas = REVOGADO sem aceite): só o link mais recente vale.
 * - Concorrência: o índice único parcial garante uma única PENDENTE por contexto.
 */
export async function criarSolicitacaoCompartilhamento(
  tx: Prisma.TransactionClient,
  dados: { pacienteId: string; clinicaSolicitanteId: string; solicitadoPorUsuarioId: string },
): Promise<ResultadoSolicitacao> {
  const { pacienteId, clinicaSolicitanteId, solicitadoPorUsuarioId } = dados;
  validarPartesAssinatura(TIPO_COMPARTILHAMENTO, { pacienteId, clinicaSolicitanteId });

  const aceiteVigente = await tx.assinaturaTermo.findFirst({
    where: filtroAceiteCompartilhamentoVigente(pacienteId, clinicaSolicitanteId),
    select: { id: true },
  });
  if (aceiteVigente) return { situacao: "JA_AUTORIZADO" };

  const termo = await tx.termo.findFirst({
    where: { tipo: TIPO_COMPARTILHAMENTO, ativo: true },
    select: { id: true, versao: true, conteudo: true },
  });
  if (!termo) throw new AppError("Termo de compartilhamento indisponível", 503);

  const agora = new Date();
  const pendentesDoContexto: Prisma.AssinaturaTermoWhereInput = {
    pacienteId,
    clinicaSolicitanteId,
    status: "PENDENTE",
    termo: { tipo: TIPO_COMPARTILHAMENTO },
  };
  await tx.assinaturaTermo.updateMany({
    where: { ...pendentesDoContexto, expiraEm: { lte: agora } },
    data: { status: "EXPIRADO" },
  });
  await tx.assinaturaTermo.updateMany({
    where: pendentesDoContexto,
    data: { status: "REVOGADO", revogadoEm: agora },
  });

  const { token, hash } = gerarToken();
  const expiraEm = new Date(agora.getTime() + env.CONSENTIMENTO_VALIDADE_HORAS * 60 * 60 * 1000);

  let assinaturaId: string;
  try {
    ({ id: assinaturaId } = await tx.assinaturaTermo.create({
      data: {
        termoId: termo.id,
        pacienteId,
        clinicaSolicitanteId,
        solicitadoPorUsuarioId,
        tokenHash: hash,
        expiraEm,
        status: "PENDENTE",
        versaoTermo: termo.versao,
        conteudoTermo: termo.conteudo,
      },
      select: { id: true },
    }));
  } catch (err) {
    if (isViolacaoUnicidade(err)) {
      throw new AppError("Já existe uma solicitação de autorização em andamento", 409);
    }
    throw err;
  }

  return { situacao: "SOLICITADO", assinaturaId, token, expiraEm };
}

/**
 * Envia o link ao e-mail de IDENTIDADE do paciente. Devolve `false` quando o paciente
 * não tem e-mail de identidade ou o envio falha: a solicitação continua PENDENTE (o
 * e-mail não concede nada) e a clínica pode solicitar novamente. A chave de
 * idempotência garante no máximo um e-mail por solicitação, mesmo em retentativas.
 */
export async function enviarSolicitacaoPorEmail(dados: {
  assinaturaId: string;
  pacienteId: string;
  clinicaSolicitanteId: string;
  token: string;
  expiraEm: Date;
}): Promise<boolean> {
  const [paciente, clinica] = await Promise.all([
    prisma.paciente.findUnique({ where: { id: dados.pacienteId }, select: { email: true } }),
    prisma.clinica.findUnique({ where: { id: dados.clinicaSolicitanteId }, select: { nome: true } }),
  ]);
  if (!paciente?.email || !clinica) return false;

  return enviarEmail(
    emailSolicitacaoCompartilhamento({
      para: paciente.email,
      clinicaNome: clinica.nome,
      link: linkConsentimento(dados.token),
      expiraEm: dados.expiraEm,
      chaveIdempotencia: `consentimento-solicitacao/${dados.assinaturaId}`,
    }),
  );
}

/** Solicita (ou solicita novamente) a autorização para um paciente vinculado à clínica. */
export async function solicitarCompartilhamento(
  pacienteId: string,
  clinicaId: string,
  usuarioId: string,
): Promise<SolicitacaoConsentimentoResponse> {
  await garantirPacienteVinculado(pacienteId, clinicaId);

  const resultado = await prisma.$transaction((tx) =>
    criarSolicitacaoCompartilhamento(tx, {
      pacienteId,
      clinicaSolicitanteId: clinicaId,
      solicitadoPorUsuarioId: usuarioId,
    }),
  );

  if (resultado.situacao === "JA_AUTORIZADO") {
    return { situacao: "JA_AUTORIZADO", emailEnviado: false };
  }

  const emailEnviado = await enviarSolicitacaoPorEmail({
    assinaturaId: resultado.assinaturaId,
    pacienteId,
    clinicaSolicitanteId: clinicaId,
    token: resultado.token,
    expiraEm: resultado.expiraEm,
  });
  return { situacao: "SOLICITADO", emailEnviado };
}

/** Situação da autorização deste paciente PARA a clínica da sessão (somente a própria). */
export async function situacaoCompartilhamento(
  pacienteId: string,
  clinicaId: string,
): Promise<SituacaoCompartilhamentoHistorico> {
  await garantirPacienteVinculado(pacienteId, clinicaId, { permitirEncerrado: true });

  const ultima = await prisma.assinaturaTermo.findFirst({
    where: { pacienteId, clinicaSolicitanteId: clinicaId, termo: { tipo: TIPO_COMPARTILHAMENTO } },
    orderBy: { criadoEm: "desc" },
    select: { status: true, expiraEm: true },
  });

  if (!ultima) return "NAO_SOLICITADO";
  switch (ultima.status) {
    case "ACEITO":
      return "AUTORIZADO";
    case "PENDENTE":
      return ultima.expiraEm.getTime() > Date.now() ? "PENDENTE" : "EXPIRADO";
    default:
      return ultima.status;
  }
}

// ---------------------------------------------------------------------------
// Paciente: fluxo público do link de decisão
// ---------------------------------------------------------------------------

/** Origem da requisição do paciente (auditoria da decisão). */
export interface OrigemRequisicao {
  ip: string | null;
  userAgent: string | null;
}

const selectSolicitacao = {
  id: true,
  status: true,
  utilizadoEm: true,
  revogadoEm: true,
  expiraEm: true,
  tentativasFalhas: true,
  versaoTermo: true,
  conteudoTermo: true,
  termo: { select: { titulo: true, tipo: true } },
  paciente: { select: { cpf: true, dataNascimento: true } },
  clinicaSolicitante: { select: { nome: true } },
} as const;

/**
 * Valida o link antes de pedir a identidade. Não revela nada além de "válido": nem
 * a clínica, nem o paciente, nem o motivo de um link inválido.
 */
export async function validarTokenConsentimento(token: string): Promise<{ valido: true }> {
  const agora = new Date();
  const solicitacao = await prisma.assinaturaTermo.findUnique({
    where: { tokenHash: hashToken(token) },
    select: selectSolicitacao,
  });

  if (!solicitacao || !solicitacaoUtilizavel(solicitacao, agora)) {
    if (solicitacao) await marcarExpirada(solicitacao.id, agora);
    throw linkInvalido();
  }
  return { valido: true };
}

/**
 * Confirma CPF + data de nascimento contra a identidade global do paciente da
 * solicitação e, só então, apresenta o termo (texto e versão preservados na
 * solicitação) e a clínica solicitante. Devolve um comprovante de curta duração,
 * exigido no aceite/recusa. Cada falha conta para o bloqueio da solicitação.
 */
export async function verificarIdentidadeConsentimento(
  input: VerificarIdentidadeConsentimentoInput,
): Promise<TermoConsentimentoApresentado> {
  const agora = new Date();
  const solicitacao = await prisma.assinaturaTermo.findUnique({
    where: { tokenHash: hashToken(input.token) },
    select: selectSolicitacao,
  });

  if (!solicitacao || !solicitacaoUtilizavel(solicitacao, agora) || !solicitacao.paciente) {
    if (solicitacao) await marcarExpirada(solicitacao.id, agora);
    throw linkInvalido();
  }

  if (!identidadeConfere(solicitacao.paciente, input)) {
    await registrarFalhaIdentidade(solicitacao.id);
    throw new AppError(MENSAGEM_IDENTIDADE_NAO_CONFERE, 400);
  }

  const comprovante = jwt.sign({ typ: TIPO_COMPROVANTE }, env.JWT_SECRET, {
    subject: solicitacao.id,
    expiresIn: VALIDADE_COMPROVANTE,
  });

  return {
    comprovante,
    clinicaSolicitante: { nome: solicitacao.clinicaSolicitante?.nome ?? "" },
    termo: {
      titulo: solicitacao.termo.titulo,
      conteudo: solicitacao.conteudoTermo,
      versao: solicitacao.versaoTermo,
    },
  };
}

/** O comprovante precisa ser desta solicitação e estar dentro da validade. */
function garantirComprovante(comprovante: string, assinaturaId: string): void {
  let decoded: string | jwt.JwtPayload;
  try {
    decoded = jwt.verify(comprovante, env.JWT_SECRET);
  } catch {
    throw new AppError("Verifique sua identidade novamente", 401);
  }
  if (typeof decoded === "string" || decoded.typ !== TIPO_COMPROVANTE || decoded.sub !== assinaturaId) {
    throw new AppError("Verifique sua identidade novamente", 401);
  }
}

/**
 * Registra a decisão do paciente de forma ATÔMICA: um único UPDATE condicionado ao
 * estado utilizável (PENDENTE, não utilizado, não revogado, não expirado, não
 * bloqueado). Replays e requisições concorrentes encontram o registro já decidido e
 * recebem a resposta genérica de link inválido — a decisão nunca é sobrescrita.
 * No aceite é gerado o link de revogação (uso único), enviado por e-mail.
 */
export async function decidirConsentimento(
  input: DecidirConsentimentoInput,
  decisao: "ACEITO" | "RECUSADO",
  origem: OrigemRequisicao,
): Promise<DecisaoConsentimentoResponse> {
  const tokenHash = hashToken(input.token);
  const solicitacao = await prisma.assinaturaTermo.findUnique({
    where: { tokenHash },
    select: { id: true },
  });
  if (!solicitacao) throw linkInvalido();

  garantirComprovante(input.comprovante, solicitacao.id);

  const agora = new Date();
  const revogacao = decisao === "ACEITO" ? gerarToken() : null;

  const { count } = await prisma.assinaturaTermo.updateMany({
    where: ondeUtilizavel(solicitacao.id, tokenHash, agora),
    data: {
      status: decisao,
      utilizadoEm: agora,
      ...(decisao === "ACEITO"
        ? { aceitoEm: agora, tokenRevogacaoHash: revogacao?.hash, tentativasFalhas: 0 }
        : { recusadoEm: agora }),
      ipDecisao: origem.ip,
      userAgentDecisao: origem.userAgent?.slice(0, 500) ?? null,
    },
  });
  if (count === 0) throw linkInvalido();

  if (!revogacao) return { status: "RECUSADO" };

  const link = linkRevogacao(revogacao.token);
  await enviarLinkRevogacao(solicitacao.id, link);
  return { status: "ACEITO", linkRevogacao: link };
}

async function enviarLinkRevogacao(assinaturaId: string, link: string): Promise<void> {
  const assinatura = await prisma.assinaturaTermo.findUnique({
    where: { id: assinaturaId },
    select: { paciente: { select: { email: true } }, clinicaSolicitante: { select: { nome: true } } },
  });
  const email = assinatura?.paciente?.email;
  if (!email) return;

  await enviarEmail(
    emailLinkRevogacao({
      para: email,
      clinicaNome: assinatura.clinicaSolicitante?.nome ?? "",
      link,
      chaveIdempotencia: `consentimento-revogacao/${assinaturaId}`,
    }),
  );
}

// ---------------------------------------------------------------------------
// Paciente: revogação
// ---------------------------------------------------------------------------

const selectRevogacao = {
  id: true,
  status: true,
  revogadoEm: true,
  tentativasFalhas: true,
  paciente: { select: { cpf: true, dataNascimento: true } },
  clinicaSolicitante: { select: { nome: true } },
} as const;

function revogavel(a: { status: string; revogadoEm: Date | null; tentativasFalhas: number }): boolean {
  return a.status === "ACEITO" && a.revogadoEm === null && a.tentativasFalhas < MAX_TENTATIVAS_IDENTIDADE;
}

/** Valida o link de revogação, informando apenas a clínica autorizada. */
export async function validarTokenRevogacao(token: string): Promise<{ clinicaSolicitante: { nome: string } }> {
  const assinatura = await prisma.assinaturaTermo.findUnique({
    where: { tokenRevogacaoHash: hashToken(token) },
    select: selectRevogacao,
  });
  if (!assinatura || !revogavel(assinatura)) throw linkInvalido();
  return { clinicaSolicitante: { nome: assinatura.clinicaSolicitante?.nome ?? "" } };
}

/**
 * Revogação pelo PACIENTE: link de revogação (uso único) + CPF e data de nascimento.
 * Atômica e condicionada ao aceite vigente. Registra `revogadoEm` preservando o
 * registro do aceite (`aceitoEm`, versão e texto do termo); não apaga registros
 * clínicos nem o vínculo. O acesso da clínica ao histórico de outras clínicas é
 * interrompido imediatamente (a autorização é consultada a cada leitura).
 */
export async function revogarConsentimento(input: RevogarConsentimentoInput): Promise<{ status: "REVOGADO" }> {
  const tokenRevogacaoHash = hashToken(input.token);
  const assinatura = await prisma.assinaturaTermo.findUnique({
    where: { tokenRevogacaoHash },
    select: selectRevogacao,
  });
  if (!assinatura || !revogavel(assinatura) || !assinatura.paciente) throw linkInvalido();

  if (!identidadeConfere(assinatura.paciente, input)) {
    await registrarFalhaIdentidade(assinatura.id);
    throw new AppError(MENSAGEM_IDENTIDADE_NAO_CONFERE, 400);
  }

  const { count } = await prisma.assinaturaTermo.updateMany({
    where: {
      id: assinatura.id,
      tokenRevogacaoHash,
      status: "ACEITO",
      revogadoEm: null,
      tentativasFalhas: { lt: MAX_TENTATIVAS_IDENTIDADE },
    },
    data: { status: "REVOGADO", revogadoEm: new Date() },
  });
  if (count === 0) throw linkInvalido();

  return { status: "REVOGADO" };
}
