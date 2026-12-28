import bcrypt from "bcryptjs";
import { prisma, type Prisma } from "@/shared/providers/prisma";
import { AppError } from "@/shared/middlewares/errorHandler";
import { isViolacaoUnicidade } from "@/shared/utils/prisma-errors";
import {
  criarOperadorSchema,
  emailOperadorSchema,
  senhaOperadorSchema,
  type CriarOperadorInput,
} from "@/modules/backoffice/domain/operador.schema";

/** Acima do custo 10 de `Usuario`: é conta de alto privilégio e o login é raro. */
export const CUSTO_BCRYPT = 12;

/** Derruba os tokens já emitidos: o login grava a versão no token, e a sessão exige a atual. */
const INVALIDAR_SESSOES = { versaoSessao: { increment: 1 } } as const;

/** O hash da senha nunca sai deste service. */
const SELECT_OPERADOR = {
  id: true,
  nome: true,
  email: true,
  ativo: true,
  criadoEm: true,
} as const satisfies Prisma.OperadorPlataformaSelect;

export type OperadorResumo = Prisma.OperadorPlataformaGetPayload<{ select: typeof SELECT_OPERADOR }>;

async function idPeloEmail(email: string): Promise<string> {
  const operador = await prisma.operadorPlataforma.findUnique({
    where: { email: emailOperadorSchema.parse(email) },
    select: { id: true },
  });
  if (!operador) throw new AppError("Operador não encontrado", 404);
  return operador.id;
}

/**
 * Operadores do painel `/backoffice` (regra 05 §5). Só o CLI (`scripts/operadores.ts`) chama
 * estas funções: não há rota que crie ou altere operador.
 */
export async function criarOperador(dados: CriarOperadorInput): Promise<OperadorResumo> {
  const { nome, email, senha } = criarOperadorSchema.parse(dados);

  const existente = await prisma.operadorPlataforma.findUnique({ where: { email }, select: { id: true } });
  if (existente) throw new AppError("Já existe um operador com este e-mail", 409);

  try {
    return await prisma.operadorPlataforma.create({
      data: { nome, email, senha: await bcrypt.hash(senha, CUSTO_BCRYPT) },
      select: SELECT_OPERADOR,
    });
  } catch (err) {
    if (isViolacaoUnicidade(err)) throw new AppError("Já existe um operador com este e-mail", 409);
    throw err;
  }
}

/** Troca a senha e derruba as sessões abertas. Um operador desativado continua desativado. */
export async function redefinirSenhaOperador(email: string, senha: string): Promise<OperadorResumo> {
  const senhaValida = senhaOperadorSchema.parse(senha);
  const id = await idPeloEmail(email);
  return prisma.operadorPlataforma.update({
    where: { id },
    data: { senha: await bcrypt.hash(senhaValida, CUSTO_BCRYPT), ...INVALIDAR_SESSOES },
    select: SELECT_OPERADOR,
  });
}

/**
 * Nunca apaga: `BackofficeAuditLog` e `CortesiaClinica` apontam para o operador (FK RESTRICT).
 * Derruba as sessões para que reativar depois não devolva o acesso a um token antigo.
 */
export async function desativarOperador(email: string): Promise<OperadorResumo> {
  const id = await idPeloEmail(email);
  return prisma.operadorPlataforma.update({ where: { id }, data: { ativo: false, ...INVALIDAR_SESSOES }, select: SELECT_OPERADOR });
}

/**
 * Desfaz a desativação. A senha continua a mesma, e os tokens emitidos antes voltam a valer até
 * expirar. Num vazamento, redefina a senha e só reative depois de `JWT_BACKOFFICE_EXPIRES_IN`.
 */
export async function reativarOperador(email: string): Promise<OperadorResumo> {
  const id = await idPeloEmail(email);
  return prisma.operadorPlataforma.update({ where: { id }, data: { ativo: true }, select: SELECT_OPERADOR });
}
