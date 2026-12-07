import { createHash, randomBytes } from "node:crypto";

/**
 * Tokens de links enviados por e-mail (consentimento, redefinição de senha): 256 bits
 * aleatórios em base64url. Somente o hash SHA-256 é armazenado; o token em si nunca é
 * gravado nem registrado em log.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** Token de 256 bits (base64url) e o hash que será armazenado. */
export function gerarToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}
