import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import { garantirPacienteVinculado } from "@/modules/vinculos/infra/vinculos.service";
import {
  criarSolicitacaoCompartilhamento,
  enviarSolicitacaoPorEmail,
  type ResultadoSolicitacao,
} from "@/modules/consentimentos/infra/consentimentos.service";
import {
  CAMPOS_TEXTO_CADASTRO_PACIENTE,
  CODIGOS_ERRO,
  NOME_PACIENTE_ANONIMIZADO,
  normalizarCpf,
  type AnonimizacaoPacienteResponse,
  type CreatePacienteInput,
  type CreatePacienteQuestionarioAvaliacaoInput,
  type PreviaAnonimizacaoPacienteResponse,
  type SituacaoCpfPaciente,
  type SolicitacaoConsentimentoResponse,
  type UpdateIdentidadePacienteInput,
  type UpdatePacienteInput,
  type VincularPacienteInput,
} from "@nutricao/shared";
import { pegarAvaliacoesPorPacienteId as buscarAvaliacoesService } from "../../avaliacoes/infra/avaliacoes.service";

/**
 * Pacientes da clínica ativa.
 * - `Paciente` é a identidade global (única por CPF). Dados GLOBAIS: CPF, sexo, data
 *   de nascimento (e o e-mail de identidade). Operações cadastrais comuns de uma
 *   clínica nunca os alteram.
 * - `ClinicaPaciente` é o vínculo com a ficha cadastral DESTA clínica (nome, contato,
 *   endereço, documentos, convênio e carteira). Toda leitura e escrita no contexto da
 *   clínica usa a ficha do vínculo; nenhuma ficha sobrescreve a de outra clínica.
 * - Cadastro novo com CPF existente → 409 `PACIENTE_CPF_CADASTRADO`: a tela oferece a
 *   vinculação (`vincularPacienteExistente`), que cria a ficha desta clínica e a
 *   solicitação de consentimento — sem revelar dados cadastrais de outras clínicas.
 * - "Excluir" encerra o vínculo; a identidade e o histórico permanecem.
 * - "Anonimizar" (pedido do titular, LGPD) apaga os dados pessoais da ficha DESTA
 *   clínica e os agendamentos futuros dela; a identidade e o histórico permanecem.
 */

type CampoTextoFicha = (typeof CAMPOS_TEXTO_CADASTRO_PACIENTE)[number];
type CampoTextoOpcional = Exclude<CampoTextoFicha, "nome">;

const CAMPOS_TEXTO_OPCIONAIS = CAMPOS_TEXTO_CADASTRO_PACIENTE.filter(
  (campo): campo is CampoTextoOpcional => campo !== "nome",
);

/** Campos da ficha cadastral do vínculo devolvidos nas leituras da clínica. */
const selectFicha = {
  nome: true,
  email: true,
  telefone: true,
  whatsapp: true,
  identidade: true,
  ufIdentidade: true,
  orgaoExpedidor: true,
  endereco: true,
  bairro: true,
  municipio: true,
  uf: true,
  cep: true,
  profissao: true,
  escolaridade: true,
  nomeMae: true,
  numeroCarteira: true,
  validadeCarteira: true,
} as const satisfies Prisma.ClinicaPacienteSelect;

function textoOuNull(valor: string | null | undefined): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor : null;
}

function dataOuNull(valor: string | null | undefined): Date | null {
  return valor ? new Date(valor) : null;
}

type DadosFichaCompleta = Pick<
  CreatePacienteInput,
  CampoTextoFicha | "validadeCarteira"
>;

/** Ficha completa (cadastro e vinculação): campos não informados ficam vazios. */
function montarFichaCompleta(input: DadosFichaCompleta) {
  const ficha = {
    nome: input.nome.trim(),
    validadeCarteira: dataOuNull(input.validadeCarteira),
  } satisfies Prisma.ClinicaPacienteUncheckedUpdateInput;

  const textos: Partial<Record<CampoTextoOpcional, string | null>> = {};
  for (const campo of CAMPOS_TEXTO_OPCIONAIS) textos[campo] = textoOuNull(input[campo]);

  return { ...textos, ...ficha };
}

/**
 * Edição PARCIAL da ficha: somente os campos presentes no payload são alterados
 * (`undefined` = não enviado = mantém; `null` = limpar).
 */
