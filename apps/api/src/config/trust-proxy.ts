import type { Express } from "express";

/**
 * Número de proxies confiáveis na frente da API (SAASN-196).
 *
 * Atrás do proxy do Railway, `req.ip` seria o IP do proxy e todos os clientes
 * dividiriam a mesma cota de rate limit. Com N saltos, o Express lê o IP do cliente
 * no X-Forwarded-For contando N entradas a partir da direita (as que os proxies
 * acrescentam), então valores forjados pelo cliente à esquerda são ignorados.
 *
 * Só aceita inteiro >= 0: `true` (confiar em qualquer cabeçalho) permitiria a
 * qualquer um escolher o próprio IP e escapar do rate limit.
 */
export function lerTrustProxyHops(valor: string | undefined): number {
  const texto = valor?.trim() ?? "";
  if (texto === "") return 0;
  if (!/^\d+$/.test(texto)) {
    throw new Error(
      `TRUST_PROXY_HOPS inválido ("${valor}"): use o número de proxies na frente da API (ex.: 1).`,
    );
  }
  return Number(texto);
}

/** Configura o `trust proxy` do Express com o número exato de saltos (0 = nenhum). */
export function aplicarTrustProxy(app: Express, hops: number): void {
  app.set("trust proxy", hops);
}
