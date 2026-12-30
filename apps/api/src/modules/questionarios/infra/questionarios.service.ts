import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import {
  CHAVES_COTA,
  CreateQuestionarioInput,
  CreateQuestionarioModuloInput,
  CreateQuestionarioRegrasInterpretacaoInput,
  LabelEscolhaItemInput,
  UpdateQuestionarioInput,
} from "@nutricao/shared";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { criarQuestionarioPadraoParaClinica } from "../seed/default-questionario.js";

type VersionamentoEstruturalResultado = {
  questionarioId: string;
  versionado: boolean;
};

type ListarQuestionariosParams = {
  incluirDeletados?: boolean;
  page: number;
  limit: number;
};

type ListarQuestionarioCompletoParams = {
  incluirDeletados?: boolean;
};

function mapLabelEscolha(item: { id: string; nota: number; label: string }) {
  return {
    id: item.id,
    nota: item.nota,
    label: item.label,
  };
}

async function buscarQuestionarioDaClinica(
  clinicaId: string,
  questionarioId: string,
) {
  const questionario = await prisma.questionario.findFirst({
    where: { id: questionarioId, clinicaId },
    select: { id: true },
  });

  if (!questionario) {
    throw new AppError("Questionário não encontrado para a clínica", 404);
  }
}

async function clonarQuestionarioParaNovaVersao(
  clinicaId: string,
  questionarioId: string,
) {
  const original = await prisma.questionario.findFirst({
    where: { id: questionarioId, clinicaId },
    include: {
      labelEscolha: {
        orderBy: { nota: "asc" },
      },
      modulos: {
        orderBy: { ordem: "asc" },
        include: {
          perguntas: {
            orderBy: { ordem: "asc" },
          },
        },
      },
      regras: true,
    },
  });

  if (!original) {
    throw new AppError("Questionário não encontrado para a clínica", 404);
  }

  const versaoMaisRecente = await prisma.questionario.aggregate({
    where: {
      clinicaId,
      nome: original.nome,
    },
    _max: { versao: true },
  });

  const novaVersao = (versaoMaisRecente._max.versao ?? original.versao) + 1;

  const novoQuestionario = await comTravaDaClinica(clinicaId, async (tx) => {
    const desativados = await tx.questionario.updateMany({
      where: {
        clinicaId,
        nome: original.nome,
        ativo: true,
      },
      data: { ativo: false },
    });

    // Saldo de `max_questionarios` (SAASN-222): o clone nasce ativo. Se uma versão ativa com
    // o mesmo nome foi desativada acima, a troca é 1 por 1 e não consome cota. Se nenhuma foi
    // (o original foi excluído e não há versão ativa), o clone soma +1 e passa pela cota.
    if (desativados.count === 0) {
      await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_QUESTIONARIOS);
    }

    return tx.questionario.create({
      data: {
        clinicaId,
        nome: original.nome,
        versao: novaVersao,
        ativo: true,
        labelEscolha: {
          create: original.labelEscolha.map((labelEscolha) => ({
            label: labelEscolha.label,
            nota: labelEscolha.nota,
          })),
        },
        modulos: {
          create: original.modulos.map((modulo) => ({
            nome: modulo.nome,
            ordem: modulo.ordem,
            perguntas: {
              create: modulo.perguntas.map((pergunta) => ({
                descricao: pergunta.descricao,
                ordem: pergunta.ordem,
              })),
            },
          })),
        },
        regras: {
          create: original.regras.map((regra) => ({
            pontuacaoMin: regra.pontuacaoMin,
            pontuacaoMax: regra.pontuacaoMax,
            classificacao: regra.classificacao,
          })),
        },
      },
    });
  });

  return novoQuestionario;
}

export async function resolverQuestionarioParaMutacaoEstrutural(
  clinicaId: string,
  questionarioId: string,
): Promise<VersionamentoEstruturalResultado> {
  const questionario = await prisma.questionario.findFirst({
    where: { id: questionarioId, clinicaId },
    select: {
      id: true,
      _count: { select: { avaliacoes: true } },
    },
  });

  if (!questionario) {
    throw new AppError("Questionário não encontrado para a clínica", 404);
  }

  if (questionario._count.avaliacoes === 0) {
    return { questionarioId, versionado: false };
  }

  const novoQuestionario = await clonarQuestionarioParaNovaVersao(
    clinicaId,
    questionarioId,
  );

  return { questionarioId: novoQuestionario.id, versionado: true };
}

