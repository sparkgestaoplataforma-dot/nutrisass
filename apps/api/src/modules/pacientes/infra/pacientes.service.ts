import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import { garantirPacienteVinculado } from "@/modules/vinculos/infra/vinculos.service";
import {
  normalizarCpf,
  type CreatePacienteInput,
  type CreatePacienteQuestionarioAvaliacaoInput,
  type UpdatePacienteInput,
} from "@nutricao/shared";
import { pegarAvaliacoesPorPacienteId as buscarAvaliacoesService } from "../../avaliacoes/infra/avaliacoes.service";

/**
 * Pacientes da clínica ativa — mesmo contrato e mesmo comportamento da tela atual,
 * traduzidos para a nova estrutura:
 * - `Paciente` é identidade global (única por CPF); a clínica enxerga o paciente
 *   pelo vínculo `ClinicaPaciente`, que guarda o convênio daquele contexto.
 * - Cadastrar um CPF já existente vincula a identidade existente à clínica (sem
 *   duplicar e sem sobrescrever os dados globais), de forma transparente para a tela.
 * - "Excluir" encerra o vínculo; a identidade e o histórico permanecem.
 */

const CAMPOS_TEXTO = [
  "email",
  "telefone",
  "whatsapp",
  "identidade",
  "ufIdentidade",
  "orgaoExpedidor",
  "endereco",
  "bairro",
  "municipio",
  "uf",
  "cep",
  "profissao",
  "escolaridade",
  "nomeMae",
  "numeroCarteira",
] as const;

const CAMPOS_DATA = ["dataNascimento", "validadeCarteira"] as const;

type DadosIdentidade = Omit<UpdatePacienteInput, "convenioId">;

/** Campos que a edição da tela atual sempre redefine (ausente/vazio → limpa). */
const CAMPOS_LIMPOS_NA_EDICAO = ["sexo", "dataNascimento", "validadeCarteira"] as const;

function textoOuNull(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() !== "" ? valor : null;
}

/**
 * Monta os dados da identidade global somente com os campos presentes no payload:
 * campos ausentes não são alterados (atualização parcial não apaga dados).
 */
