import {
  CHAVES_COTA,
  MotivoInativacao,
  StatusAssinatura,
  type AlterarSituacaoClinicaInput,
  type AlterarSituacaoVinculoInput,
  type ClinicaBackoffice,
  type ClinicaDetalheBackoffice,
  type ListarClinicasBackofficeQuery,
  type MembroEquipeBackoffice,
  type PaginatedResponse,
  type SituacaoClinicaBackoffice,
  type SituacaoVinculoBackoffice,
  type TransferenciaPropriedadeBackoffice,
  type TransferirPropriedadeBackofficeInput,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";
import { obterMeusLimites } from "@/modules/assinaturas/infra/assinaturas.service";
import { assertQuota } from "@/modules/assinaturas/infra/assert-quota";
import { chaveCotaDoPerfil } from "@/modules/assinaturas/infra/contadores-uso";
import { ACOES_BACKOFFICE } from "@/modules/backoffice/domain/acoes";
import { transferirPropriedadeNaTransacao } from "@/modules/clinica/infra/clinica.service";
import { comTravaDaClinica } from "@/modules/vinculos/infra/vinculos.service";
import { registrarAuditoria } from "./auditoria";

/**
 * Clínicas no painel do operador: leitura (SAASN-245, F3.3a) e ações de suporte (SAASN-251,
 * F3.3b). Cada ação roda com a clínica travada e grava a auditoria na mesma transação.
 *
 * LGPD (regra 05 §5): todo `select` daqui é fechado. Sai o cadastro da clínica, a assinatura,
 * a equipe e contadores agregados; nunca paciente, registro clínico, aceite de termo, CPF nem
 * as outras clínicas de alguém.
 */

/** Pessoa da equipe: nada além disto sai de `Usuario`. */
const SELECT_PESSOA = { id: true, nome: true, email: true } as const satisfies Prisma.UsuarioSelect;

const SELECT_CLINICA = {
  id: true,
  nome: true,
  cnpj: true,
  tipo: true,
  ativa: true,
  criadoEm: true,
  assinatura: { select: { status: true, plano: { select: { codigo: true, nome: true } } } },
  // No máximo um por clínica (índice `clinica_usuario_um_proprietario`).
  vinculosUsuarios: { where: { perfil: "PROPRIETARIO" }, select: { usuario: { select: SELECT_PESSOA } }, take: 1 },
} as const satisfies Prisma.ClinicaSelect;

type ClinicaLida = Prisma.ClinicaGetPayload<{ select: typeof SELECT_CLINICA }>;
type PlanoResumo = ClinicaBackoffice["plano"];

const GRATUITO_SEM_CATALOGO: PlanoResumo = { codigo: CODIGO_PLANO_GRATUITO, nome: CODIGO_PLANO_GRATUITO };

/**
 * Plano de quem não tem assinatura: o Gratuito do catálogo, mesmo fallback do motor de
 * limites. Só vai ao banco se alguma das clínicas lidas precisar.
 */
async function lerPlanoGratuito(clinicas: ClinicaLida[]): Promise<PlanoResumo> {
  if (clinicas.every((clinica) => clinica.assinatura)) return GRATUITO_SEM_CATALOGO;
  const plano = await prisma.plano.findUnique({
    where: { codigo: CODIGO_PLANO_GRATUITO },
    select: { codigo: true, nome: true },
  });
  return plano ?? GRATUITO_SEM_CATALOGO;
}

function paraItem(clinica: ClinicaLida, planoGratuito: PlanoResumo): ClinicaBackoffice {
  const proprietario = clinica.vinculosUsuarios[0]?.usuario;
  return {
    id: clinica.id,
    nome: clinica.nome,
    cnpj: clinica.cnpj,
    tipo: clinica.tipo,
    ativa: clinica.ativa,
    criadoEm: clinica.criadoEm.toISOString(),
    plano: clinica.assinatura?.plano ?? planoGratuito,
    status: clinica.assinatura?.status ?? StatusAssinatura.GRATUITO,
    proprietario: proprietario
      ? { usuarioId: proprietario.id, nome: proprietario.nome, email: proprietario.email }
      : null,
  };
}

/**
 * Lê a busca como CNPJ, sem pontuação: os primeiros dígitos (ao menos 3) ou o número inteiro,
 * que pode ter letras no formato novo da Receita. `null` quando não é CNPJ: o "24" de
 * "Clínica 24 Horas" não conta.
 */
function lerCnpj(busca: string): string | null {
  const cnpj = busca.replace(/[./\s-]/g, "").toUpperCase();
  return /^(\d{3,14}|[0-9A-Z]{12}\d{2})$/.test(cnpj) ? cnpj : null;
}

/**
 * Clínicas cujo CNPJ começa com o número buscado. O cadastro grava o CNPJ como foi digitado
 * (com, sem ou com parte da máscara), então o banco compara sem a pontuação. É pelo começo,
 * e não por qualquer trecho, para a lista de ids ficar curta ("0001" está em quase todo CNPJ).
 */
async function idsPeloCnpj(busca: string): Promise<string[]> {
  const cnpj = lerCnpj(busca);
  if (!cnpj) return [];
  // Só letras e dígitos chegam ao LIKE: não há curinga digitado pelo operador.
  const clinicas = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "clinicas"
    WHERE regexp_replace(upper("cnpj"), '[^0-9A-Z]', '', 'g') LIKE ${`${cnpj}%`}`;
  return clinicas.map((clinica) => clinica.id);
}

async function filtroDaBusca(busca: string): Promise<Prisma.ClinicaWhereInput> {
  const contem = { contains: busca, mode: "insensitive" } as const;
  const idsCnpj = await idsPeloCnpj(busca);
  return {
    OR: [
      { nome: contem },
      { vinculosUsuarios: { some: { perfil: "PROPRIETARIO", usuario: { email: contem } } } },
      ...(idsCnpj.length > 0 ? [{ id: { in: idsCnpj } }] : []),
    ],
  };
}

/** Filtro pela assinatura. A clínica sem assinatura vale como Gratuito (regra 05). */
function filtroDaAssinatura(where: Prisma.AssinaturaClinicaWhereInput, incluiSemAssinatura: boolean): Prisma.ClinicaWhereInput {
  return incluiSemAssinatura ? { OR: [{ assinatura: where }, { assinatura: null }] } : { assinatura: where };
}

async function montarFiltro(query: ListarClinicasBackofficeQuery): Promise<Prisma.ClinicaWhereInput> {
  const { busca, planoCodigo, status, ativa } = query;
  const filtros: Prisma.ClinicaWhereInput[] = [];
  if (ativa !== undefined) filtros.push({ ativa });
  if (planoCodigo) filtros.push(filtroDaAssinatura({ plano: { codigo: planoCodigo } }, planoCodigo === CODIGO_PLANO_GRATUITO));
  if (status) filtros.push(filtroDaAssinatura({ status }, status === StatusAssinatura.GRATUITO));
  if (busca) filtros.push(await filtroDaBusca(busca));
  return { AND: filtros };
}

/** Clínicas da plataforma, da mais nova para a mais antiga, com paginação no banco. */
export async function listarClinicas(query: ListarClinicasBackofficeQuery): Promise<PaginatedResponse<ClinicaBackoffice>> {
  const { page, limit } = query;
  const where = await montarFiltro(query);

  const [clinicas, total] = await Promise.all([
    prisma.clinica.findMany({
      where,
      select: SELECT_CLINICA,
      orderBy: [{ criadoEm: "desc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.clinica.count({ where }),
  ]);
  const planoGratuito = await lerPlanoGratuito(clinicas);

  return {
    data: clinicas.map((clinica) => paraItem(clinica, planoGratuito)),
    total,
    page,
    limit,
    totalPages: Math.ceil(total / limit),
  };
}

async function lerEquipe(clinicaId: string): Promise<MembroEquipeBackoffice[]> {
  const vinculos = await prisma.clinicaUsuario.findMany({
    where: { clinicaId },
    select: {
      perfil: true,
      status: true,
      motivoInativacao: true,
      inativadoEm: true,
      usuario: { select: SELECT_PESSOA },
    },
    orderBy: [{ status: "asc" }, { usuario: { nome: "asc" } }, { id: "asc" }],
  });
  return vinculos.map((vinculo) => ({
    usuarioId: vinculo.usuario.id,
    nome: vinculo.usuario.nome,
    email: vinculo.usuario.email,
    perfil: vinculo.perfil,
    status: vinculo.status,
    motivoInativacao: vinculo.motivoInativacao,
    inativadoEm: vinculo.inativadoEm?.toISOString() ?? null,
  }));
}

/**
 * Cadastro, equipe e uso de uma clínica. `clinicaId` vem da URL: o operador não tem clínica
 * na sessão, e toda leitura abaixo filtra por ele.
 */
export async function detalharClinica(clinicaId: string): Promise<ClinicaDetalheBackoffice> {
  const clinica = await prisma.clinica.findUnique({
    where: { id: clinicaId },
    select: { ...SELECT_CLINICA, telefone: true, email: true, endereco: true },
  });
  // Antes dos limites: eles seriam calculados e guardados em cache até para um id inexistente.
  if (!clinica) throw new AppError("Clínica não encontrada", 404);

  const [planoGratuito, equipe, pacientesAtivos, pacientesInativos, agendamentos, planosAlimentares, limites] =
    await Promise.all([
      lerPlanoGratuito([clinica]),
      lerEquipe(clinicaId),
      prisma.clinicaPaciente.count({ where: { clinicaId, status: "ATIVO" } }),
      prisma.clinicaPaciente.count({ where: { clinicaId, status: "INATIVO" } }),
      prisma.agendamento.count({ where: { clinicaId } }),
      prisma.planoAlimentar.count({ where: { clinicaId, isTemplate: false } }),
      obterMeusLimites(clinicaId, { perfil: "PROPRIETARIO" }),
    ]);

  return {
    ...paraItem(clinica, planoGratuito),
    telefone: clinica.telefone,
    email: clinica.email,
    endereco: clinica.endereco,
    equipe,
    contadores: {
      pacientesAtivos,
      pacientesInativos,
      agendamentos,
      planosAlimentares,
      // Já contados pelo `contarUso` das cotas: a regra dessas duas contagens existe só lá.
      modelosPlanoAlimentar: limites.quotas[CHAVES_COTA.MAX_TEMPLATES_PLANO].uso,
      questionariosAtivos: limites.quotas[CHAVES_COTA.MAX_QUESTIONARIOS].uso,
    },
    limites,
  };
}

/** Quem fez a ação, para a auditoria. */
interface AutorDaAcao {
  operadorId: string;
  ip?: string;
}

/**
 * Suspende ou reativa a clínica inteira. A suspensão vale na requisição seguinte de qualquer
 * usuário dela (`buscarVinculoUsuarioAtivo` confere `Clinica.ativa`).
 */
export async function alterarSituacaoClinica(
  clinicaId: string,
  { ativa, motivo }: AlterarSituacaoClinicaInput,
  autor: AutorDaAcao,
): Promise<SituacaoClinicaBackoffice> {
  return comTravaDaClinica(clinicaId, async (tx) => {
    // A trava já respondeu 404 se a clínica não existe.
    const atual = await tx.clinica.findUniqueOrThrow({ where: { id: clinicaId }, select: { ativa: true } });
    if (atual.ativa === ativa) {
      throw new AppError(ativa ? "A clínica já está ativa" : "A clínica já está suspensa", 409);
    }

    await tx.clinica.update({ where: { id: clinicaId }, data: { ativa }, select: { id: true } });
    await registrarAuditoria(tx, {
      ...autor,
      acao: ativa ? ACOES_BACKOFFICE.REATIVAR_CLINICA : ACOES_BACKOFFICE.SUSPENDER_CLINICA,
      alvoTipo: "Clinica",
      alvoId: clinicaId,
      detalhes: { motivo, antes: { ativa: atual.ativa }, depois: { ativa } },
    });
    return { clinicaId, ativa };
  });
}

/**
 * Inativa ou reativa a pessoa nesta clínica; os vínculos dela com outras não mudam. Reativar
 * ocupa assento e passa pela cota, sem atalho para o operador: sem vaga, responde 402.
 */
export async function alterarSituacaoVinculo(
  clinicaId: string,
  usuarioId: string,
  { status, motivo }: AlterarSituacaoVinculoInput,
  autor: AutorDaAcao,
): Promise<SituacaoVinculoBackoffice> {
  const chave = { clinicaId_usuarioId: { clinicaId, usuarioId } };

  return comTravaDaClinica(clinicaId, async (tx) => {
    const atual = await tx.clinicaUsuario.findUnique({
      where: chave,
      select: {
        id: true,
        perfil: true,
        status: true,
        motivoInativacao: true,
        inativadoEm: true,
        clinica: { select: { tipo: true } },
      },
    });
    // 404 sem distinguir "não existe" de "é de outra clínica".
    if (!atual) throw new AppError("Usuário não encontrado", 404);
    if (atual.status === status) {
      throw new AppError(status === "ATIVO" ? "O usuário já está ativo na clínica" : "O usuário já está inativo na clínica", 409);
    }

    const inativar = status === "INATIVO";
    if (inativar && atual.perfil === "PROPRIETARIO") {
      throw new AppError("O proprietário não pode ser inativado: transfira a propriedade antes", 403);
    }
    if (!inativar) {
      if (atual.clinica.tipo === "AUTONOMO") {
        throw new AppError("Não é possível reativar usuários no modo Autônomo. Migre para o modo Clínica primeiro.", 400);
      }
      await assertQuota(tx, clinicaId, chaveCotaDoPerfil(atual.perfil));
    }

    // Motivo e data andam com o status: o banco recusa INATIVO sem eles e ATIVO com eles.
    const motivoInativacao = inativar ? MotivoInativacao.MANUAL : null;
    const inativadoEm = inativar ? new Date() : null;
    await tx.clinicaUsuario.update({
      where: chave,
      data: { status, motivoInativacao, inativadoEm },
      select: { id: true },
    });

    const depois = { status, motivoInativacao, inativadoEm: inativadoEm?.toISOString() ?? null };
    await registrarAuditoria(tx, {
      ...autor,
      acao: inativar ? ACOES_BACKOFFICE.INATIVAR_VINCULO : ACOES_BACKOFFICE.REATIVAR_VINCULO,
      alvoTipo: "ClinicaUsuario",
      alvoId: atual.id,
      detalhes: {
        motivo,
        clinicaId,
        usuarioId,
        perfil: atual.perfil,
        antes: {
          status: atual.status,
          motivoInativacao: atual.motivoInativacao,
          inativadoEm: atual.inativadoEm?.toISOString() ?? null,
        },
        depois,
      },
    });
    return { usuarioId, perfil: atual.perfil, ...depois };
  });
}

/** Transferência pelo operador: não depende de o dono ter acesso, nem de a clínica estar ativa. */
export async function transferirPropriedade(
  clinicaId: string,
  { destinoUsuarioId, motivo }: TransferirPropriedadeBackofficeInput,
  autor: AutorDaAcao,
): Promise<TransferenciaPropriedadeBackoffice> {
  return comTravaDaClinica(clinicaId, async (tx) => {
    const { proprietarioAnteriorId, perfilAnteriorDoDestino } = await transferirPropriedadeNaTransacao(
      tx,
      clinicaId,
      destinoUsuarioId,
    );
    await registrarAuditoria(tx, {
      ...autor,
      acao: ACOES_BACKOFFICE.TRANSFERIR_PROPRIEDADE,
      alvoTipo: "Clinica",
      alvoId: clinicaId,
      detalhes: {
        motivo,
        antes: { proprietarioId: proprietarioAnteriorId, perfilDoDestino: perfilAnteriorDoDestino },
        depois: { proprietarioId: destinoUsuarioId, perfilDoAntigoProprietario: "ADMIN" },
      },
    });
    return { proprietarioId: destinoUsuarioId, proprietarioAnteriorId };
  });
}
