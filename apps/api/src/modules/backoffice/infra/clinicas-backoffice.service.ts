import {
  CHAVES_COTA,
  StatusAssinatura,
  type ClinicaBackoffice,
  type ClinicaDetalheBackoffice,
  type ListarClinicasBackofficeQuery,
  type MembroEquipeBackoffice,
  type PaginatedResponse,
} from "@nutricao/shared";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { CODIGO_PLANO_GRATUITO } from "@/modules/assinaturas/domain/calcular-entitlements";
import { obterMeusLimites } from "@/modules/assinaturas/infra/assinaturas.service";

/**
 * Clínicas no painel do operador (SAASN-245, F3.3a). Só leitura.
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
