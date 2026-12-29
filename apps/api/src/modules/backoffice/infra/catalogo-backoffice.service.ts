import { isDeepStrictEqual } from "node:util";
import {
  cotasJsonSchema,
  efeitoAdicionalSchema,
  recursosJsonSchema,
  type AdicionalBackoffice,
  type CatalogoBackoffice,
  type CriarAdicionalInput,
  type CriarPlanoInput,
  type EditarAdicionalInput,
  type EditarPlanoInput,
  type PlanoBackoffice,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";
import { CHAVES_ASSENTO } from "@/modules/assinaturas/domain/excedente-assentos";
import { ajustarAoAumentoDeLimite } from "@/modules/assinaturas/infra/adaptacao.service";
import {
  invalidarEntitlementsDeVarias,
  lerEntitlementsNaTransacao,
} from "@/modules/assinaturas/infra/entitlements.service";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { registrarAuditoria } from "./auditoria";

/**
 * Catálogo de planos e adicionais no painel do operador (SAASN-246, F3.4a).
 *
 * - Preço tem *grandfathering*: o valor contratado fica na assinatura, e nada daqui o toca.
 * - Limite não tem: vale na hora para quem já está no plano. Se sobe, quem saiu por downgrade volta
 *   na hora; se cai, ninguém perde equipe aqui: o job diário abre os 60 dias (SAASN-256).
 * - LGPD (regra 05 §5): sai só o número de contratações, nunca quais clínicas.
 */

/** Quem fez a ação, para a auditoria. */
interface AutorDaAcao {
  operadorId: string;
  ip?: string;
}

const SELECT_PLANO = {
  id: true,
  codigo: true,
  nome: true,
  descricao: true,
  precoCentavos: true,
  ordemExibicao: true,
  destaqueAncora: true,
  cotasJson: true,
  recursosJson: true,
  ativo: true,
  atualizadoEm: true,
  _count: { select: { assinaturas: true } },
} as const satisfies Prisma.PlanoSelect;

const SELECT_ADICIONAL = {
  id: true,
  codigo: true,
  nome: true,
  descricao: true,
  precoCentavos: true,
  multiplicavel: true,
  efeitoJson: true,
  ativo: true,
  atualizadoEm: true,
  _count: { select: { contratacoes: true } },
} as const satisfies Prisma.AdicionalSelect;

type PlanoLido = Prisma.PlanoGetPayload<{ select: typeof SELECT_PLANO }>;
type AdicionalLido = Prisma.AdicionalGetPayload<{ select: typeof SELECT_ADICIONAL }>;

/** Chave desconhecida (de uma migration mais nova) é ignorada, como no motor (regra 05 §1). */
const cotasLidasSchema = cotasJsonSchema.strip();
const recursosLidosSchema = recursosJsonSchema.strip();

function paraPlano({ cotasJson, recursosJson, atualizadoEm, _count, ...plano }: PlanoLido): PlanoBackoffice {
  return {
    ...plano,
    cotas: cotasLidasSchema.safeParse(cotasJson).data ?? null,
    recursos: recursosLidosSchema.safeParse(recursosJson).data ?? null,
    atualizadoEm: atualizadoEm.toISOString(),
    contratacoes: _count.assinaturas,
  };
}

function paraAdicional({ efeitoJson, atualizadoEm, _count, ...adicional }: AdicionalLido): AdicionalBackoffice {
  return {
    ...adicional,
    efeito: efeitoAdicionalSchema.safeParse(efeitoJson).data ?? null,
    atualizadoEm: atualizadoEm.toISOString(),
    contratacoes: _count.contratacoes,
  };
}

/** Todo o catálogo, inclusive o que está fora de venda. */
export async function obterCatalogoBackoffice(): Promise<CatalogoBackoffice> {
  const [planos, adicionais] = await Promise.all([
    prisma.plano.findMany({ select: SELECT_PLANO, orderBy: [{ ordemExibicao: "asc" }, { codigo: "asc" }] }),
    prisma.adicional.findMany({ select: SELECT_ADICIONAL, orderBy: [{ nome: "asc" }, { codigo: "asc" }] }),
  ]);
  return { planos: planos.map(paraPlano), adicionais: adicionais.map(paraAdicional) };
}

/**
 * O Gratuito é a base de toda clínica e o piso do motor de limites: não sai de venda nem tem preço.
 * Os demais só ficam à venda com preço, como o adicional: de graça é cortesia (SAASN-248). Fica
 * aqui, e não no schema, porque o corpo da edição não traz o código.
 */
function conferirVenda(codigo: string, { ativo, precoCentavos }: { ativo: boolean; precoCentavos: number }): void {
  if (codigo !== CODIGO_PLANO_GRATUITO) {
    if (ativo && precoCentavos === 0) throw new AppError("Defina um preço maior que zero para ativar o plano", 422);
    return;
  }
  if (!ativo) throw new AppError("O plano Gratuito não pode ser desativado", 409);
  if (precoCentavos !== 0) throw new AppError("O plano Gratuito não pode ter preço", 409);
}

function conferirVersao(lida: string, atual: Date): void {
  if (new Date(lida).getTime() !== atual.getTime()) {
    throw new AppError("Este item foi alterado por outro operador. Recarregue e tente de novo.", 409);
  }
}

/** Colunas gravadas a partir do corpo: explícitas, para nada além delas chegar ao banco. */
const colunasDoPlano = (dados: Omit<CriarPlanoInput, "codigo">) => ({
  nome: dados.nome,
  descricao: dados.descricao,
  precoCentavos: dados.precoCentavos,
  ordemExibicao: dados.ordemExibicao,
  destaqueAncora: dados.destaqueAncora,
  cotasJson: dados.cotas,
  recursosJson: dados.recursos,
  ativo: dados.ativo,
});

const colunasDoAdicional = (dados: Omit<CriarAdicionalInput, "codigo">) => ({
  nome: dados.nome,
  descricao: dados.descricao,
  precoCentavos: dados.precoCentavos,
  multiplicavel: dados.multiplicavel,
  efeitoJson: dados.efeito,
  ativo: dados.ativo,
});

/** As mesmas colunas, lidas do banco, para o "antes" da auditoria. */
function valoresAtuais<T extends object>(colunas: T, lido: Record<keyof T, unknown>): Prisma.InputJsonObject {
  return Object.fromEntries(Object.keys(colunas).map((c) => [c, lido[c as keyof T]])) as Prisma.InputJsonObject;
}

/** Cria com a auditoria; o índice único decide o código repetido, também sob corrida. */
async function criarComCodigoUnico<T>(criar: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(criar);
  } catch (erro) {
    if (isViolacaoUnicidade(erro)) throw new AppError("Já existe um item com este código", 409);
    throw erro;
  }
}

