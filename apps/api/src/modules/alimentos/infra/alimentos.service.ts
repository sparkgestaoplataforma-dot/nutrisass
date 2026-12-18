import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { AlimentoInput, CHAVES_COTA } from "@nutricao/shared";
import { apagarOuOcultar } from "@/shared/utils/apagar-ou-ocultar";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";

export async function pegarAlimentos(
  clinicaId: string,
  q?: string,
  page: number = 1,
  limit: number = 20,
  tipo?: "taco" | "custom",
) {
  const skip = (page - 1) * limit;

  // Alimentos ocultos (excluídos) não aparecem na busca (SAASN-184).
  const where: any = { ativo: true };

  if (tipo === "taco") {
    where.clinicaId = null;
  } else if (tipo === "custom") {
    where.clinicaId = clinicaId;
  } else {
    where.OR = [
      { clinicaId: null }, // Alimentos Globais (TACO)
      { clinicaId: clinicaId }, // Alimentos customizados da clínica
    ];
  }

  if (q) {
    where.nome = { contains: q, mode: "insensitive" };
  }

  const [total, alimentos] = await Promise.all([
    prisma.alimento.count({ where }),
    prisma.alimento.findMany({
      where,
      include: {
        medidasCaseiras: { where: { ativo: true } },
      },
      orderBy: [
        { clinicaId: "desc" }, // Prioriza listar os da clínica primeiro se houver
        { nome: "asc" },
      ],
      skip,
      take: limit,
    }),
  ]);

  return {
    data: alimentos,
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

/**
 * Cria um alimento personalizado da clínica. Ocupa a cota `max_alimentos_custom`
 * (SAASN-221): a clínica é travada e a cota checada na mesma transação da gravação.
 * Editar, excluir e usar alimentos que já existem não passam pela cota.
 */
export async function criarAlimento(clinicaId: string, data: AlimentoInput) {
  const { medidasCaseiras, ...alimentoData } = data;

  return comTravaDaClinica(clinicaId, async (tx) => {
    await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_ALIMENTOS_CUSTOM);
    return tx.alimento.create({
      data: {
        ...alimentoData,
        clinicaId, // Sempre vincula à clínica, apenas o seed cria alimentos globais
        medidasCaseiras: medidasCaseiras
          ? {
              create: medidasCaseiras.map((m) => ({
                nome: m.nome,
                quantidadeEmGramas: m.quantidadeEmGramas,
              })),
            }
          : undefined,
      },
      include: {
        medidasCaseiras: true,
      },
    });
  });
}

/**
 * Leitura por id: encontra também alimentos ocultos, porque planos alimentares antigos
 * os referenciam. As medidas listadas são só as ativas (as que podem ser escolhidas).
 */
export async function pegarAlimentoPorId(id: string, clinicaId: string) {
  const alimento = await prisma.alimento.findFirst({
    where: {
      id,
      OR: [{ clinicaId: null }, { clinicaId: clinicaId }],
    },
    include: {
      medidasCaseiras: { where: { ativo: true } },
    },
  });

  if (!alimento) {
    throw new AppError("Alimento não encontrado", 404);
  }

  return alimento;
}

/**
 * Atualiza as medidas caseiras sem nunca apagar (SAASN-184): planos alimentares já
 * montados referenciam a medida e recalculam macros a partir dos gramas dela.
 * - medida igual (mesmo nome e gramas) a uma ativa: mantida;
 * - medida nova ou com gramas alterados: criada como nova medida;
 * - medida ativa que não veio no payload: ocultada (`ativo = false`).
 */
async function sincronizarMedidasCaseiras(
  tx: Prisma.TransactionClient,
  alimentoId: string,
  medidas: NonNullable<AlimentoInput["medidasCaseiras"]>,
) {
  const atuais = await tx.medidaCaseira.findMany({
    where: { alimentoId, ativo: true },
    select: { id: true, nome: true, quantidadeEmGramas: true },
  });

  const mantidas = new Set<string>();
  for (const medida of medidas) {
    const igual = atuais.find(
      (a) =>
        !mantidas.has(a.id) &&
        a.nome === medida.nome &&
        a.quantidadeEmGramas === medida.quantidadeEmGramas,
    );
    if (igual) {
      mantidas.add(igual.id);
      continue;
    }
    await tx.medidaCaseira.create({
      data: { alimentoId, nome: medida.nome, quantidadeEmGramas: medida.quantidadeEmGramas },
    });
  }

  const removidas = atuais.filter((a) => !mantidas.has(a.id)).map((a) => a.id);
  if (removidas.length > 0) {
    await tx.medidaCaseira.updateMany({
      where: { id: { in: removidas } },
      data: { ativo: false },
    });
  }
}

export async function atualizar(
  id: string,
  clinicaId: string,
  data: AlimentoInput,
) {
  const alimento = await prisma.alimento.findFirst({
    where: { id, clinicaId, ativo: true },
  });

  if (!alimento) {
    throw new AppError(
      "Alimento não encontrado ou não pertence a esta clínica",
      404,
    );
  }

  const { medidasCaseiras, ...alimentoData } = data;

  const updated = await prisma.$transaction(async (tx) => {
    // Sem `medidasCaseiras` no payload, as medidas atuais ficam como estão.
    if (medidasCaseiras) await sincronizarMedidasCaseiras(tx, id, medidasCaseiras);
    return tx.alimento.update({
      where: { id },
      data: alimentoData,
      include: { medidasCaseiras: { where: { ativo: true } } },
    });
  });

  return updated;
}

export async function excluir(id: string, clinicaId: string) {
  const alimento = await prisma.alimento.findFirst({
    where: { id, clinicaId, ativo: true },
  });

  if (!alimento) {
    throw new AppError(
      "Alimento não encontrado ou não pertence a esta clínica",
      404,
    );
  }

  // Sem uso é apagado (medidas caseiras vão junto); se o alimento ou alguma medida
  // estiver em plano alimentar, o banco recusa e ele é só ocultado.
  await apagarOuOcultar(
    () => prisma.alimento.delete({ where: { id } }),
    () => prisma.alimento.update({ where: { id }, data: { ativo: false } }),
  );

  return { message: "Alimento excluído com sucesso" };
}