export async function criarQuestionario(
  clinicaId: string,
  data: CreateQuestionarioInput,
) {
  return comTravaDaClinica(clinicaId, async (tx) => {
    const clinica = await tx.clinica.findUnique({
      where: { id: clinicaId },
    });

    if (!clinica) {
      throw new AppError("Clínica não encontrada", 404);
    }

    // O 400 de nome + versão duplicados vem antes do 402 da cota.
    const questionarioExistente = await tx.questionario.findFirst({
      where: { clinicaId, nome: data.nome, versao: data.versao ?? 1 },
    });

    if (questionarioExistente) {
      throw new AppError("Esse questionário já existe", 400);
    }

    // Só o questionário ativo ocupa `max_questionarios` (SAASN-222); `ativo` omitido vale true.
    if (data.ativo !== false) {
      await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_QUESTIONARIOS);
    }

    return tx.questionario.create({
      data: {
        ...data,
        versao: data.versao ?? 1,
        clinicaId,
      },
    });
  });
}

export async function pegarQuestionarios(
  clinicaId: string,
  params: ListarQuestionariosParams,
) {
  const where = {
    clinicaId,
    ...(params.incluirDeletados ? {} : { ativo: true }),
  };

  const [questionarios, total] = await Promise.all([
    prisma.questionario.findMany({
      where,
      orderBy: [{ nome: "asc" }, { versao: "desc" }],
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      select: {
        id: true,
        nome: true,
        versao: true,
        ativo: true,
        modulos: {
          orderBy: { ordem: "asc" },
          select: {
            id: true,
            nome: true,
            ordem: true,
            _count: {
              select: {
                perguntas: true,
              },
            },
          },
        },
      },
    }),
    prisma.questionario.count({ where }),
  ]);

  const data = questionarios.map((questionario) => {
    const modulos = questionario.modulos.map((modulo) => ({
      id: modulo.id,
      nome: modulo.nome,
      ordem: modulo.ordem,
      totalPerguntas: modulo._count.perguntas,
    }));

    return {
      id: questionario.id,
      nome: questionario.nome,
      versao: questionario.versao,
      ativo: questionario.ativo,
      totalModulos: modulos.length,
      modulos,
    };
  });

  return {
    data,
    total,
    page: params.page,
    limit: params.limit,
    totalPages: Math.ceil(total / params.limit),
  };
}

export async function pegarQuestionarioPorId(
  questionarioId: string,
  params: ListarQuestionarioCompletoParams,
) {
  const questionario = await prisma.questionario.findUnique({
    where: {
      id: questionarioId,
    },
    include: {
      labelEscolha: {
        orderBy: { nota: "asc" },
      },
      modulos: {
        orderBy: { ordem: "asc" },
        include: {
          perguntas: {
            orderBy: { ordem: "asc" },
          },
        },
      },
    },
  });

  if (!questionario) {
    throw new AppError("Questionário não encontrado", 404);
  }

  if (!params.incluirDeletados && !questionario.ativo) {
    throw new AppError("Este questionário não está mais ativo", 400);
  }

  return {
    ...questionario,
    labelEscolha: questionario.labelEscolha.map(mapLabelEscolha),
  };
}

export async function listarTitulosEscolha(
  clinicaId: string,
  questionarioId: string,
) {
  await buscarQuestionarioDaClinica(clinicaId, questionarioId);

  const titulos = await prisma.labelEscolha.findMany({
    where: { questionarioId },
    orderBy: { nota: "asc" },
  });

  return titulos.map(mapLabelEscolha);
}

export async function upsertTitulosEscolha(
  clinicaId: string,
  questionarioId: string,
  itens: LabelEscolhaItemInput[],
) {
  await buscarQuestionarioDaClinica(clinicaId, questionarioId);

  const titulos = await prisma.$transaction(
    itens.map((item) =>
      prisma.labelEscolha.upsert({
        where: {
          questionarioId_nota: {
            questionarioId,
            nota: item.nota,
          },
        },
        update: {
          label: item.label,
        },
        create: {
          questionarioId,
          nota: item.nota,
          label: item.label,
        },
      }),
    ),
  );

  return titulos.sort((a, b) => a.nota - b.nota).map(mapLabelEscolha);
}

export async function atualizarTituloEscolha(
  clinicaId: string,
  questionarioId: string,
  nota: number,
  label: string,
) {
  await buscarQuestionarioDaClinica(clinicaId, questionarioId);

  const titulo = await prisma.labelEscolha.upsert({
    where: {
      questionarioId_nota: {
        questionarioId,
        nota,
      },
    },
    update: {
      label: label,
    },
    create: {
      questionarioId,
      nota,
      label: label,
    },
  });

  return mapLabelEscolha(titulo);
}