export async function criarPlano(dados: CriarPlanoInput, autor: AutorDaAcao): Promise<PlanoBackoffice> {
  const { codigo } = dados;
  conferirVenda(codigo, dados);
  const colunas = colunasDoPlano(dados);

  return criarComCodigoUnico(async (tx) => {
    const plano = await tx.plano.create({ data: { codigo, ...colunas }, select: SELECT_PLANO });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.CRIAR_PLANO,
      alvoTipo: "Plano",
      alvoId: plano.id,
      detalhes: { antes: null, depois: { codigo, ...colunas } },
    });
    return paraPlano(plano);
  });
}

export async function criarAdicional(dados: CriarAdicionalInput, autor: AutorDaAcao): Promise<AdicionalBackoffice> {
  const { codigo } = dados;
  const colunas = colunasDoAdicional(dados);

  return criarComCodigoUnico(async (tx) => {
    const adicional = await tx.adicional.create({ data: { codigo, ...colunas }, select: SELECT_ADICIONAL });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.CRIAR_ADICIONAL,
      alvoTipo: "Adicional",
      alvoId: adicional.id,
      detalhes: { antes: null, depois: { codigo, ...colunas } },
    });
    return paraAdicional(adicional);
  });
}

/** Clínicas que a edição do plano alcança. O Gratuito é o piso do motor: alcança todas. */
const clinicasDoPlano = (plano: { id: string; codigo: string }): Prisma.ClinicaWhereInput =>
  plano.codigo === CODIGO_PLANO_GRATUITO ? {} : { assinatura: { planoId: plano.id } };

/**
 * Depois do commit: os limites novos valem já na próxima leitura.
 *
 * Não lança: a edição já foi gravada, e um erro aqui faria o operador repeti-la e receber 409. Sem
 * a invalidação, o cache vence sozinho em até 300s.
 */
async function invalidarClinicasDoPlano(plano: { id: string; codigo: string }): Promise<void> {
  try {
    const clinicas = await prisma.clinica.findMany({
      where: clinicasDoPlano(plano),
      select: { id: true },
    });
    await invalidarEntitlementsDeVarias(clinicas.map((clinica) => clinica.id));
  } catch (erro) {
    console.error(
      `[Catálogo] Plano ${plano.codigo} gravado, mas o cache das clínicas não foi descartado:`,
      erro instanceof Error ? erro.name : "erro desconhecido",
    );
  }
}

/** Se o limite de assentos mudou no plano. O efeito em cada clínica é conferido com ela travada. */
function mudouAssentos(antes: Prisma.JsonValue, depois: Prisma.JsonValue): boolean {
  const cotas = (json: Prisma.JsonValue) => (json ?? {}) as Prisma.JsonObject;
  return CHAVES_ASSENTO.some((chave) => cotas(antes)[chave] !== cotas(depois)[chave]);
}

/**
 * Depois do commit: onde o limite efetivo de assentos subiu, quem saiu por downgrade volta na hora
 * (decisão do Jeffson, 2026-12-29). Passa só pelas clínicas com alguém a reativar ou com período
 * aberto, uma trava por vez, e audita cada reativação com o operador que editou o plano.
 *
 * Não lança, pelo mesmo motivo de `invalidarClinicasDoPlano`. A clínica que falhar vai para o log e
 * não é retomada: o proprietário pode recadastrar quem ficou de fora.
 */
