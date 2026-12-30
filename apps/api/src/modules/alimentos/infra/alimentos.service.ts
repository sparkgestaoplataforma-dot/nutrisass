import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import {
  AlimentoInput,
  CARENCIA_LIBERAR_VAGA_DIAS,
  CHAVES_COTA,
  type VagaPresaAlimento,
} from "@nutricao/shared";
import { apagarOuOcultar, emUso } from "@/shared/utils/apagar-ou-ocultar";
import { comTravaDaClinica, pacienteNaClinica } from "@/modules/vinculos/infra/vinculos.service";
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

// ---------------------------------------------------------------------------
// Vagas presas em planos de pacientes inativos (SAASN-241)
// ---------------------------------------------------------------------------

/** Plano em que o item está, com a situação do paciente na ficha DESTA clínica. */
function selectPlanoDoItem(clinicaId: string) {
  return {
    opcaoRefeicao: {
      select: {
        planoRefeicao: {
          select: {
            planoAlimentar: {
              select: {
                clinicaId: true,
                isTemplate: true,
                paciente: pacienteNaClinica(clinicaId, {
                  nome: true,
                  status: true,
                  inativadoEm: true,
                  anonimizadoEm: true,
                }),
              },
            },
          },
        },
      },
    },
  } as const satisfies Prisma.PlanoAlimentoSelect;
}

type UsoEmPlano = Prisma.PlanoAlimentoGetPayload<{ select: ReturnType<typeof selectPlanoDoItem> }>;

const FUSO_BRASILIA = "America/Sao_Paulo";

/** Meia-noite, em Brasília (UTC-3, sem horário de verão), do dia em que `data` caiu. */
function inicioDoDia(data: Date): Date {
  // "en-CA" formata como AAAA-MM-DD.
  return new Date(`${data.toLocaleDateString("en-CA", { timeZone: FUSO_BRASILIA })}T00:00:00-03:00`);
}

/**
 * Fim da carência do paciente inativo; `null` se a ficha foi anonimizada (libera na hora).
 * Conta por dia, e não pela hora da inativação: a mensagem e a tela mostram só a data, e nela
 * a vaga já precisa poder ser liberada.
 */
function fimDaCarencia(vinculo: { inativadoEm: Date | null; anonimizadoEm: Date | null }, agora: Date): Date | null {
  if (vinculo.anonimizadoEm) return null;
  // O banco garante a data em todo vínculo INATIVO; sem ela, a carência conta de agora.
  const fim = inicioDoDia(vinculo.inativadoEm ?? agora);
  fim.setUTCDate(fim.getUTCDate() + CARENCIA_LIBERAR_VAGA_DIAS);
  return fim;
}

/**
 * Regra única da lista e da liberação: a vaga só está presa se TODOS os usos do alimento
 * estão em planos desta clínica, de pacientes com vínculo INATIVO nela. Devolve `null` se não
 * há uso ou se algum uso é de outro tipo (paciente ativo, modelo), porque a vaga não voltaria.
 * `liberavelEm` é o fim da última carência ainda em curso.
 */
function avaliarVagaPresa(
  usos: UsoEmPlano[],
  clinicaId: string,
  agora: Date,
): { pacientes: string[]; liberavelEm: Date | null } | null {
  const nomes = new Map<string, string>();
  let liberavelEm: Date | null = null;

  for (const uso of usos) {
    const plano = uso.opcaoRefeicao.planoRefeicao.planoAlimentar;
    const vinculo = plano.paciente?.vinculos[0];
    if (plano.clinicaId !== clinicaId || plano.isTemplate || !plano.paciente || vinculo?.status !== "INATIVO") {
      return null;
    }
    nomes.set(plano.paciente.id, vinculo.nome);
    const fim = fimDaCarencia(vinculo, agora);
    if (fim && fim > agora && (!liberavelEm || fim > liberavelEm)) liberavelEm = fim;
  }

  if (nomes.size === 0) return null;
  return { pacientes: [...nomes.values()].sort((a, b) => a.localeCompare(b, "pt-BR")), liberavelEm };
}

/**
 * Alimentos excluídos que ainda ocupam vaga de `max_alimentos_custom` (SAASN-240) só por causa
 * de planos de pacientes inativos ou anonimizados. Traz nomes de pacientes excluídos: a rota é
 * só da gestão.
 */
export async function listarVagasPresas(clinicaId: string): Promise<VagaPresaAlimento[]> {
  const ocultosEmUso = await prisma.alimento.findMany({
    where: { clinicaId, ativo: false, planosAlimentos: { some: {} } },
    select: { id: true, nome: true, planosAlimentos: { select: selectPlanoDoItem(clinicaId) } },
    orderBy: { nome: "asc" },
  });

  const agora = new Date();
  return ocultosEmUso.flatMap((alimento) => {
    const vaga = avaliarVagaPresa(alimento.planosAlimentos, clinicaId, agora);
    if (!vaga) return [];
    return [
      {
        alimentoId: alimento.id,
        nome: alimento.nome,
        pacientes: vaga.pacientes,
        podeLiberar: vaga.liberavelEm === null,
        liberavelEm: vaga.liberavelEm?.toISOString() ?? null,
      },
    ];
  });
}

