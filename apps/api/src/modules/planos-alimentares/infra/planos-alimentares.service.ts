import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { CHAVES_COTA, CreatePlanoAlimentarInput, UpdatePlanoAlimentarInput, ehPerfilAdministrador } from "@nutricao/shared";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import {
  comTravaDaClinica,
  escopoLeituraHistorico,
  escopoLeituraRegistro,
  fichaDoPaciente,
  garantirPacienteVinculado,
  incluirClinicaDeOrigem,
  pacienteNaClinica,
} from "@/modules/vinculos/infra/vinculos.service";

type RefeicoesPlano = CreatePlanoAlimentarInput["refeicoes"];

/**
 * Garante que os alimentos referenciados são da tabela global (TACO) ou da própria
 * clínica, e que cada medida caseira pertence ao alimento do item. Impede que um plano
 * referencie alimentos personalizados de outra clínica.
 */
async function garantirAlimentosDaClinica(refeicoes: RefeicoesPlano, clinicaId: string) {
  const itens = refeicoes.flatMap((r) => r.opcoes.flatMap((o) => o.alimentos));

  const alimentoIds = [...new Set(itens.flatMap((i) => (i.alimentoId ? [i.alimentoId] : [])))];
  if (alimentoIds.length > 0) {
    const permitidos = await prisma.alimento.count({
      where: { id: { in: alimentoIds }, OR: [{ clinicaId: null }, { clinicaId }] },
    });
    if (permitidos !== alimentoIds.length) {
      throw new AppError("Alimento não encontrado", 400);
    }
  }

  const medidaIds = [...new Set(itens.flatMap((i) => (i.medidaCaseiraId ? [i.medidaCaseiraId] : [])))];
  if (medidaIds.length > 0) {
    const medidas = await prisma.medidaCaseira.findMany({
      where: { id: { in: medidaIds } },
      select: { id: true, alimentoId: true },
    });
    const alimentoDaMedida = new Map(medidas.map((m) => [m.id, m.alimentoId]));
    const medidaInvalida = itens.some(
      (i) => i.medidaCaseiraId && alimentoDaMedida.get(i.medidaCaseiraId) !== i.alimentoId,
    );
    if (medidaInvalida) {
      throw new AppError("Medida caseira não pertence ao alimento informado", 400);
    }
  }
}

/** Planos de paciente só são alterados enquanto o vínculo do paciente estiver ATIVO. */
async function garantirPlanoEditavel(plano: { pacienteId: string | null }, clinicaId: string) {
  if (plano.pacienteId) await garantirPacienteVinculado(plano.pacienteId, clinicaId);
}

export interface ExcluirPlanoActor {
  usuarioId: string;
  perfil: string;
  tipoClinica?: "AUTONOMO" | "CLINICA";
}

/**
 * Cria um plano de paciente ou um modelo da clínica (`isTemplate`).
 *
 * Só o modelo ocupa cota (`max_templates_plano`, SAASN-221): ele é gravado dentro do
 * `comTravaDaClinica`, com a cota checada depois da trava. O plano de paciente segue fora
 * de transação e sem travar a clínica, para não serializar o atendimento. As validações
 * (paciente e alimentos) vêm antes, para que um pedido inválido responda 4xx e não 402.
 */