function montarFichaParcial(input: UpdatePacienteInput): Prisma.ClinicaPacienteUncheckedUpdateInput {
  const data: Prisma.ClinicaPacienteUncheckedUpdateInput = {};

  if (input.nome !== undefined) data.nome = input.nome.trim();
  for (const campo of CAMPOS_TEXTO_OPCIONAIS) {
    if (input[campo] !== undefined) data[campo] = textoOuNull(input[campo]);
  }
  if (input.validadeCarteira !== undefined) data.validadeCarteira = dataOuNull(input.validadeCarteira);
  if (input.convenioId !== undefined) data.convenioId = input.convenioId ?? null;

  return data;
}

async function garantirConvenioDaClinica(convenioId: string | null | undefined, clinicaId: string) {
  if (!convenioId) return;
  const convenio = await prisma.convenio.findFirst({
    where: { id: convenioId, clinicaId },
    select: { id: true },
  });
  if (!convenio) throw new AppError("Convênio não encontrado", 404);
}

function cpfJaCadastrado(): AppError {
  return new AppError(
    "Este CPF já está cadastrado no NutriSaaS. Vincule o paciente existente à sua clínica.",
    409,
    CODIGOS_ERRO.PACIENTE_CPF_CADASTRADO,
  );
}

function chaveVinculo(pacienteId: string, clinicaId: string) {
  return { clinicaId_pacienteId: { clinicaId, pacienteId } };
}

/**
 * Bloqueia a linha da identidade até o fim da transação. Serializa operações que
 * decidem com base nos vínculos do paciente (vinculação × correção de identidade).
 */
async function bloquearIdentidade(tx: Prisma.TransactionClient, pacienteId: string): Promise<void> {
  await tx.$queryRaw`SELECT "id" FROM "pacientes" WHERE "id" = ${pacienteId} FOR UPDATE`;
}

export async function listarPacientesClinica(
  clinicaId: string,
  params: { busca?: string; page?: number; limit?: number; situacao?: "ATIVO" | "INATIVO" } = {},
) {
  const { busca, page = 1, limit = 20, situacao = "ATIVO" } = params;

  // Padrão: vínculos ATIVOS da clínica ativa. INATIVO (pacientes "excluídos") existe para
  // a clínica atender o pedido de eliminação do titular (SAASN-195) e não traz fichas já
  // anonimizadas. A busca usa a ficha DESTA clínica (e o CPF global), nunca dados de outra.
  const where: Prisma.ClinicaPacienteWhereInput =
    situacao === "INATIVO"
      ? { clinicaId, status: "INATIVO", anonimizadoEm: null }
      : { clinicaId, status: "ATIVO" };
  if (busca) {
    const cleanDigits = busca.replace(/\D/g, "");
    const condicoes: Prisma.ClinicaPacienteWhereInput[] = [
      { nome: { contains: busca, mode: "insensitive" } },
      { email: { contains: busca, mode: "insensitive" } },
      { telefone: { contains: busca } },
      { whatsapp: { contains: busca } },
      { paciente: { cpf: { contains: busca } } },
    ];
    if (cleanDigits && cleanDigits !== busca) {
      condicoes.push(
        { telefone: { contains: cleanDigits } },
        { whatsapp: { contains: cleanDigits } },
        { paciente: { cpf: { contains: cleanDigits } } },
      );
    }
    where.OR = condicoes;
  }

  const pageNum = Number(page);
  const limitNum = Number(limit);

  const [vinculos, total] = await Promise.all([
    prisma.clinicaPaciente.findMany({
      where,
      select: {
        pacienteId: true,
        nome: true,
        email: true,
        telefone: true,
        whatsapp: true,
        convenio: { select: { id: true, nome: true } },
        paciente: { select: { cpf: true } },
      },
      orderBy: { nome: "asc" },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.clinicaPaciente.count({ where }),
  ]);

  return {
    data: vinculos.map((v) => ({
      id: v.pacienteId,
      nome: v.nome,
      email: v.email,
      telefone: v.telefone,
      whatsapp: v.whatsapp,
      cpf: v.paciente.cpf,
      convenio: v.convenio,
    })),
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum),
  };
}

/**
 * Cadastro do paciente no contexto da clínica ativa: dados globais da identidade
 * (CPF, sexo, nascimento) + ficha e convênio DESTA clínica. Somente agendamentos da
 * própria clínica são incluídos.
 */
export async function buscarPacientePorId(id: string, clinicaId: string) {
  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: chaveVinculo(id, clinicaId),
    select: {
      ...selectFicha,
      status: true,
      convenioId: true,
      criadoEm: true,
      atualizadoEm: true,
      convenio: { select: { id: true, nome: true } },
      paciente: {
        select: {
          id: true,
          cpf: true,
          sexo: true,
          dataNascimento: true,
          agendamentos: {
            where: { clinicaId },
            orderBy: { dataHora: "desc" },
            take: 10,
            include: { convenio: { select: { nome: true } } },
          },
        },
      },
    },
  });

  // Paciente "excluído" (vínculo encerrado) deixa de aparecer, como antes.
  if (!vinculo || vinculo.status !== "ATIVO") throw new AppError("Paciente não encontrado", 404);

  const { paciente, status: _status, ...ficha } = vinculo;
  return {
    ...ficha,
    id: paciente.id,
    cpf: paciente.cpf,
    sexo: paciente.sexo,
    dataNascimento: paciente.dataNascimento,
    agendamentos: paciente.agendamentos,
  };
}

