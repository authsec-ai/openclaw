import { createHash, randomBytes } from "node:crypto";

/** Generate a PKCE code_verifier (32 random bytes, base64url-encoded). */
export function generateCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

/** Compute S256 code_challenge from a code_verifier. */
export function generateCodeChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Generate a random state parameter for CSRF protection (24 random bytes, base64url-encoded). */
export function generateState(): string {
  return randomBytes(24).toString("base64url");
}