export async function criarPlanoAlimentar(
  clinicaId: string,
  usuarioId: string,
  data: CreatePlanoAlimentarInput
) {
  const { 
    pacienteId, isTemplate, titulo, objetivo, 
    metaCalorias, metaProteinas, metaCarboidratos, metaGorduras, 
    recomendacaoAguaMl, observacoes, refeicoes 
  } = data;

  if (!isTemplate) {
    if (!pacienteId) {
      throw new AppError("Paciente não encontrado nesta clínica", 404);
    }
    await garantirPacienteVinculado(pacienteId, clinicaId);
  }

  await garantirAlimentosDaClinica(refeicoes, clinicaId);

  const args = {
    data: {
      clinicaId,
      usuarioId,
      pacienteId: isTemplate ? null : (pacienteId ?? null),
      ...(isTemplate ? { isTemplate: true } : {}),
      titulo,
      objetivo,
      metaCalorias,
      metaProteinas,
      metaCarboidratos,
      metaGorduras,
      recomendacaoAguaMl,
      observacoes,
      refeicoes: {
        create: refeicoes.map((refeicao) => ({
          nome: refeicao.nome,
          horario: refeicao.horario,
          ordem: refeicao.ordem,
          opcoes: {
            create: refeicao.opcoes.map((opcao) => ({
              nome: opcao.nome,
              ordem: opcao.ordem,
              alimentos: {
                create: opcao.alimentos.map((alimento) => ({
                  alimentoId: alimento.alimentoId,
                  medidaCaseiraId: alimento.medidaCaseiraId,
                  alimento: alimento.alimento,
                  quantidade: alimento.quantidade,
                  unidade: alimento.unidade,
                  calorias: alimento.calorias,
                  proteinas: alimento.proteinas,
                  carboidratos: alimento.carboidratos,
                  gorduras: alimento.gorduras,
                  observacao: alimento.observacao,
                })),
              },
            })),
          },
        })),
      },
    },
    include: {
      refeicoes: {
        orderBy: { ordem: "asc" },
        include: {
          opcoes: {
            orderBy: { ordem: "asc" },
            include: {
              alimentos: {
                include: {
                  alimentoRel: {
                    include: { medidasCaseiras: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  } satisfies Prisma.PlanoAlimentarCreateArgs;

  if (!isTemplate) return prisma.planoAlimentar.create(args);

  return comTravaDaClinica(clinicaId, async (tx) => {
    await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_TEMPLATES_PLANO);
    return tx.planoAlimentar.create(args);
  });
}

export async function pegarPlanosAlimentares(
  clinicaId: string,
  pacienteId?: string,
  isTemplate: boolean = false,
) {
  if (isTemplate && pacienteId) {
    throw new AppError(
      "Não é permitido filtrar por pacienteId ao listar modelos de cardápio",
      400,
    );
  }

  // Modelos de cardápio são sempre da própria clínica. Planos de um paciente: histórico
  // da própria clínica (inclusive com vínculo encerrado) e, com aceite vigente do termo
  // de compartilhamento, todos os do paciente (somente leitura).
  const where: Prisma.PlanoAlimentarWhereInput = pacienteId
    ? { ...(await escopoLeituraHistorico(pacienteId, clinicaId)), isTemplate }
    : { clinicaId, isTemplate };

  const planos = await prisma.planoAlimentar.findMany({
    where,
    orderBy: { criadoEm: "desc" },
    include: {
      ...incluirClinicaDeOrigem,
      paciente: pacienteNaClinica(clinicaId, { nome: true }),
      refeicoes: {
        orderBy: { ordem: "asc" },
        include: {
          opcoes: {
            orderBy: { ordem: "asc" },
            include: {
              alimentos: {
                include: {
                  alimentoRel: {
                    include: { medidasCaseiras: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  // Nome do paciente: ficha da clínica da SESSÃO (também em planos de outras clínicas).
  return planos.map((plano) => ({
    ...plano,
    paciente: plano.paciente ? fichaDoPaciente(plano.paciente) : null,
  }));
}

/**
 * Plano por id. Sem `pacienteId`, somente planos/modelos da própria clínica (edição).
 * Com `pacienteId`, também planos desse paciente criados em outras clínicas, se ele
 * autorizou esta clínica (termo de compartilhamento — visualização/PDF, somente leitura).
 */
export async function pegarPlanoAlimentarPorId(id: string, clinicaId: string, pacienteId?: string) {
  const escopo = await escopoLeituraRegistro(clinicaId, pacienteId);

  const plano = await prisma.planoAlimentar.findFirst({
    where: { id, ...escopo },
    include: {
      clinica: { select: { nome: true, logomarca: true } },
      usuario: { select: { nome: true, email: true, crn: true } },
      paciente: {
        select: {
          id: true,
          dataNascimento: true,
          vinculos: { where: { clinicaId }, select: { nome: true }, take: 1 },
        },
      },
      refeicoes: {
        orderBy: { ordem: "asc" },
        include: {
          opcoes: {
            orderBy: { ordem: "asc" },
            include: {
              alimentos: {
                include: {
                  alimentoRel: {
                    include: { medidasCaseiras: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!plano) {
    throw new AppError("Plano alimentar não encontrado", 404);
  }

  return { ...plano, paciente: plano.paciente ? fichaDoPaciente(plano.paciente) : null };
}

export async function editarPlanoAlimentar(
  id: string,
  clinicaId: string,
  data: UpdatePlanoAlimentarInput
) {
  const existente = await prisma.planoAlimentar.findFirst({
    where: { id, clinicaId },
  });

  if (!existente) {
    throw new AppError("Plano alimentar não encontrado", 404);
  }

  const { 
    titulo, objetivo, metaCalorias, metaProteinas, metaCarboidratos, 
    metaGorduras, recomendacaoAguaMl, observacoes, refeicoes 
  } = data;

  await garantirPlanoEditavel(existente, clinicaId);
  if (refeicoes) await garantirAlimentosDaClinica(refeicoes, clinicaId);

  const updateData: Prisma.PlanoAlimentarUpdateInput = {
    titulo,
    objetivo,
    metaCalorias,
    metaProteinas,
    metaCarboidratos,
    metaGorduras,
    recomendacaoAguaMl,
    observacoes,
  };

  return await prisma.$transaction(async (tx) => {
    if (refeicoes) {
      // Exclui as refeicoes existentes (em cascata as opcoes e alimentos)
      await tx.planoRefeicao.deleteMany({
        where: { planoAlimentarId: id },
      });

      updateData.refeicoes = {
        create: refeicoes.map((refeicao) => ({
          nome: refeicao.nome,
          horario: refeicao.horario,
          ordem: refeicao.ordem,
          opcoes: {
            create: refeicao.opcoes.map((opcao) => ({
              nome: opcao.nome,
              ordem: opcao.ordem,
              alimentos: {
                create: opcao.alimentos.map((alimento) => ({
                  alimentoId: alimento.alimentoId,
                  medidaCaseiraId: alimento.medidaCaseiraId,
                  alimento: alimento.alimento,
                  quantidade: alimento.quantidade,
                  unidade: alimento.unidade,
                  calorias: alimento.calorias,
                  proteinas: alimento.proteinas,
                  carboidratos: alimento.carboidratos,
                  gorduras: alimento.gorduras,
                  observacao: alimento.observacao,
                })),
              },
            })),
          },
        })),
      };
    }

    const planoAtualizado = await tx.planoAlimentar.update({
      where: { id },
      data: updateData,
      include: {
        refeicoes: {
          orderBy: { ordem: "asc" },
          include: {
            opcoes: {
              orderBy: { ordem: "asc" },
              include: {
                alimentos: {
                  include: {
                    alimentoRel: {
                      include: { medidasCaseiras: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    return planoAtualizado;
  });
}

export async function excluirPlanoAlimentar(
  id: string,
  clinicaId: string,
  actor: ExcluirPlanoActor,
) {
  const existente = await prisma.planoAlimentar.findFirst({
    where: { id, clinicaId },
  });

  if (!existente) {
    throw new AppError("Plano alimentar não encontrado", 404);
  }

  await garantirPlanoEditavel(existente, clinicaId);

  if (existente.isTemplate && actor.tipoClinica !== "AUTONOMO") {
    const isAdmin = ehPerfilAdministrador(actor.perfil);
    const isAutor = existente.usuarioId === actor.usuarioId;
    if (!isAdmin && !isAutor) {
      throw new AppError(
        "Apenas o autor ou um administrador pode excluir modelos compartilhados da clínica",
        403,
      );
    }
  }

  await prisma.planoAlimentar.delete({
    where: { id },
  });

  return { success: true };
}

