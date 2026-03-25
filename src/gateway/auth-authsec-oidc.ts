/**
 * OIDC Authorization Code + PKCE flow for AuthSec auth mode.
 *
 * Handles two HTTP routes:
 *   GET /__openclaw/auth/login    — redirect to AuthSec authorization endpoint
 *   GET /__openclaw/auth/callback — exchange code for tokens, create session
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import type { GatewayAuthSecConfig } from "../config/types.gateway.js";
import { generateCodeChallenge, generateCodeVerifier, generateState } from "./auth-authsec-pkce.js";
import type { AuthSecSessionStore } from "./auth-authsec-session.js";
import { discoverOidcEndpoints } from "./auth-authsec.js";

export const AUTH_LOGIN_PATH = "/__openclaw/auth/login";
export const AUTH_CALLBACK_PATH = "/__openclaw/auth/callback";

export type AuthSecOidcHandlerOptions = {
  basePath: string;
  authsecConfig: GatewayAuthSecConfig;
  sessionStore: AuthSecSessionStore;
};

/**
 * Handle AuthSec OIDC HTTP requests. Returns true if the request was handled.
 */
export async function handleAuthSecOidcRequest(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthSecOidcHandlerOptions,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const { basePath } = opts;
  const loginPath = basePath ? `${basePath}${AUTH_LOGIN_PATH}` : AUTH_LOGIN_PATH;
  const callbackPath = basePath ? `${basePath}${AUTH_CALLBACK_PATH}` : AUTH_CALLBACK_PATH;

  if (url.pathname === loginPath && req.method === "GET") {
    await handleLogin(req, res, opts, callbackPath);
    return true;
  }
  if (url.pathname === callbackPath && req.method === "GET") {
    await handleCallback(req, res, opts, basePath);
    return true;
  }
  return false;
}

async function handleLogin(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthSecOidcHandlerOptions,
  callbackPath: string,
): Promise<void> {
  const issuerUrl = (opts.authsecConfig.issuerUrl || "https://api.authsec.dev").replace(/\/+$/, "");
  const endpoints = await discoverOidcEndpoints(issuerUrl);
  if (!endpoints?.authorization_endpoint) {
    sendPlainError(res, 502, "OIDC discovery failed: no authorization_endpoint found");
    return;
  }

  const state = generateState();
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = generateCodeChallenge(codeVerifier);
  const redirectUri = resolveCallbackUrl(req, callbackPath, opts.authsecConfig.callbackUrl);

  opts.sessionStore.storePendingFlow({
    state,
    codeVerifier,
    redirectUri,
    returnTo: opts.basePath || "/",
    createdAt: Date.now(),
  });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: opts.authsecConfig.clientId!,
    redirect_uri: redirectUri,
    scope: "openid email profile",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  if (opts.authsecConfig.audience) {
    params.set("audience", opts.authsecConfig.audience);
  }

  const authorizeUrl = `${endpoints.authorization_endpoint}?${params.toString()}`;
  res.writeHead(302, { Location: authorizeUrl, "Cache-Control": "no-store" });
  res.end();
}

async function handleCallback(
  req: IncomingMessage,
  res: ServerResponse,
  opts: AuthSecOidcHandlerOptions,
  basePath: string,
): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  if (error) {
    const desc = url.searchParams.get("error_description") || error;
    sendPlainError(res, 400, `Authentication failed: ${desc}`);
    return;
  }

  if (!code || !state) {
    sendPlainError(res, 400, "Missing code or state parameter");
    return;
  }

  const pendingFlow = opts.sessionStore.consumePendingFlow(state);
  if (!pendingFlow) {
    sendPlainError(res, 400, "Invalid or expired state parameter. Please try signing in again.");
    return;
  }

  const issuerUrl = (opts.authsecConfig.issuerUrl || "https://api.authsec.dev").replace(/\/+$/, "");
  const endpoints = await discoverOidcEndpoints(issuerUrl);
  if (!endpoints?.token_endpoint) {
    sendPlainError(res, 502, "OIDC discovery failed: no token_endpoint found");
    return;
  }

  // Exchange authorization code for tokens
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: pendingFlow.redirectUri,
    client_id: opts.authsecConfig.clientId!,
    code_verifier: pendingFlow.codeVerifier,
  });
  if (opts.authsecConfig.clientSecret) {
    tokenBody.set("client_secret", opts.authsecConfig.clientSecret);
  }

  let tokenData: Record<string, unknown>;
  try {
    const tokenResp = await fetch(endpoints.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: tokenBody.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenResp.ok) {
      const text = await tokenResp.text().catch(() => "");
      sendPlainError(res, 502, `Token exchange failed (${tokenResp.status}): ${text}`);
      return;
    }
    tokenData = (await tokenResp.json()) as Record<string, unknown>;
  } catch {
    sendPlainError(res, 502, "Token exchange request failed");
    return;
  }

  const accessToken = typeof tokenData.access_token === "string" ? tokenData.access_token : null;
  if (!accessToken) {
    sendPlainError(res, 502, "No access_token in token response");
    return;
  }

  // Fetch user identity from userinfo endpoint
  let user = "unknown";
  let email: string | undefined;
  if (endpoints.userinfo_endpoint) {
    try {
      const userinfoResp = await fetch(endpoints.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5_000),
      });
      if (userinfoResp.ok) {
        const info = (await userinfoResp.json()) as Record<string, unknown>;
        email = typeof info.email === "string" ? info.email : undefined;
        const sub = typeof info.sub === "string" ? info.sub : undefined;
        user = sub ?? email ?? "unknown";
      }
    } catch {
      // Continue with unknown user identity
    }
  }

  // Enforce allowUsers
  if (opts.authsecConfig.allowUsers && opts.authsecConfig.allowUsers.length > 0) {
    const identities = [user, email].filter(Boolean) as string[];
    const allowed = opts.authsecConfig.allowUsers.some((u) =>
      identities.some((id) => id.toLowerCase() === u.toLowerCase()),
    );
    if (!allowed) {
      sendPlainError(res, 403, "User not allowed");
      return;
    }
  }

  // Create session and redirect back to UI with session token in fragment
  const session = opts.sessionStore.createSession({ user, email, accessToken });
  const uiPath = basePath || "/";
  const uiUrl = `${uiPath}#authsec_session=${encodeURIComponent(session.sessionId)}`;

  res.writeHead(302, { Location: uiUrl, "Cache-Control": "no-store" });
  res.end();
}

function resolveCallbackUrl(
  req: IncomingMessage,
  callbackPath: string,
  explicitCallbackUrl?: string,
): string {
  if (explicitCallbackUrl) {
    return explicitCallbackUrl;
  }
  const host = req.headers.host ?? "localhost";
  const forwardedProto = req.headers["x-forwarded-proto"];
  const proto =
    (typeof forwardedProto === "string" ? forwardedProto.split(",")[0]?.trim() : undefined) ||
    ((req.socket as { encrypted?: boolean }).encrypted ? "https" : "http");
  return `${proto}://${host}${callbackPath}`;
}

function sendPlainError(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(message);
}
