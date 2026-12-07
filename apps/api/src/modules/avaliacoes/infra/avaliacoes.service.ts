import { prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler.js";
import {
  escopoLeituraHistorico,
  escopoLeituraRegistro,
  garantirPacienteVinculado,
  incluirClinicaDeOrigem,
} from "@/modules/vinculos/infra/vinculos.service";

/**
 * Avaliações (questionários respondidos). Leitura: própria clínica e, com aceite
 * vigente do termo de compartilhamento solicitado por esta clínica, todas as do
 * paciente. Leitura por id de registro de outra clínica exige informar o paciente
 * (`pacienteId`), cujo vínculo e autorização são validados. Exclusão: somente a
 * clínica de origem.
 */

export async function pegarAvaliacaoPorId(id: string, clinicaId: string, pacienteId?: string) {
  const escopo = await escopoLeituraRegistro(clinicaId, pacienteId);

  const avaliacao = await prisma.avaliacao.findFirst({
    where: { id, ...escopo },
    include: {
      ...incluirClinicaDeOrigem,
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

export async function pegarAvaliacaoComRespostas(id: string, clinicaId: string, pacienteId?: string) {
  const escopo = await escopoLeituraRegistro(clinicaId, pacienteId);

  const avaliacao = await prisma.avaliacao.findFirst({
    where: { id, ...escopo },
    include: {
      ...incluirClinicaDeOrigem,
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
  // Histórico da própria clínica (inclusive com vínculo encerrado) e, com aceite vigente
  // do termo de compartilhamento, todo o histórico do paciente.
  const escopo = await escopoLeituraHistorico(pacienteId, clinicaId);

  const skip = (page - 1) * limit;

  const [avaliacoes, total] = await Promise.all([
    prisma.avaliacao.findMany({
      where: escopo,
      orderBy: { dataRealizacao: "desc" },
      skip,
      take: limit,
      include: {
        ...incluirClinicaDeOrigem,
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
      where: escopo,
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
  // Somente a clínica de origem exclui, mesmo com o histórico compartilhado.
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
