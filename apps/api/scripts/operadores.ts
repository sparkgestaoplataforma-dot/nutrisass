import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { ZodError } from "zod";
import { prisma } from "../src/shared/providers/prisma";
import { AppError } from "../src/shared/middlewares/errorHandler";
import {
  criarOperador,
  desativarOperador,
  reativarOperador,
  redefinirSenhaOperador,
  type OperadorResumo,
} from "../src/modules/backoffice/infra/operadores.service";

/**
 * CLI dos operadores do painel `/backoffice` (SAASN-238). Só entrada e saída: as regras estão
 * no `operadores.service`. A senha é sempre digitada no terminal, sem eco, e nunca chega por
 * argumento, variável de ambiente ou arquivo, para não ficar no histórico do shell nem em log.
 */

const USO = `Uso:
  npm run backoffice:operador --workspace=@nutricao/api -- criar
  npm run backoffice:operador --workspace=@nutricao/api -- redefinir-senha <email>
  npm run backoffice:operador --workspace=@nutricao/api -- desativar <email>
  npm run backoffice:operador --workspace=@nutricao/api -- reativar <email>

A senha é pedida no terminal. Nunca passe a senha na linha de comando.`;

class ErroDeUso extends Error {}

function cancelar(codigo: number): never {
  process.stdout.write("\nCancelado. Nada foi gravado.\n");
  process.exit(codigo);
}

let ocultar = false;
/** Todas as perguntas foram respondidas: fechar o terminal deixa de ser cancelamento. */
let respondido = false;
const saida = new Writable({
  write(pedaco, codificacao, pronto) {
    if (!ocultar) process.stdout.write(pedaco, codificacao as BufferEncoding);
    pronto();
  },
});

function abrirTerminal() {
  if (!process.stdin.isTTY) {
    throw new ErroDeUso("Rode este comando num terminal interativo: a senha não é lida de arquivo nem de pipe.");
  }
  // Sem histórico: a seta para cima não pode trazer a senha de volta na próxima pergunta.
  const terminal = createInterface({ input: process.stdin, output: saida, terminal: true, historySize: 0 });
  terminal.on("SIGINT", () => cancelar(130));
  // Ctrl+D fecha a entrada e a pergunta em aberto nunca responderia: sairia com código 0.
  terminal.on("close", () => {
    if (!respondido) cancelar(1);
  });
  return terminal;
}

type Terminal = ReturnType<typeof abrirTerminal>;

async function perguntarSenha(terminal: Terminal, rotulo: string): Promise<string> {
  process.stdout.write(rotulo);
  ocultar = true;
  try {
    return await terminal.question("");
  } finally {
    ocultar = false;
    process.stdout.write("\n");
  }
}

async function perguntarSenhaComConfirmacao(terminal: Terminal): Promise<string> {
  const senha = await perguntarSenha(terminal, "Senha (mínimo de 12 caracteres, não aparece na tela): ");
  const confirmacao = await perguntarSenha(terminal, "Repita a senha: ");
  respondido = true;
  if (senha !== confirmacao) throw new ErroDeUso("As senhas não conferem. Nada foi gravado.");
  return senha;
}

/** Servidor e banco, sem usuário nem senha, para ninguém criar operador no ambiente errado. */
function bancoDeDestino(): string {
  const url = new URL(process.env.DATABASE_URL ?? "");
  return `${url.host}${url.pathname}`;
}

function mostrar(titulo: string, operador: OperadorResumo) {
  console.log(`${titulo}: ${operador.nome} <${operador.email}> (${operador.ativo ? "ativo" : "desativado"})`);
}

async function executar([comando, ...resto]: string[]) {
  const [email] = resto;
  const argumentosEsperados = comando === "criar" ? 0 : 1;
  if (!["criar", "redefinir-senha", "desativar", "reativar"].includes(comando) || resto.length !== argumentosEsperados) {
    throw new ErroDeUso(USO);
  }

  console.log(`Banco: ${bancoDeDestino()}`);
  if (comando === "desativar") {
    mostrar("Operador desativado", await desativarOperador(email));
    return;
  }
  if (comando === "reativar") {
    mostrar("Operador reativado", await reativarOperador(email));
    return;
  }

  const terminal = abrirTerminal();
  try {
    if (comando === "criar") {
      const nome = await terminal.question("Nome: ");
      const emailDigitado = await terminal.question("E-mail: ");
      const senha = await perguntarSenhaComConfirmacao(terminal);
      mostrar("Operador criado", await criarOperador({ nome, email: emailDigitado, senha }));
    } else {
      const senha = await perguntarSenhaComConfirmacao(terminal);
      mostrar("Senha redefinida", await redefinirSenhaOperador(email, senha));
    }
  } finally {
    terminal.close();
  }
}

executar(process.argv.slice(2))
  .catch((err: unknown) => {
    process.exitCode = 1;
    if (err instanceof ZodError) console.error(err.issues.map((issue) => issue.message).join("\n"));
    else if (err instanceof ErroDeUso || err instanceof AppError) console.error(err.message);
    else console.error(err);
  })
  .finally(() => prisma.$disconnect());
