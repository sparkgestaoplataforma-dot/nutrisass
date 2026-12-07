import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import rateLimit from "express-rate-limit";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { aplicarTrustProxy, lerTrustProxyHops } from "@/config/trust-proxy";

/**
 * SAASN-196: atrás do proxy do Railway, o rate limit precisa contar pelo IP real do
 * cliente (lido do X-Forwarded-For, confiando só no número exato de saltos).
 */
describe("lerTrustProxyHops", () => {
  it("sem valor, não confia em proxy (0)", () => {
    expect(lerTrustProxyHops(undefined)).toBe(0);
    expect(lerTrustProxyHops("")).toBe(0);
    expect(lerTrustProxyHops("  ")).toBe(0);
  });

  it("aceita inteiro não negativo", () => {
    expect(lerTrustProxyHops("0")).toBe(0);
    expect(lerTrustProxyHops("1")).toBe(1);
    expect(lerTrustProxyHops(" 2 ")).toBe(2);
  });

  it.each(["true", "false", "-1", "1.5", "abc", "loopback"])(
    "recusa %s (evita confiar em qualquer X-Forwarded-For)",
    (valor) => {
      expect(() => lerTrustProxyHops(valor)).toThrow(/TRUST_PROXY_HOPS/);
    },
  );
});

let server: Server | undefined;

afterEach(async () => {
  if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
  server = undefined;
});

/** App mínimo: limiter de 2 req por IP e uma rota que devolve o `req.ip` visto. */
async function subirApp(hops: number): Promise<string> {
  const app = express();
  aplicarTrustProxy(app, hops);
  app.use(rateLimit({ windowMs: 60_000, max: 2, standardHeaders: true, legacyHeaders: false }));
  app.get("/ip", (req, res) => {
    res.json({ ip: req.ip });
  });
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
}

async function get(baseUrl: string, xff?: string) {
  const res = await fetch(`${baseUrl}/ip`, {
    headers: xff ? { "X-Forwarded-For": xff } : {},
  });
  const body = res.status === 200 ? ((await res.json()) as { ip: string }) : null;
  return { status: res.status, ip: body?.ip };
}

describe("rate limit por IP real atrás de proxy (SAASN-196)", () => {
  it("com 1 salto, req.ip é o IP do cliente informado pelo proxy", async () => {
    const baseUrl = await subirApp(1);
    expect((await get(baseUrl, "203.0.113.10")).ip).toBe("203.0.113.10");
  });

  it("com 1 salto, clientes diferentes não dividem a mesma cota", async () => {
    const baseUrl = await subirApp(1);
    expect((await get(baseUrl, "203.0.113.10")).status).toBe(200);
    expect((await get(baseUrl, "203.0.113.10")).status).toBe(200);
    expect((await get(baseUrl, "203.0.113.10")).status).toBe(429);
    // Outro cliente atrás do mesmo proxy continua com a cota própria.
    expect((await get(baseUrl, "198.51.100.7")).status).toBe(200);
  });

  it("com 1 salto, forjar X-Forwarded-For não troca o IP contado", async () => {
    const baseUrl = await subirApp(1);
    // O proxy acrescenta o IP real no fim; o valor forjado fica à esquerda e é ignorado.
    const forjado = (falso: string) => `${falso}, 203.0.113.10`;
    expect((await get(baseUrl, forjado("10.0.0.1"))).ip).toBe("203.0.113.10");
    expect((await get(baseUrl, forjado("10.0.0.2"))).status).toBe(200);
    expect((await get(baseUrl, forjado("10.0.0.3"))).status).toBe(429);
  });

  it("sem proxy configurado (0), o X-Forwarded-For é ignorado", async () => {
    const baseUrl = await subirApp(0);
    const { ip } = await get(baseUrl, "203.0.113.10");
    expect(ip).not.toBe("203.0.113.10");
    expect(ip).toMatch(/127\.0\.0\.1$/);
  });
});
