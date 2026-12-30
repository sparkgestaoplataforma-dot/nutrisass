import { CHAVES_COTA } from "@nutricao/shared";
import type { Prisma } from "@/shared/providers/prisma";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";

type CategoriaSintomas = {
  categoria: string;
  sintomas: string[];
};

const QUESTIONARIO_PADRAO_NOME = "Rastreamento de Hipersensibilidades";
const QUESTIONARIO_PADRAO_VERSAO = 1;

const CATEGORIAS_SINTOMAS: CategoriaSintomas[] = [
  {
    categoria: "Cabeça",
    sintomas: ["dor de cabeça", "desmaio", "tonturas", "insônia"],
  },
  {
    categoria: "Olhos",
    sintomas: ["coceira", "inchaço", "olheiras", "visão borrada"],
  },
  {
    categoria: "Ouvidos",
    sintomas: ["coceira", "dores", "fluido", "zumbido"],
  },
  {
    categoria: "Nariz",
    sintomas: ["entupido", "sinusite", "ataques de espirro"],
  },
  {
    categoria: "Boca/Garganta",
    sintomas: ["muco", "tosse", "dor de garganta", "língua/lábios", "aftas"],
  },
  {
    categoria: "Pele",
    sintomas: ["acne", "pele seca", "cabelo", "vermelhidão", "suor excessivo"],
  },
  {
    categoria: "Coração",
    sintomas: ["batimento falhando/rápido", "dor no peito", "congestão"],
  },
  {
    categoria: "Pulmão",
    sintomas: ["asma", "falta de fôlego", "dificuldade respiratória"],
  },
  {
    categoria: "Trato Digestivo",
    sintomas: [
      "náuseas",
      "diarreia",
      "constipação",
      "distensão",
      "arrotos",
      "azia",
      "dor estomacal",
    ],
  },
  {
    categoria: "Articulações/Músculos",
    sintomas: ["dor articular", "artrite", "rigidez", "dolorido", "fraqueza"],
  },
  {
    categoria: "Energia/Atividade",
    sintomas: ["fadiga", "apatia", "hiperatividade", "dificuldade de relaxar"],
  },
  {
    categoria: "Mente",
    sintomas: [
      "memória",
      "confusão",
      "concentração",
      "coordenação motora",
      "decisão",
      "repetições",
      "pronúncia",
      "aprendizagem",
    ],
  },
  {
    categoria: "Emocional",
    sintomas: ["humor", "ansiedade", "raiva", "depressão"],
  },
  {
    categoria: "Outros",
    sintomas: ["doença frequente", "urgência urinária", "corrimento", "edema"],
  },
];

const REGRAS_PADRAO = [
  {
    pontuacaoMin: 0,
    pontuacaoMax: 30,
    classificacao:
      "Pessoa mais saudável, menores chances de hipersensibilidades",
  },
  {
    pontuacaoMin: 31,
    pontuacaoMax: 39,
    classificacao: "Indicativo de existência de hipersensibilidades",
  },
  {
    pontuacaoMin: 40,
    pontuacaoMax: 99,
    classificacao: "Absoluta certeza de existência de hipersensibilidade",
  },
  {
    pontuacaoMin: 100,
    pontuacaoMax: 9999,
    classificacao:
      "Saúde muito ruim — alta dificuldade para tarefas diárias, possível associação com doenças crônicas e degenerativas",
  },
];

const LABELS_ESCOLHA_PADRAO = {
  0: "Nunca ou quase nunca teve esse sintoma",
  1: "Ocasionalmente teve, mas não foi severo",
  2: "Ocasionalmente teve, efeito severo",
  3: "Frequentemente teve, efeito não severo",
  4: "Frequentemente teve, efeito foi severo",
} as const;

async function upsertLabelsEscolhaPadrao(
  tx: Prisma.TransactionClient,
  questionarioId: string,
) {
  // Em sequência: a transação interativa usa uma conexão só.
  for (const [nota, label] of Object.entries(LABELS_ESCOLHA_PADRAO)) {
    await tx.labelEscolha.upsert({
      where: {
        questionarioId_nota: {
          questionarioId,
          nota: Number(nota),
        },
      },
      update: { label: label },
      create: {
        questionarioId,
        nota: Number(nota),
        label: label,
      },
    });
  }
}

export function getQuestionarioPadraoNome() {
  return QUESTIONARIO_PADRAO_NOME;
}

/**
 * Questionário padrão da clínica (onboarding e seed). Tudo roda com a clínica travada
 * (SAASN-222): dois pedidos simultâneos não criam dois padrões, e só o caminho que cria passa
 * por `max_questionarios` (o padrão ocupa a cota, regra 05). O padrão que já existe com
 * módulos é devolvido sem consumir nada.
 */
export async function criarQuestionarioPadraoParaClinica(clinicaId: string) {
  return comTravaDaClinica(clinicaId, async (tx) => {
    const existente = await tx.questionario.findFirst({
      where: {
        clinicaId,
        nome: QUESTIONARIO_PADRAO_NOME,
        versao: QUESTIONARIO_PADRAO_VERSAO,
      },
    });

    if (existente) {
      const moduloCount = await tx.modulo.count({
        where: { questionarioId: existente.id },
      });

      if (moduloCount > 0) {
        await upsertLabelsEscolhaPadrao(tx, existente.id);
        return existente;
      }

      console.warn(
        `Questionário "${QUESTIONARIO_PADRAO_NOME}" encontrado sem módulos (registro fantasma). Removendo e recriando...`,
      );
      // Apagado antes da cota: o fantasma ativo não conta contra o padrão que o substitui.
      await tx.questionario.delete({ where: { id: existente.id } });
    }

    await assertQuota(tx, clinicaId, CHAVES_COTA.MAX_QUESTIONARIOS);

    return tx.questionario.create({
      data: {
        clinicaId,
        nome: QUESTIONARIO_PADRAO_NOME,
        versao: QUESTIONARIO_PADRAO_VERSAO,
        ativo: true,
        labelEscolha: {
          create: Object.entries(LABELS_ESCOLHA_PADRAO).map(([nota, label]) => ({
            nota: Number(nota),
            label: label,
          })),
        },
        modulos: {
          create: CATEGORIAS_SINTOMAS.map((categoria, indiceModulo) => ({
            nome: categoria.categoria,
            ordem: indiceModulo + 1,
            perguntas: {
              create: categoria.sintomas.map((sintoma, indicePergunta) => ({
                descricao: sintoma,
                ordem: indicePergunta + 1,
              })),
            },
          })),
        },
        regras: {
          create: REGRAS_PADRAO,
        },
      },
    });
  });
}