const MACROS = ["calorias", "proteinas", "carboidratos", "gorduras"] as const;
type Macros = Record<(typeof MACROS)[number], number | null>;

/**
 * Macros que faltam no item, calculados do alimento (valores por 100 g) antes de o vínculo
 * sumir. Mesma conta e arredondamento do montador (`calcMacrosPorGramas` no web). O valor já
 * gravado nunca é recalculado, e o que o alimento também não informa continua nulo.
 */
function macrosQueFaltam(
  item: Macros & { quantidade: number; medidaCaseira: { quantidadeEmGramas: number } | null },
  alimento: Macros,
): Partial<Macros> {
  const fator = (item.quantidade * (item.medidaCaseira?.quantidadeEmGramas ?? 1)) / 100;
  const faltam: Partial<Macros> = {};
  for (const macro of MACROS) {
    const por100g = alimento[macro];
    if (item[macro] === null && por100g !== null) {
      faltam[macro] = Math.round(por100g * fator * 10) / 10;
    }
  }
  return faltam;
}

/**
 * Unidade com o peso da medida caseira ("Fatia" → "Fatia (30g)", como no seletor do montador).
 * A medida é apagada junto com o alimento: sem isto, "2 Fatia" deixaria de dizer que são 60 g.
 * `undefined` se não há o que acrescentar: sem medida, peso já escrito ou medida de 1 g ("g", "ml").
 */
function unidadeComPeso(unidade: string, medidaCaseira: { quantidadeEmGramas: number } | null): string | undefined {
  if (!medidaCaseira || medidaCaseira.quantidadeEmGramas === 1) return undefined;
  const peso = String(medidaCaseira.quantidadeEmGramas);
  const jaTemPeso = new RegExp(`(^|[^\\d.,])${peso.replace(".", "[.,]")}\\s*g\\b`, "i").test(unidade);
  return jaTemPeso ? undefined : `${unidade.trim()} (${peso}g)`;
}

/**
 * Libera a vaga presa: os itens dos planos viram item livre (nome, quantidade, unidade com o
 * peso da medida caseira e macros ficam no histórico) e o alimento é apagado do cadastro.
 * Pacientes e planos não mudam.
 *
 * Não usa `apagarOuOcultar`: dentro da transação, o erro de FK aborta tudo no Postgres. É o que
 * se quer aqui: se surgir uma referência nova no meio, nada é gravado e a resposta é 409.
 */
export async function liberarVaga(id: string, clinicaId: string): Promise<void> {
  try {
    await comTravaDaClinica(clinicaId, async (tx) => {
      const alimento = await tx.alimento.findFirst({
        where: { id, clinicaId },
        select: {
          ativo: true,
          calorias: true,
          proteinas: true,
          carboidratos: true,
          gorduras: true,
          planosAlimentos: {
            select: {
              id: true,
              quantidade: true,
              unidade: true,
              calorias: true,
              proteinas: true,
              carboidratos: true,
              gorduras: true,
              medidaCaseira: { select: { quantidadeEmGramas: true } },
              ...selectPlanoDoItem(clinicaId),
            },
          },
        },
      });

      if (!alimento) {
        throw new AppError("Alimento não encontrado ou não pertence a esta clínica", 404);
      }
      if (alimento.ativo) {
        throw new AppError("Este alimento ainda está ativo. Exclua o alimento antes de liberar a vaga.", 409);
      }
      const itens = alimento.planosAlimentos;
      if (itens.length === 0) {
        throw new AppError("Este alimento não está em nenhum plano e já não ocupa vaga.", 409);
      }
      const vaga = avaliarVagaPresa(itens, clinicaId, new Date());
      if (!vaga) {
        throw new AppError(
          "Este alimento ainda é usado no plano de um paciente ativo ou em um modelo. A vaga não pode ser liberada.",
          409,
        );
      }
      if (vaga.liberavelEm) {
        const data = vaga.liberavelEm.toLocaleDateString("pt-BR", { timeZone: FUSO_BRASILIA });
        throw new AppError(
          `A vaga só pode ser liberada ${CARENCIA_LIBERAR_VAGA_DIAS} dias depois da inativação do paciente: a partir de ${data}.`,
          409,
        );
      }

      for (const item of itens) {
        const unidade = unidadeComPeso(item.unidade, item.medidaCaseira);
        const historico = { ...macrosQueFaltam(item, alimento), ...(unidade && { unidade }) };
        if (Object.keys(historico).length > 0) {
          await tx.planoAlimento.updateMany({ where: { id: item.id }, data: historico });
        }
      }
      await tx.planoAlimento.updateMany({
        where: { id: { in: itens.map((item) => item.id) } },
        data: { alimentoId: null, medidaCaseiraId: null },
      });
      await tx.alimento.delete({ where: { id } });
    });
  } catch (err) {
    if (!emUso(err)) throw err;
    throw new AppError(
      "O alimento passou a ser usado em outro plano. Nada foi alterado: atualize a lista e tente de novo.",
      409,
    );
  }
}
