import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Resend } from 'resend';
import type { TipoEmail } from '@nutricao/shared';
import { env } from '@/config/env';
import { registrarUsoEmail } from '@/shared/providers/uso-email';

export interface MensagemEmail {
  para: string;
  assunto: string;
  texto: string;
  html: string;
  /**
   * Chave de idempotência (`Idempotency-Key` do Resend): repetir o envio com a mesma
   * chave — retentativa, requisição duplicada — não gera um segundo e-mail.
   */
  chaveIdempotencia?: string;
}

/**
 * Envio de e-mails transacionais. Ponto único da aplicação: os módulos chamam
 * `enviarEmail` e não conhecem o provedor (Resend).
 *
 * - Com `RESEND_API_KEY` e `EMAIL_REMETENTE`: envia pelo Resend.
 * - Sem `RESEND_API_KEY` em desenvolvimento: grava a mensagem em `apps/api/.emails/`
 *   (fora do versionamento) para testes manuais e E2E. Nada é impresso no console,
 *   porque as mensagens contêm links com tokens de uso único.
 * - Sem configuração fora de desenvolvimento (inclusive testes): não envia.
 *
 * Nunca lança: devolve `false` quando o e-mail não foi enviado, para que o fluxo que já
 * gravou dados (ex.: solicitação de consentimento) responda de forma consistente. Os
 * logs registram apenas o tipo da falha — nunca destinatário, conteúdo, links ou a chave.
 *
 * Cada chamada soma um envio ou uma falha no contador mensal do `tipo` (SAASN-249).
 */
let cliente: Resend | null = null;

function clienteResend(): Resend {
  cliente ??= new Resend(env.RESEND_API_KEY);
  return cliente;
}

async function gravarEmailDesenvolvimento(mensagem: MensagemEmail): Promise<void> {
  const pasta = path.resolve(process.cwd(), '.emails');
  await mkdir(pasta, { recursive: true });
  const arquivo = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.txt`;
  const conteudo = `Para: ${mensagem.para}\nAssunto: ${mensagem.assunto}\n\n${mensagem.texto}\n`;
  await writeFile(path.join(pasta, arquivo), conteudo, { encoding: 'utf8', mode: 0o600 });
  console.info(`[Email] Resend não configurado: mensagem gravada em .emails/${arquivo}`);
}

async function enviarPeloResend(mensagem: MensagemEmail): Promise<boolean> {
  if (!env.EMAIL_REMETENTE) {
    console.warn('[Email] EMAIL_REMETENTE não configurado: e-mail não enviado');
    return false;
  }

  const { error } = await clienteResend().emails.send(
    {
      from: env.EMAIL_REMETENTE,
      to: [mensagem.para],
      subject: mensagem.assunto,
      html: mensagem.html,
      text: mensagem.texto,
    },
    mensagem.chaveIdempotencia ? { idempotencyKey: mensagem.chaveIdempotencia } : undefined,
  );

  if (error) {
    const status = error.statusCode ? `, HTTP ${error.statusCode}` : '';
    console.error(`[Email] Resend recusou o envio (${error.name}${status})`);
    return false;
  }
  return true;
}

export async function enviarEmail(mensagem: MensagemEmail, tipo: TipoEmail): Promise<boolean> {
  const enviado = await tentarEnviar(mensagem);
  await registrarUsoEmail(tipo, enviado);
  return enviado;
}

async function tentarEnviar(mensagem: MensagemEmail): Promise<boolean> {
  try {
    if (env.RESEND_API_KEY) return await enviarPeloResend(mensagem);

    if (env.NODE_ENV === 'development') {
      await gravarEmailDesenvolvimento(mensagem);
      return true;
    }

    console.warn('[Email] RESEND_API_KEY não configurada: e-mail não enviado');
    return false;
  } catch (err) {
    const motivo = err instanceof Error ? err.name : 'erro desconhecido';
    console.error(`[Email] Falha ao enviar e-mail (${motivo})`);
    return false;
  }
}