async function reativarEquipesDoPlano(anterior: PlanoLido, plano: PlanoLido, autor: AutorDaAcao): Promise<void> {
  if (!mudouAssentos(anterior.cotasJson, plano.cotasJson)) return;
  const logar = (onde: string, erro: unknown) =>
    console.error(
      `[Catálogo] Plano ${plano.codigo} gravado, mas a equipe não foi reativada ${onde}:`,
      erro instanceof Error ? erro.name : "erro desconhecido",
    );

  let clinicas: { id: string }[];
  try {
    clinicas = await prisma.clinica.findMany({
      where: {
        ...clinicasDoPlano(plano),
        OR: [
          { vinculosUsuarios: { some: { status: "INATIVO", motivoInativacao: "DOWNGRADE_PLANO" } } },
          { periodosAdaptacao: { some: { encerradoEm: null } } },
        ],
      },
      select: { id: true },
    });
  } catch (erro) {
    logar("em nenhuma clínica", erro);
    return;
  }

  for (const { id: clinicaId } of clinicas) {
    try {
      await comTravaDaClinica(clinicaId, async (tx) => {
        const { cotas: cotasAntes } = await lerEntitlementsNaTransacao(tx, clinicaId, anterior);
        const reativados = await ajustarAoAumentoDeLimite(tx, clinicaId, cotasAntes, new Date());
        if (reativados.length === 0) return;
        await registrarAuditoria(tx, {
          ...autor,
          acao: ACOES_BACKOFFICE.REATIVAR_EQUIPE_POR_PLANO,
          alvoTipo: "Clinica",
          alvoId: clinicaId,
          detalhes: { planoId: plano.id, codigo: plano.codigo, vinculosReativados: reativados.map((v) => v.id) },
        });
      });
    } catch (erro) {
      logar(`na clínica ${clinicaId}`, erro);
    }
  }
}

export async function editarPlano(id: string, dados: EditarPlanoInput, autor: AutorDaAcao): Promise<PlanoBackoffice> {
  const colunas = colunasDoPlano(dados);

  const { anterior, plano } = await prisma.$transaction(async (tx) => {
    // Trava a linha: a versão conferida é a que será gravada. `NO KEY` não segura quem contrata o plano.
    await tx.$queryRaw`SELECT "id" FROM "planos" WHERE "id" = ${id} FOR NO KEY UPDATE`;
    const atual = await tx.plano.findUnique({ where: { id }, select: SELECT_PLANO });
    if (!atual) throw new AppError("Plano não encontrado", 404);
    conferirVersao(dados.atualizadoEm, atual.atualizadoEm);
    conferirVenda(atual.codigo, dados);

    const gravado = await tx.plano.update({ where: { id }, data: colunas, select: SELECT_PLANO });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.EDITAR_PLANO,
      alvoTipo: "Plano",
      alvoId: id,
      detalhes: { codigo: atual.codigo, antes: valoresAtuais(colunas, atual), depois: colunas },
    });
    return { anterior: atual, plano: gravado };
  });

  await invalidarClinicasDoPlano(plano);
  await reativarEquipesDoPlano(anterior, plano, autor);
  return paraPlano(plano);
}

/**
 * Não invalida cache: o que muda limite (`efeito` e `multiplicavel`) só pode mudar no adicional
 * que ninguém contratou.
 */
export async function editarAdicional(
  id: string,
  dados: EditarAdicionalInput,
  autor: AutorDaAcao,
): Promise<AdicionalBackoffice> {
  const colunas = colunasDoAdicional(dados);

  return prisma.$transaction(async (tx) => {
    // `FOR UPDATE`, e não `NO KEY`: conflita com a checagem de FK de quem está contratando este
    // adicional. A contagem abaixo não perde uma contratação simultânea.
    await tx.$queryRaw`SELECT "id" FROM "adicionais" WHERE "id" = ${id} FOR UPDATE`;
    const atual = await tx.adicional.findUnique({ where: { id }, select: SELECT_ADICIONAL });
    if (!atual) throw new AppError("Adicional não encontrado", 404);
    conferirVersao(dados.atualizadoEm, atual.atualizadoEm);

    const mudaOEfeito =
      atual.multiplicavel !== dados.multiplicavel || !isDeepStrictEqual(atual.efeitoJson, dados.efeito);
    if (mudaOEfeito && atual._count.contratacoes > 0) {
      throw new AppError("Este adicional já foi contratado: para mudar o efeito, crie outro adicional", 409);
    }

    const gravado = await tx.adicional.update({ where: { id }, data: colunas, select: SELECT_ADICIONAL });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.EDITAR_ADICIONAL,
      alvoTipo: "Adicional",
      alvoId: id,
      detalhes: { codigo: atual.codigo, antes: valoresAtuais(colunas, atual), depois: colunas },
    });
    return paraAdicional(gravado);
  });
}