function montarDadosIdentidade(input: DadosIdentidade): Prisma.PacienteUpdateInput {
  const data: Prisma.PacienteUpdateInput = {};

  if (input.nome !== undefined) data.nome = input.nome;
  if (input.cpf !== undefined) data.cpf = normalizarCpf(input.cpf);
  if (input.sexo !== undefined) {
    data.sexo = input.sexo === "MASCULINO" || input.sexo === "FEMININO" ? input.sexo : null;
  }
  for (const campo of CAMPOS_TEXTO) {
    if (input[campo] !== undefined) data[campo] = textoOuNull(input[campo]);
  }
  for (const campo of CAMPOS_DATA) {
    if (input[campo] !== undefined) {
      const valor = textoOuNull(input[campo]);
      data[campo] = valor ? new Date(valor) : null;
    }
  }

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

function conflitoDeCpf(err: unknown): never {
  if (isViolacaoUnicidade(err)) {
    throw new AppError("Já existe um paciente cadastrado com este CPF", 409);
  }
  throw err;
}

function chaveVinculo(pacienteId: string, clinicaId: string) {
  return { clinicaId_pacienteId: { clinicaId, pacienteId } };
}

export async function listarPacientesClinica(
  clinicaId: string,
  params: { busca?: string; page?: number; limit?: number } = {},
) {
  const { busca, page = 1, limit = 20 } = params;

  const filtroPaciente: Prisma.PacienteWhereInput = {};
  if (busca) {
    const cleanDigits = busca.replace(/\D/g, "");
    const condicoes: Prisma.PacienteWhereInput[] = [
      { nome: { contains: busca, mode: "insensitive" } },
      { email: { contains: busca, mode: "insensitive" } },
      { telefone: { contains: busca } },
      { whatsapp: { contains: busca } },
      { cpf: { contains: busca } },
    ];
    if (cleanDigits && cleanDigits !== busca) {
      condicoes.push(
        { telefone: { contains: cleanDigits } },
        { whatsapp: { contains: cleanDigits } },
        { cpf: { contains: cleanDigits } },
      );
    }
    filtroPaciente.OR = condicoes;
  }

  // Somente pacientes com vínculo ATIVO com a clínica ativa.
  const where: Prisma.ClinicaPacienteWhereInput = {
    clinicaId,
    status: "ATIVO",
    paciente: filtroPaciente,
  };

  const pageNum = Number(page);
  const limitNum = Number(limit);

  const [vinculos, total] = await Promise.all([
    prisma.clinicaPaciente.findMany({
      where,
      select: {
        convenio: { select: { id: true, nome: true } },
        paciente: {
          select: { id: true, nome: true, email: true, telefone: true, whatsapp: true, cpf: true },
        },
      },
      orderBy: { paciente: { nome: "asc" } },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.clinicaPaciente.count({ where }),
  ]);

  return {
    data: vinculos.map((v) => ({ ...v.paciente, convenio: v.convenio })),
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum),
  };
}

/**
 * Cadastro do paciente no contexto da clínica ativa: identidade global + convênio do
 * vínculo. Somente agendamentos da própria clínica são incluídos.
 */
export async function buscarPacientePorId(id: string, clinicaId: string) {
  const vinculo = await prisma.clinicaPaciente.findUnique({
    where: chaveVinculo(id, clinicaId),
    select: {
      status: true,
      convenioId: true,
      convenio: { select: { id: true, nome: true } },
      paciente: {
        include: {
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

  return {
    ...vinculo.paciente,
    convenioId: vinculo.convenioId,
    convenio: vinculo.convenio,
  };
}

/**
 * Cadastro com CPF de identidade já existente:
 * - paciente "excluído" desta clínica e que não pertence a nenhuma outra: o cadastro
 *   é reativado com os dados digitados (equivale à recriação feita pela tela atual);
 * - identidade vinculada a outra clínica: apenas vincula, sem sobrescrever os dados
 *   cadastrados por outra clínica.
 */
async function vincularPacienteExistente(
  pacienteId: string,
  clinicaId: string,
  convenioId: string | null,
  dadosInformados: Prisma.PacienteUpdateInput,
) {
  const existente = await prisma.clinicaPaciente.findUnique({
    where: chaveVinculo(pacienteId, clinicaId),
    select: { status: true },
  });

  if (existente?.status === "ATIVO") {
    throw new AppError("Paciente já cadastrado nesta clínica", 409);
  }

  if (existente) {
    const vinculosEmOutrasClinicas = await prisma.clinicaPaciente.count({
      where: { pacienteId, clinicaId: { not: clinicaId } },
    });
    await prisma.$transaction(async (tx) => {
      if (vinculosEmOutrasClinicas === 0) {
        await tx.paciente.update({ where: { id: pacienteId }, data: dadosInformados });
      }
      await tx.clinicaPaciente.update({
        where: chaveVinculo(pacienteId, clinicaId),
        data: { status: "ATIVO", convenioId },
      });
    });
  } else {
    await prisma.clinicaPaciente.create({
      data: { clinicaId, pacienteId, convenioId, status: "ATIVO" },
    });
  }
}

export async function criarPacienteClinica(clinicaId: string, input: CreatePacienteInput) {
  const { convenioId: convenioInformado, ...dadosIdentidade } = input;
  const convenioId = textoOuNull(convenioInformado);
  await garantirConvenioDaClinica(convenioId, clinicaId);

  const cpf = normalizarCpf(input.cpf);
  const identidadeExistente = await prisma.paciente.findUnique({
    where: { cpf },
    select: { id: true },
  });

  if (identidadeExistente) {
    // Mesmo CPF = mesma pessoa: nunca duplica a identidade.
    await vincularPacienteExistente(
      identidadeExistente.id,
      clinicaId,
      convenioId,
      montarDadosIdentidade(dadosIdentidade),
    );
    return buscarPacientePorId(identidadeExistente.id, clinicaId);
  }

  const criado = await prisma.paciente
    .create({
      data: {
        ...(montarDadosIdentidade(dadosIdentidade) as Prisma.PacienteCreateInput),
        nome: input.nome,
        cpf,
        vinculos: { create: { clinicaId, convenioId, status: "ATIVO" } },
      },
      select: { id: true },
    })
    .catch(conflitoDeCpf);

  return buscarPacientePorId(criado.id, clinicaId);
}

export async function editarPacienteClinica(
  id: string,
  clinicaId: string,
  input: UpdatePacienteInput,
) {
  // Edição exige vínculo ATIVO: vínculo encerrado é somente leitura.
  await garantirPacienteVinculado(id, clinicaId);

  const { convenioId: convenioInformado, ...dadosIdentidade } = input;
  const convenioId = textoOuNull(convenioInformado);
  await garantirConvenioDaClinica(convenioId, clinicaId);

  // Mesma semântica da edição atual: sexo, datas e convênio são sempre redefinidos.
  const dados = montarDadosIdentidade(dadosIdentidade);
  for (const campo of CAMPOS_LIMPOS_NA_EDICAO) {
    if (dados[campo] === undefined) dados[campo] = null;
  }

  await prisma
    .$transaction(async (tx) => {
      await tx.paciente.update({ where: { id }, data: dados });
      await tx.clinicaPaciente.update({
        where: chaveVinculo(id, clinicaId),
        data: { convenioId },
      });
    })
    .catch(conflitoDeCpf);

  return buscarPacientePorId(id, clinicaId);
}

/** Encerra o vínculo do paciente com a clínica ativa (identidade e histórico preservados). */
export async function encerrarVinculoPaciente(id: string, clinicaId: string) {
  await garantirPacienteVinculado(id, clinicaId);

  await prisma.clinicaPaciente.update({
    where: chaveVinculo(id, clinicaId),
    data: { status: "INATIVO" },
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

async function buscarTermoAssinado(pacienteId: string): Promise<boolean> {
  const paciente = await prisma.paciente.findUnique({
    where: { id: pacienteId },
    select: { termoAssinado: true },
  });
  if (!paciente) throw new AppError("Paciente não encontrado", 404);
  return paciente.termoAssinado;
}

/**
 * Rota pública do questionário: informa se o paciente já assinou o termo de
 * compartilhamento do histórico (para exibir ou não a seção de consentimento).
 * Responde apenas ao mesmo par paciente + questionário que pode enviar respostas.
 */
export async function pegarConsentimentoParaQuestionario(
  pacienteId: string,
  questionarioId: string,
): Promise<{ termoAssinado: boolean }> {
  const questionario = garantirQuestionarioRespondivel(
    await prisma.questionario.findUnique({
      where: { id: questionarioId },
      select: { clinicaId: true, ativo: true },
    }),
  );

  await garantirPacienteVinculado(pacienteId, questionario.clinicaId);

  return { termoAssinado: await buscarTermoAssinado(pacienteId) };
}

/**
 * Resposta pública de questionário. A clínica da avaliação é a do questionário;
 * o paciente precisa ter vínculo ATIVO com ela; perguntas e notas são validadas
 * contra o próprio questionário e a pontuação é calculada no servidor.
 *
 * Termo de compartilhamento do histórico (consentimento GLOBAL do paciente):
 * - enquanto `termoAssinado = false`, a resposta ao termo é obrigatória (Sim ou Não);
 * - aceite grava `Paciente.termoAssinado = true` na mesma transação da avaliação;
 * - recusa não impede a conclusão e não altera o consentimento;
 * - com o termo já assinado, a resposta é ignorada (não há revogação neste fluxo).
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

  const termoJaAssinado = await buscarTermoAssinado(pacienteId);
  if (!termoJaAssinado && data.consentimentoCompartilhamento === undefined) {
    throw new AppError("Responda se autoriza o compartilhamento do seu histórico clínico", 400);
  }
  const registrarAceite = !termoJaAssinado && data.consentimentoCompartilhamento === true;

  const scoreTotal = data.respostas.reduce((acc, r) => acc + r.nota, 0);

  return prisma.$transaction(async (tx) => {
    const avaliacao = await tx.avaliacao.create({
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

    if (registrarAceite) {
      await tx.paciente.update({ where: { id: pacienteId }, data: { termoAssinado: true } });
    }

    return avaliacao;
  });
}

export async function pegarNomePacientePorId(id: string) {
  const paciente = await prisma.paciente.findUnique({
    where: { id },
    select: { nome: true },
  });

  if (!paciente) {
    throw new AppError("Paciente não encontrado", 404);
  }

  return paciente.nome;
}

export async function pegarAvaliacoesPaciente(
  pacienteId: string,
  clinicaId: string,
  page?: number,
  limit?: number,
) {
  return buscarAvaliacoesService(pacienteId, clinicaId, page, limit);
}
