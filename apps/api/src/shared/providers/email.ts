import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import sgMail from '@sendgrid/mail';
import type { TipoEmail } from '@nutricao/shared';
import { env } from '@/config/env';
import { registrarUsoEmail } from '@/shared/providers/uso-email';

export interface MensagemEmail {
  para: string;
  assunto: string;
  texto: string;
  html: string;
  /**
   * Chave de idempotência. Enviada ao SendGrid como `custom_args.idempotency_key`
   * para rastrear retentativas; o SendGrid em si não deduplica por essa chave, então
   * quem chama é responsável por não disparar o mesmo envio duas vezes em janelas
   * curtas (os módulos atuais garantem isso guardando `enviadoEm` no banco).
   */
  chaveIdempotencia?: string;
}

/**
 * Envio de e-mails transacionais. Ponto único da aplicação: os módulos chamam
 * `enviarEmail` e não conhecem o provedor (SendGrid).
 *
 * - Com `SENDGRID_API_KEY` e `EMAIL_REMETENTE`: envia pelo SendGrid.
 * - Sem `SENDGRID_API_KEY` em desenvolvimento: grava a mensagem em `apps/api/.emails/`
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
let clienteConfigurado = false;

function configurarClienteSendGrid() {
  if (clienteConfigurado) return;
  sgMail.setApiKey(env.SENDGRID_API_KEY);
  clienteConfigurado = true;
}

async function gravarEmailDesenvolvimento(mensagem: MensagemEmail): Promise<void> {
  const pasta = path.resolve(process.cwd(), '.emails');
  await mkdir(pasta, { recursive: true });
  const arquivo = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.txt`;
  const conteudo = `Para: ${mensagem.para}\nAssunto: ${mensagem.assunto}\n\n${mensagem.texto}\n`;
  await writeFile(path.join(pasta, arquivo), conteudo, { encoding: 'utf8', mode: 0o600 });
  console.info(`[Email] SendGrid não configurado: mensagem gravada em .emails/${arquivo}`);
}

async function enviarPeloSendGrid(mensagem: MensagemEmail): Promise<boolean> {
  if (!env.EMAIL_REMETENTE) {
    console.warn('[Email] EMAIL_REMETENTE não configurado: e-mail não enviado');
    return false;
  }

  configurarClienteSendGrid();

  try {
    await sgMail.send({
      from: env.EMAIL_REMETENTE,
      to: mensagem.para,
      subject: mensagem.assunto,
      html: mensagem.html,
      text: mensagem.texto,
      ...(mensagem.chaveIdempotencia
        ? { customArgs: { idempotency_key: mensagem.chaveIdempotencia } }
        : {}),
    });
    return true;
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'code' in err ? `, HTTP ${(err as { code: number }).code}` : '';
    const nome = err instanceof Error ? err.name : 'erro desconhecido';
    console.error(`[Email] SendGrid recusou o envio (${nome}${status})`);
    return false;
  }
}

export async function enviarEmail(mensagem: MensagemEmail, tipo: TipoEmail): Promise<boolean> {
  const enviado = await tentarEnviar(mensagem);
  await registrarUsoEmail(tipo, enviado);
  return enviado;
}

async function tentarEnviar(mensagem: MensagemEmail): Promise<boolean> {
  try {
    if (env.SENDGRID_API_KEY) return await enviarPeloSendGrid(mensagem);

    if (env.NODE_ENV === 'development') {
      await gravarEmailDesenvolvimento(mensagem);
      return true;
    }

    console.warn('[Email] SENDGRID_API_KEY não configurada: e-mail não enviado');
    return false;
  } catch (err) {
    const motivo = err instanceof Error ? err.name : 'erro desconhecido';
    console.error(`[Email] Falha ao enviar e-mail (${motivo})`);
    return false;
  }
}
