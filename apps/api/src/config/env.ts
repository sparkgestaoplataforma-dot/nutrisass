import 'dotenv/config';
import type { StringValue } from 'ms';
import { lerTrustProxyHops } from './trust-proxy.js';
import { SEGREDO_BACKOFFICE_PADRAO } from './validar-env-backoffice.js';

export const env = {
  PORT: Number(process.env.API_PORT) || 3333,
  NODE_ENV: process.env.NODE_ENV || 'development',
  DATABASE_URL: process.env.DATABASE_URL!,
  REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379',
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://localhost:5173',
  /** Proxies na frente da API (Railway: 1). Define o IP real usado no rate limit. */
  TRUST_PROXY_HOPS: lerTrustProxyHops(process.env.TRUST_PROXY_HOPS),
  JWT_SECRET: process.env.JWT_SECRET || 'dev-secret',
  JWT_EXPIRES_IN: (process.env.JWT_EXPIRES_IN || '15m') as StringValue,
  JWT_REFRESH_EXPIRES_IN: (process.env.JWT_REFRESH_EXPIRES_IN || '7d') as StringValue,
  /**
   * Token do operador da plataforma (`/api/backoffice/*`): segredo separado do das clínicas.
   * Em produção, o `server.ts` recusa o padrão e o valor igual ao `JWT_SECRET`.
   */
  JWT_BACKOFFICE_SECRET: process.env.JWT_BACKOFFICE_SECRET || SEGREDO_BACKOFFICE_PADRAO,
  JWT_BACKOFFICE_EXPIRES_IN: (process.env.JWT_BACKOFFICE_EXPIRES_IN || '8h') as StringValue,
  /** URL pública do frontend, base dos links enviados por e-mail (consentimento, senha). */
  APP_WEB_URL: (process.env.APP_WEB_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  /** Validade do link de consentimento, em horas (padrão: 7 dias). */
  CONSENTIMENTO_VALIDADE_HORAS: Number(process.env.CONSENTIMENTO_VALIDADE_HORAS) || 168,
  /**
   * E-mail transacional (SendGrid). Sem `SENDGRID_API_KEY`, em desenvolvimento os e-mails
   * são gravados em `apps/api/.emails/`; nos demais ambientes nada é enviado.
   */
  SENDGRID_API_KEY: process.env.SENDGRID_API_KEY || '',
  /** Remetente verificado no SendGrid, ex.: `NutriSaaS <nao-responda@seudominio.com.br>`. */
  EMAIL_REMETENTE: process.env.EMAIL_REMETENTE || '',
};