/**
 * Consulta de CPF no cadastro de paciente: responde SOMENTE a situação, sem nenhum
 * dado da identidade ou de fichas de outras clínicas.
 */
export async function verificarSituacaoCpf(clinicaId: string, cpfInformado: string): Promise<SituacaoCpfPaciente> {
  const identidade = await prisma.paciente.findUnique({
    where: { cpf: normalizarCpf(cpfInformado) },
    select: { id: true },
  });
  if (!identidade) return "DISPONIVEL";

  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: chaveVinculo(identidade.id, clinicaId),
    select: { status: true },
  });
  return vinculo?.status === "ATIVO" ? "JA_VINCULADO" : "CADASTRADO";
}

/**
 * Cadastro de paciente NOVO: cria a identidade global e o vínculo com a ficha desta
 * clínica. CPF já existente → 409 `PACIENTE_CPF_CADASTRADO` (inclusive em corrida,
 * pela unicidade do CPF): a identidade existente nunca é duplicada nem alterada.
 */
export async function criarPacienteClinica(clinicaId: string, input: CreatePacienteInput) {
  const convenioId = textoOuNull(input.convenioId);
  await garantirConvenioDaClinica(convenioId, clinicaId);

  const cpf = normalizarCpf(input.cpf);
  const existente = await prisma.paciente.findUnique({ where: { cpf }, select: { id: true } });
  if (existente) throw cpfJaCadastrado();

  const ficha = montarFichaCompleta(input);

  const criado = await prisma.paciente
    .create({
      data: {
        // Identidade global: só CPF, sexo, nascimento e o e-mail de identidade. A ficha
        // fica somente no vínculo, sem cópia em `Paciente` (SAASN-195).
        cpf,
        sexo: input.sexo ?? null,
        dataNascimento: dataOuNull(input.dataNascimento),
        email: ficha.email ?? null,
        vinculos: { create: { ...ficha, clinicaId, convenioId, status: "ATIVO" } },
      },
      select: { id: true },
    })
    .catch((err: unknown) => {
      if (isViolacaoUnicidade(err)) throw cpfJaCadastrado();
      throw err;
    });

  return buscarPacientePorId(criado.id, clinicaId);
}

/**
 * Vincula uma identidade JÁ EXISTENTE (localizada pelo CPF) à clínica da sessão, com a
 * ficha informada por esta clínica. Na mesma transação (com a identidade bloqueada):
 * - vínculo ATIVO existente → 409; vínculo encerrado desta clínica → reativado com a
 *   nova ficha; senão o vínculo é criado (unicidade clínica+paciente → 409 em corrida);
 * - cria a solicitação de consentimento, se o paciente tiver vínculo com outra clínica.
 * Nunca altera `Paciente` nem fichas de outras clínicas; sexo e nascimento enviados
 * no payload são descartados pelo schema. O e-mail é enviado após o commit.
 */
