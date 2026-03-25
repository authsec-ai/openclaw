/**
 * Authsec plugin – agent-native auth with SPIFFE workload identity + voice auth.
 *
 * Validates incoming Bearer JWTs against an AuthSec issuer using standard
 * OIDC discovery and token introspection / JWT verification.
 *
 * Supports both:
 *   - Hosted free tier: AUTHSEC_ISSUER_URL=https://api.authsec.dev (default)
 *   - Self-hosted:      AUTHSEC_ISSUER_URL=https://authsec.mycompany.com
 *
 * Zero new dependencies — uses native fetch + OIDC userinfo for validation.
 */

import type { GatewayAuthSecConfig } from "../config/types.gateway.js";

const DEFAULT_AUTHSEC_ISSUER_URL = "https://api.authsec.dev";

export type AuthSecVerifyResult =
  | { ok: true; user: string; email?: string }
  | { ok: false; reason: string };

/** Discovered OIDC endpoints from .well-known/openid-configuration. */
export type OidcEndpoints = {
  userinfo_endpoint?: string;
  introspection_endpoint?: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  issuer: string;
};

const endpointCache = new Map<string, { endpoints: OidcEndpoints; fetchedAt: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function discoverOidcEndpoints(issuerUrl: string): Promise<OidcEndpoints | null> {
  const cached = endpointCache.get(issuerUrl);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached.endpoints;
  }

  try {
    const discoveryUrl = `${issuerUrl}/.well-known/openid-configuration`;
    const resp = await fetch(discoveryUrl, {
      signal: AbortSignal.timeout(5000),
    });
    if (!resp.ok) {
      return null;
    }
    const endpoints = (await resp.json()) as OidcEndpoints;
    endpointCache.set(issuerUrl, { endpoints, fetchedAt: Date.now() });
    return endpoints;
  } catch {
    return null;
  }
}

/**
 * Validate an AuthSec Bearer token by calling the issuer's userinfo endpoint.
 *
 * This approach avoids needing a JWKS library:
 * 1. Discover OIDC endpoints from the issuer.
 * 2. Call the userinfo endpoint with the Bearer token.
 * 3. If the issuer accepts the token, extract identity.
 * 4. Enforce allowUsers if configured.
 *
 * For HS256 tokens (AuthSec native), falls back to the /uflow/user/permissions/check
 * endpoint as a validation mechanism.
 */
export async function verifyAuthSecToken(
  token: string,
  config: GatewayAuthSecConfig,
): Promise<AuthSecVerifyResult> {
  const issuerUrl = (config.issuerUrl || DEFAULT_AUTHSEC_ISSUER_URL).replace(/\/+$/, "");

  // Try OIDC userinfo first (works for both OIDC and native AuthSec tokens)
  const userinfoResult = await verifyViaUserinfo(token, issuerUrl);
  if (userinfoResult) {
    if (!userinfoResult.ok) {
      return userinfoResult;
    }
    // Enforce allowUsers if configured
    if (config.allowUsers && config.allowUsers.length > 0) {
      const identities = [userinfoResult.user, userinfoResult.email].filter(Boolean) as string[];
      const allowed = config.allowUsers.some((u) =>
        identities.some((id) => id.toLowerCase() === u.toLowerCase()),
      );
      if (!allowed) {
        return { ok: false, reason: "authsec_user_not_allowed" };
      }
    }
    return userinfoResult;
  }

  // Fallback: try AuthSec native permissions check endpoint
  const nativeResult = await verifyViaNativeApi(token, issuerUrl);
  if (nativeResult) {
    if (!nativeResult.ok) {
      return nativeResult;
    }
    if (config.allowUsers && config.allowUsers.length > 0) {
      const identities = [nativeResult.user, nativeResult.email].filter(Boolean) as string[];
      const allowed = config.allowUsers.some((u) =>
        identities.some((id) => id.toLowerCase() === u.toLowerCase()),
      );
      if (!allowed) {
        return { ok: false, reason: "authsec_user_not_allowed" };
      }
    }
    return nativeResult;
  }

  return { ok: false, reason: "authsec_token_invalid" };
}

async function verifyViaUserinfo(
  token: string,
  issuerUrl: string,
): Promise<AuthSecVerifyResult | null> {
  const endpoints = await discoverOidcEndpoints(issuerUrl);
  const userinfoUrl = endpoints?.userinfo_endpoint;
  if (!userinfoUrl) {
    return null;
  }

  try {
    const resp = await fetch(userinfoUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, reason: "authsec_token_rejected" };
      }
      return null; // Try fallback
    }

    const info = (await resp.json()) as Record<string, unknown>;
    const email = typeof info.email === "string" ? info.email : undefined;
    const sub = typeof info.sub === "string" ? info.sub : undefined;
    const user = sub ?? email ?? "unknown";

    return { ok: true, user, email };
  } catch {
    return null;
  }
}

async function verifyViaNativeApi(
  token: string,
  baseUrl: string,
): Promise<AuthSecVerifyResult | null> {
  try {
    // AuthSec native API: validate token by calling permissions check
    const checkUrl = `${baseUrl}/uflow/user/permissions/check?resource=openclaw&scope=access`;
    const resp = await fetch(checkUrl, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });

    if (!resp.ok) {
      if (resp.status === 401 || resp.status === 403) {
        return { ok: false, reason: "authsec_token_rejected" };
      }
      return null;
    }

    const body = (await resp.json()) as Record<string, unknown>;
    const userId = typeof body.user_id === "string" ? body.user_id : undefined;
    const email = typeof body.email_id === "string" ? body.email_id : undefined;
    const hasPermission = body.has_permission === true;

    if (!hasPermission) {
      return { ok: false, reason: "authsec_permission_denied" };
    }

    return { ok: true, user: userId ?? "authsec-user", email };
  } catch {
    return null;
  }
}

/**
 * Clear the cached OIDC discovery data (useful for testing or rotation).
 */
export function clearAuthSecEndpointCache(issuerUrl?: string): void {
  if (issuerUrl) {
    endpointCache.delete(issuerUrl.replace(/\/+$/, ""));
  } else {
    endpointCache.clear();
  }
}
