import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler.js";
import { garantirPacienteVinculado } from "@/modules/vinculos/infra/vinculos.service";

export async function pegarAvaliacaoPorId(id: string, clinicaId: string) {
  const avaliacao = await prisma.avaliacao.findFirst({
    where: { id, clinicaId },
    include: {
      questionario: {
        include: {
          regras: {
            orderBy: { pontuacaoMin: "asc" },
          },
        },
      },
    },
  });

  if (!avaliacao) {
    throw new AppError("Avaliação não encontrada", 404);
  }

  return {
    ...avaliacao,
    regraInterpretacao: avaliacao.questionario.regras.find(
      (regra) =>
        avaliacao.scoreTotal >= regra.pontuacaoMin &&
        avaliacao.scoreTotal <= regra.pontuacaoMax,
    )?.classificacao,
  };
}

export async function pegarAvaliacaoComRespostas(id: string, clinicaId: string) {
  const avaliacao = await prisma.avaliacao.findFirst({
    where: { id, clinicaId },
    include: {
      questionario: {
        include: {
          labelEscolha: {
            orderBy: { nota: "asc" },
          },
          regras: {
            orderBy: { pontuacaoMin: "asc" },
          },
          modulos: {
            orderBy: { ordem: "asc" },
            include: {
              perguntas: {
                orderBy: { ordem: "asc" },
                include: {
                  respostas: {
                    where: {
                      avaliacaoId: id,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!avaliacao) {
    throw new AppError("Avaliação não encontrada", 404);
  }

  return {
    ...avaliacao,
    regraInterpretacao: avaliacao.questionario.regras.find(
      (regra) =>
        avaliacao.scoreTotal >= regra.pontuacaoMin &&
        avaliacao.scoreTotal <= regra.pontuacaoMax,
    )?.classificacao,
  };
}

export async function pegarAvaliacoesPorPacienteId(
  pacienteId: string,
  clinicaId: string,
  page: number = 1,
  limit: number = 20,
) {
  // Leitura do histórico da própria clínica (permitida mesmo com vínculo encerrado).
  await garantirPacienteVinculado(pacienteId, clinicaId, { permitirEncerrado: true });

  const skip = (page - 1) * limit;

  const [avaliacoes, total] = await Promise.all([
    prisma.avaliacao.findMany({
      where: { pacienteId, clinicaId },
      orderBy: { dataRealizacao: "desc" },
      skip,
      take: limit,
      include: {
        questionario: {
          include: {
            regras: {
              orderBy: { pontuacaoMin: "asc" },
            },
          },
        },
      },
    }),
    prisma.avaliacao.count({
      where: { pacienteId, clinicaId },
    })
  ]);

  const data = avaliacoes.map((avaliacao) => {
    const regra = avaliacao.questionario.regras.find(
      (regra) =>
        avaliacao.scoreTotal >= regra.pontuacaoMin &&
        avaliacao.scoreTotal <= regra.pontuacaoMax,
    );

    return {
      ...avaliacao,
      regraInterpretacao: regra?.classificacao ?? null,
    };
  });

  return {
    data,
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

export async function excluirAvaliacao(id: string, clinicaId: string) {
  const avaliacao = await prisma.avaliacao.findFirst({
    where: { id, clinicaId },
  });

  if (!avaliacao) {
    throw new AppError("Avaliação não encontrada", 404);
  }

  // Vínculo encerrado: histórico somente leitura.
  await garantirPacienteVinculado(avaliacao.pacienteId, clinicaId);

  await prisma.avaliacao.delete({ where: { id } });
}