export async function vincularPacienteExistente(
  clinicaId: string,
  usuarioId: string,
  input: VincularPacienteInput,
): Promise<{
  paciente: Awaited<ReturnType<typeof buscarPacientePorId>>;
  consentimento: SolicitacaoConsentimentoResponse;
}> {
  const convenioId = textoOuNull(input.convenioId);
  await garantirConvenioDaClinica(convenioId, clinicaId);

  const identidade = await prisma.paciente.findUnique({
    where: { cpf: normalizarCpf(input.cpf) },
    select: { id: true },
  });
  if (!identidade) throw new AppError("Paciente não encontrado", 404);
  const pacienteId = identidade.id;

  // Re-vínculo de uma ficha anonimizada: a nova ficha substitui tudo e a marca sai. A data de
  // inativação também: se o paciente for inativado de novo, a carência recomeça (SAASN-241).
  const ficha = {
    ...montarFichaCompleta(input),
    convenioId,
    status: "ATIVO" as const,
    inativadoEm: null,
    anonimizadoEm: null,
    anonimizadoPorUsuarioId: null,
  };

  const solicitacao: ResultadoSolicitacao | null = await prisma
    .$transaction(async (tx) => {
      await bloquearIdentidade(tx, pacienteId);

      const existente = await tx.clinicaPaciente.findUnique({
        where: chaveVinculo(pacienteId, clinicaId),
        select: { status: true },
      });
      if (existente?.status === "ATIVO") {
        throw new AppError("Paciente já cadastrado nesta clínica", 409);
      }

      if (existente) {
        await tx.clinicaPaciente.update({ where: chaveVinculo(pacienteId, clinicaId), data: ficha });
      } else {
        await tx.clinicaPaciente.create({ data: { ...ficha, clinicaId, pacienteId } });
      }

      const vinculosEmOutrasClinicas = await tx.clinicaPaciente.count({
        where: { pacienteId, clinicaId: { not: clinicaId } },
      });
      if (vinculosEmOutrasClinicas === 0) return null;

      return criarSolicitacaoCompartilhamento(tx, {
        pacienteId,
        clinicaSolicitanteId: clinicaId,
        solicitadoPorUsuarioId: usuarioId,
      });
    })
    .catch((err: unknown) => {
      if (isViolacaoUnicidade(err)) throw new AppError("Paciente já cadastrado nesta clínica", 409);
      throw err;
    });

  let consentimento: SolicitacaoConsentimentoResponse;
  if (!solicitacao) {
    consentimento = { situacao: "NAO_NECESSARIO", emailEnviado: false };
  } else if (solicitacao.situacao === "JA_AUTORIZADO") {
    consentimento = { situacao: "JA_AUTORIZADO", emailEnviado: false };
  } else {
    const emailEnviado = await enviarSolicitacaoPorEmail({
      aceiteId: solicitacao.aceiteId,
      pacienteId,
      clinicaSolicitanteId: clinicaId,
      token: solicitacao.token,
      expiraEm: solicitacao.expiraEm,
    });
    consentimento = { situacao: "SOLICITADO", emailEnviado };
  }

  return { paciente: await buscarPacientePorId(pacienteId, clinicaId), consentimento };
}

/**
 * Edição da ficha do paciente NESTA clínica: atualização parcial do vínculo (dados
 * cadastrais e convênio). Nunca altera a identidade global nem fichas de outras
 * clínicas — por isso clínicas diferentes editam simultaneamente sem conflito.
 */
export async function editarPacienteClinica(
  id: string,
  clinicaId: string,
  input: UpdatePacienteInput,
) {
  // Edição exige vínculo ATIVO: vínculo encerrado é somente leitura.
  await garantirPacienteVinculado(id, clinicaId);
  await garantirConvenioDaClinica(input.convenioId, clinicaId);

  const data = montarFichaParcial(input);
  if (Object.keys(data).length > 0) {
    await prisma.clinicaPaciente.update({ where: chaveVinculo(id, clinicaId), data });
  }

  return buscarPacientePorId(id, clinicaId);
}

/**
 * Correção CONTROLADA da identidade global (CPF, sexo, nascimento, e-mail de
 * identidade). Permitida somente quando o paciente não possui vínculo (de qualquer
 * situação) com outra clínica: dados globais de um paciente compartilhado não podem
 * ser alterados por uma clínica (409 `IDENTIDADE_COMPARTILHADA`). A identidade fica
 * bloqueada durante a verificação, impedindo uma vinculação simultânea.
 */