export async function excluirTituloEscolha(
  clinicaId: string,
  questionarioId: string,
  nota: number,
) {
  await buscarQuestionarioDaClinica(clinicaId, questionarioId);

  await prisma.labelEscolha.deleteMany({
    where: {
      questionarioId,
      nota,
    },
  });
}

export async function editarQuestionario(
  clinicaId: string,
  questionarioId: string,
  data: UpdateQuestionarioInput,
) {
  const existente = await prisma.questionario.findFirst({
    where: { id: questionarioId, clinicaId },
  });

  if (!existente) {
    throw new AppError("Questionário não encontrado para a clínica", 404);
  }

  if (data.nome === undefined) {
    throw new AppError("Nenhuma alteração de metadado enviada", 400);
  }

  const novoNome = data.nome ?? existente.nome;
  const novaVersao = existente.versao;

  const conflitoVersao = await prisma.questionario.findFirst({
    where: {
      clinicaId,
      nome: novoNome,
      versao: novaVersao,
      id: { not: questionarioId },
    },
    select: { id: true },
  });

  if (conflitoVersao) {
    throw new AppError("Já existe questionário com este nome e versão", 400);
  }

  const questionario = await prisma.questionario.update({
    where: { id: questionarioId },
    data: {
      nome: novoNome,
    },
  });

  return questionario;
}

export async function excluirQuestionario(
  clinicaId: string,
  questionarioId: string,
) {
  const existente = await prisma.questionario.findFirst({
    where: { id: questionarioId, clinicaId },
    select: { id: true, ativo: true },
  });

  if (!existente) {
    throw new AppError("Questionário não encontrado para a clínica", 404);
  }

  if (!existente.ativo) {
    return;
  }

  await prisma.questionario.update({
    where: { id: questionarioId },
    data: { ativo: false },
  });
}

export async function adicionarModulo(
  clinicaId: string,
  questionarioId: string,
  data: CreateQuestionarioModuloInput,
) {
  const alvo = await resolverQuestionarioParaMutacaoEstrutural(
    clinicaId,
    questionarioId,
  );

  const modulo = await prisma.$transaction(async (tx) => {
    await tx.modulo.updateMany({
      where: {
        questionarioId: alvo.questionarioId,
        ordem: { gte: data.ordem },
      },
      data: { ordem: { increment: 1 } },
    });

    return tx.modulo.create({
      data: {
        nome: data.nome,
        ordem: data.ordem,
        questionarioId: alvo.questionarioId,
      },
    });
  });

  return modulo;
}

export async function adicionarRegra(
  clinicaId: string,
  questionarioId: string,
  data: CreateQuestionarioRegrasInterpretacaoInput,
) {
  // Valida tudo antes de resolver a versão: o clone é gravado na hora, então um 400 depois dele
  // deixaria um clone ativo (ocupando cota) ou trocaria a versão ativa sem mudança (SAASN-228).
  // O 404 vem primeiro, para não revelar regras de questionário de outra clínica.
  await buscarQuestionarioDaClinica(clinicaId, questionarioId);

  if (data.pontuacaoMin > data.pontuacaoMax) {
    throw new AppError(
      "pontuacaoMin deve ser menor ou igual à pontuacaoMax",
      400,
    );
  }

  // Conferir no original equivale a conferir no clone: o clone copia as regras do original.
  const faixaSobreposta = await prisma.regraInterpretacao.findFirst({
    where: {
      questionarioId,
      NOT: [
        { pontuacaoMax: { lt: data.pontuacaoMin } },
        { pontuacaoMin: { gt: data.pontuacaoMax } },
      ],
    },
    select: { id: true },
  });

  if (faixaSobreposta) {
    throw new AppError(
      "Faixa de pontuação sobreposta com regra existente",
      400,
    );
  }

  const alvo = await resolverQuestionarioParaMutacaoEstrutural(
    clinicaId,
    questionarioId,
  );

  const regra = await prisma.regraInterpretacao.create({
    data: {
      questionarioId: alvo.questionarioId,
      pontuacaoMin: data.pontuacaoMin,
      pontuacaoMax: data.pontuacaoMax,
      classificacao: data.classificacao,
    },
  });

  return regra;
}

export async function criarQuestionarioDefault(clinicaId: string) {
  const clinica = await prisma.clinica.findUnique({ where: { id: clinicaId } });

  if (!clinica) {
    throw new AppError("Clínica não encontrada", 404);
  }

  const questionario = await criarQuestionarioPadraoParaClinica(clinicaId);

  return questionario;
}