export async function corrigirIdentidadePaciente(
  id: string,
  clinicaId: string,
  input: UpdateIdentidadePacienteInput,
) {
  await garantirPacienteVinculado(id, clinicaId);

  const data: Prisma.PacienteUpdateInput = {};
  if (input.cpf !== undefined) data.cpf = normalizarCpf(input.cpf);
  if (input.sexo !== undefined) data.sexo = input.sexo;
  if (input.dataNascimento !== undefined) data.dataNascimento = dataOuNull(input.dataNascimento);
  if (input.email !== undefined) data.email = input.email;

  await prisma
    .$transaction(async (tx) => {
      await bloquearIdentidade(tx, id);

      const outrasClinicas = await tx.clinicaPaciente.count({
        where: { pacienteId: id, clinicaId: { not: clinicaId } },
      });
      if (outrasClinicas > 0) {
        throw new AppError(
          "Este paciente também é atendido em outra clínica: os dados de identidade não podem ser alterados por aqui.",
          409,
          CODIGOS_ERRO.IDENTIDADE_COMPARTILHADA,
        );
      }

      await tx.paciente.update({ where: { id }, data });
    })
    .catch((err: unknown) => {
      if (isViolacaoUnicidade(err)) throw new AppError("Já existe um paciente cadastrado com este CPF", 409);
      throw err;
    });

  return buscarPacientePorId(id, clinicaId);
}

/** Encerra o vínculo do paciente com a clínica ativa (identidade e histórico preservados). */
export async function encerrarVinculoPaciente(id: string, clinicaId: string) {
  await garantirPacienteVinculado(id, clinicaId);

  await prisma.clinicaPaciente.update({
    where: chaveVinculo(id, clinicaId),
    data: { status: "INATIVO", inativadoEm: new Date() },
  });
}

/** Agendamentos do paciente nesta clínica a partir do instante informado. */
function agendamentosAPartirDe(pacienteId: string, clinicaId: string, instante: Date) {
  return { clinicaId, pacienteId, dataHora: { gte: instante } } satisfies Prisma.AgendamentoWhereInput;
}

/** Prévia do diálogo de confirmação: quantos agendamentos futuros serão apagados junto. */
export async function previaAnonimizacaoPaciente(
  pacienteId: string,
  clinicaId: string,
): Promise<PreviaAnonimizacaoPacienteResponse> {
  await garantirPacienteVinculado(pacienteId, clinicaId, { permitirEncerrado: true });

  const agendamentosFuturos = await prisma.agendamento.count({
    where: agendamentosAPartirDe(pacienteId, clinicaId, new Date()),
  });
  return { agendamentosFuturos };
}

/**
 * Pedido de eliminação do titular (LGPD art. 18, VI — SAASN-195), irreversível. Em uma
 * única transação, somente nesta clínica:
 * - apaga os dados pessoais da ficha (`nome` vira `NOME_PACIENTE_ANONIMIZADO`), encerra o
 *   vínculo e registra quando e quem executou;
 * - apaga os agendamentos futuros e limpa a observação (texto livre) dos passados. Os
 *   passados ficam: guia TISS e números do dashboard dependem deles.
 * A identidade global (`Paciente`), as fichas de outras clínicas e o histórico clínico
 * nunca são alterados: a clínica continua lendo o próprio histórico pelo vínculo INATIVO.
 */
export async function anonimizarFichaPaciente(
  pacienteId: string,
  clinicaId: string,
  usuarioId: string,
): Promise<AnonimizacaoPacienteResponse> {
  return prisma.$transaction(async (tx) => {
    await bloquearIdentidade(tx, pacienteId);

    const vinculo = await tx.clinicaPaciente.findUnique({
      where: chaveVinculo(pacienteId, clinicaId),
      select: { status: true, inativadoEm: true, anonimizadoEm: true },
    });
    if (!vinculo) throw new AppError("Paciente não encontrado", 404);
    if (vinculo.anonimizadoEm) throw new AppError("A ficha deste paciente já foi anonimizada", 409);

    const agora = new Date();

    const { count: agendamentosExcluidos } = await tx.agendamento.deleteMany({
      where: agendamentosAPartirDe(pacienteId, clinicaId, agora),
    });
    await tx.agendamento.updateMany({
      where: { clinicaId, pacienteId, dataHora: { lt: agora }, observacao: { not: null } },
      data: { observacao: null },
    });

    const textosApagados: Partial<Record<CampoTextoOpcional, null>> = {};
    for (const campo of CAMPOS_TEXTO_OPCIONAIS) textosApagados[campo] = null;

    await tx.clinicaPaciente.update({
      where: chaveVinculo(pacienteId, clinicaId),
      data: {
        nome: NOME_PACIENTE_ANONIMIZADO,
        ...textosApagados,
        validadeCarteira: null,
        convenioId: null,
        status: "INATIVO",
        inativadoEm: vinculo.inativadoEm ?? agora,
        anonimizadoEm: agora,
        anonimizadoPorUsuarioId: usuarioId,
      },
    });

    return { agendamentosExcluidos };
  });
}

/**
 * O link público do questionário só vale para questionário existente e ativo, e para
 * paciente com vínculo ATIVO com a clínica do questionário.
 */
function garantirQuestionarioRespondivel<T extends { clinicaId: string; ativo: boolean }>(
  questionario: T | null,
): T {
  if (!questionario) {
    throw new AppError("Questionário não encontrado", 404);
  }

  if (!questionario.ativo) {
    throw new AppError("Questionário inativo. Utilize a versão ativa mais recente", 400);
  }

  return questionario;
}

/**
 * Resposta pública de questionário. A clínica da avaliação é a do questionário;
 * o paciente precisa ter vínculo ATIVO com ela; perguntas e notas são validadas
 * contra o próprio questionário e a pontuação é calculada no servidor.
 *
 * Esta rota NÃO registra nem altera consentimento de compartilhamento: o termo tem
 * fluxo próprio (`/consentimentos`), com verificação de identidade do paciente.
 */
export async function criarAvaliacaoPaciente(
  pacienteId: string,
  questionarioId: string,
  data: CreatePacienteQuestionarioAvaliacaoInput,
) {
  const questionario = garantirQuestionarioRespondivel(
    await prisma.questionario.findUnique({
      where: { id: questionarioId },
      select: {
        clinicaId: true,
        ativo: true,
        labelEscolha: { select: { nota: true } },
        modulos: { select: { perguntas: { select: { id: true } } } },
      },
    }),
  );

  await garantirPacienteVinculado(pacienteId, questionario.clinicaId);

  const perguntasDoQuestionario = new Set(
    questionario.modulos.flatMap((m) => m.perguntas.map((p) => p.id)),
  );
  const notasPermitidas = new Set(questionario.labelEscolha.map((l) => l.nota));
  const respondidas = new Set<string>();

  for (const resposta of data.respostas) {
    if (!perguntasDoQuestionario.has(resposta.perguntaId)) {
      throw new AppError("Resposta contém pergunta que não pertence ao questionário", 400);
    }
    if (respondidas.has(resposta.perguntaId)) {
      throw new AppError("Pergunta respondida mais de uma vez", 400);
    }
    if (notasPermitidas.size > 0 && !notasPermitidas.has(resposta.nota)) {
      throw new AppError("Nota inválida para este questionário", 400);
    }
    respondidas.add(resposta.perguntaId);
  }

  const scoreTotal = data.respostas.reduce((acc, r) => acc + r.nota, 0);

  return prisma.avaliacao.create({
    data: {
      clinicaId: questionario.clinicaId,
      pacienteId,
      questionarioId,
      scoreTotal,
      respostas: {
        create: data.respostas.map((resposta) => ({
          pacienteId,
          perguntaId: resposta.perguntaId,
          nota: resposta.nota,
        })),
      },
    },
  });
}

/**
 * Nome do paciente para a tela PÚBLICA do questionário (link enviado ao paciente).
 * Vem da ficha da clínica dona do questionário e só com vínculo ATIVO: vínculo
 * encerrado ou ficha anonimizada (sempre INATIVO) respondem 404, com a mesma mensagem
 * de questionário inexistente, para não revelar qual dos casos ocorreu.
 */
export async function pegarNomePacienteDoQuestionario(pacienteId: string, questionarioId: string) {
  const naoEncontrado = () => new AppError("Paciente não encontrado", 404);

  const questionario = await prisma.questionario.findUnique({
    where: { id: questionarioId },
    select: { clinicaId: true },
  });
  if (!questionario) throw naoEncontrado();

  const ficha = await prisma.clinicaPaciente.findFirst({
    where: { clinicaId: questionario.clinicaId, pacienteId, status: "ATIVO" },
    select: { nome: true },
  });
  if (!ficha) throw naoEncontrado();

  return ficha.nome;
}

export async function pegarAvaliacoesPaciente(
  pacienteId: string,
  clinicaId: string,
  page?: number,
  limit?: number,
) {
  return buscarAvaliacoesService(pacienteId, clinicaId, page, limit);
}
