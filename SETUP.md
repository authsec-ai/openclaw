# Option B: OpenClaw AuthSec Plugin — Complete Setup Guide

> **What is this?** A native gateway auth plugin for OpenClaw that validates AuthSec JWTs directly — no separate proxy needed. Set `gateway.auth.mode: "authsec"` in `openclaw.json` and OpenClaw validates Bearer tokens against the AuthSec issuer's API.

> **Status:** This plugin was developed in a local fork of OpenClaw. It is intended to be submitted as an upstream PR to [github.com/openclaw/openclaw](https://github.com/openclaw/openclaw). Until merged, you must use this fork.

---

## Table of Contents

- [Prerequisites](#prerequisites)
- [How It Works](#how-it-works)
- [Step 1: Get This Fork](#step-1-get-this-fork)
- [Step 2: Get an AuthSec Account](#step-2-get-an-authsec-account)
- [Step 3: Configure openclaw.json](#step-3-configure-openclawjson)
- [Step 4: Set Environment Variables](#step-4-set-environment-variables)
- [Step 5: Build and Run](#step-5-build-and-run)
- [Step 6: Connect with an AuthSec JWT](#step-6-connect-with-an-authsec-jwt)
- [Step 7: Verify It Works](#step-7-verify-it-works)
- [Configuration Reference](#configuration-reference)
- [How Token Validation Works](#how-token-validation-works)
- [Using the Hosted Free Tier](#using-the-hosted-free-tier)
- [Using a Self-Hosted AuthSec Instance](#using-a-self-hosted-authsec-instance)
- [User Access Control](#user-access-control)
- [Docker Compose Deployment](#docker-compose-deployment)
- [Files Changed from Upstream OpenClaw](#files-changed-from-upstream-openclaw)
- [Troubleshooting](#troubleshooting)

---

## Prerequisites

| Requirement        | Notes                                                                   |
| ------------------ | ----------------------------------------------------------------------- |
| Node.js 20+        | OpenClaw runtime                                                        |
| An AuthSec account | Sign up at [authsec.ai](https://authsec.ai) or use the hosted free tier |
| An AuthSec JWT     | Obtained by logging into your AuthSec tenant                            |

No additional dependencies are needed. The plugin uses native `fetch()` for all HTTP calls.

---

## How It Works

```
┌──────────┐                    ┌─────────────────────────────────────┐
│  Client   │   Bearer JWT      │  OpenClaw Gateway                   │
│           │ ────────────────→ │                                     │
│  CLI      │                   │  gateway.auth.mode = "authsec"      │
│  API      │ ←──── response    │                                     │
└──────────┘                    │  1. Extract Bearer token from       │
                                │     connection auth                 │
                                │  2. Try OIDC userinfo validation    │
                                │     OR AuthSec native API           │
                                │  3. Enforce allowUsers ACL          │
                                │  4. Grant or deny connection        │
                                └────────────────┬────────────────────┘
                                                 │
                                                 │  Validates token via
                                                 │  HTTP call to issuer
                                                 ▼
                                ┌──────────────────────────────────┐
                                │  AuthSec API                      │
                                │  (api.authsec.dev or self-hosted) │
                                └──────────────────────────────────┘
```

The client sends their AuthSec JWT as the gateway token. OpenClaw validates it by calling the AuthSec issuer's endpoints. No proxy, no extra infrastructure.

---

## Step 1: Get This Fork

This plugin lives in a fork of OpenClaw. Until the upstream PR is merged, use this copy:

```bash
# This repo is already at:
/Users/asif/openclaw-mcp/

# Or clone it fresh:
git clone <this-fork-url>
cd openclaw-mcp
npm install
npm run build
```

### What was changed

Four files were modified, one file was created:

| File                          | Change                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------- |
| `src/config/types.gateway.ts` | Added `"authsec"` to `GatewayAuthMode`, new `GatewayAuthSecConfig` type      |
| `src/gateway/auth-authsec.ts` | **NEW** — Zero-dep token verification (183 lines)                            |
| `src/gateway/auth.ts`         | Wired `authsec` mode into `authorizeGatewayConnect` and `resolveGatewayAuth` |
| `src/gateway/startup-auth.ts` | Skip token/password auto-generation for `authsec` mode                       |

No dependencies were added. No existing behavior was changed.

---

## Step 2: Get an AuthSec Account

### Option A: Use the hosted free tier

The default issuer URL is `https://api.authsec.dev`. If you already have an AuthSec account, you already have what you need — just your JWT.

### Option B: Use a self-hosted AuthSec instance

If your organization runs AuthSec on-premise, get the issuer URL from your admin. It looks like:

```
https://authsec.mycompany.com
```

### Getting a JWT

How you obtain a JWT depends on your AuthSec setup:

1. **Browser login:** Log in at your AuthSec tenant's web UI → the resulting session token is your JWT
2. **API login:** `POST /uflow/auth/enduser/login` with `client_id`, `email`, `password` → returns a JWT in the response
3. **Admin panel:** Some AuthSec dashboards let you generate API tokens directly

---

## Step 3: Configure openclaw.json

### Minimal configuration (hosted free tier)

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
    },
  },
}
```

That's it. Tokens are validated against `https://api.authsec.dev` by default.

### Self-hosted AuthSec

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
      "authsec": {
        "issuerUrl": "https://authsec.mycompany.com",
      },
    },
  },
}
```

### With user allowlist

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
      "authsec": {
        "issuerUrl": "https://api.authsec.dev",
        "allowUsers": ["admin@example.com", "developer@example.com"],
      },
    },
  },
}
```

### With audience claim validation

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
      "authsec": {
        "issuerUrl": "https://api.authsec.dev",
        "audience": "openclaw",
      },
    },
  },
}
```

### Where does openclaw.json live?

```
~/.openclaw/openclaw.json
```

Or wherever your `OPENCLAW_CONFIG_PATH` points to.

---

## Step 4: Set Environment Variables

### Required

None! The only required configuration is `gateway.auth.mode: "authsec"` in `openclaw.json`.

### Optional

```bash
# Override the issuer URL via environment (instead of openclaw.json)
export AUTHSEC_ISSUER_URL=https://authsec.mycompany.com
```

### .env file

Add to `~/.openclaw/.env` or `./.env`:

```env
# AuthSec plugin (optional override)
AUTHSEC_ISSUER_URL=https://api.authsec.dev
```

---

## Step 5: Build and Run

### From source (this fork)

```bash
cd /Users/asif/openclaw-mcp

# Install dependencies
npm install

# Build
npm run build

# Start the gateway
node dist/index.js gateway --bind lan --port 18789
```

### With Docker Compose

```bash
cd /Users/asif/openclaw-mcp

# Start both gateway and CLI
docker compose up
```

The `docker-compose.yml` already includes the AuthSec environment variable passthrough:

```yaml
environment:
  ## Authsec plugin (optional) – agent-native auth
  ## To enable: set gateway.auth.mode to "authsec" in openclaw.json
  # AUTHSEC_ISSUER_URL: https://api.authsec.dev
```

Uncomment `AUTHSEC_ISSUER_URL` if you want to override the issuer via environment.

---

## Step 6: Connect with an AuthSec JWT

Clients send the AuthSec JWT as the gateway token. OpenClaw doesn't know it's a JWT — it just passes it to the authsec plugin for validation.

### OpenClaw CLI

```bash
# Set the JWT as the gateway token
export OPENCLAW_GATEWAY_TOKEN=<your-authsec-jwt>

# Connect
openclaw connect ws://your-gateway:18789
```

### API / curl

```bash
# The JWT goes in the standard gateway auth mechanism
curl -H "Authorization: Bearer <your-authsec-jwt>" http://your-gateway:18789/
```

### WebSocket

```bash
# Connect with token in WebSocket auth
wscat -c "ws://your-gateway:18789/ws?token=<your-authsec-jwt>"
```

### In openclaw.json (for remote connections)

```jsonc
{
  "remotes": {
    "my-gateway": {
      "url": "ws://your-gateway:18789",
      "token": "<your-authsec-jwt>",
    },
  },
}
```

---

## Step 7: Verify It Works

### Valid token

```bash
# Should return a successful connection / 200 response
curl -H "Authorization: Bearer <valid-jwt>" http://localhost:18789/healthz
```

### Invalid token

```bash
# Should return 401 with reason: "authsec_token_invalid"
curl -H "Authorization: Bearer invalid-token-here" http://localhost:18789/
```

### Missing token

```bash
# Should return 401 with reason: "authsec_token_missing"
curl http://localhost:18789/
```

### User not in allowlist

```bash
# If allowUsers is configured and the token's user isn't in the list:
# Returns 401 with reason: "authsec_user_not_allowed"
```

---

## Configuration Reference

### openclaw.json fields

| Field                             | Type        | Default                   | Description                              |
| --------------------------------- | ----------- | ------------------------- | ---------------------------------------- |
| `gateway.auth.mode`               | `"authsec"` | —                         | Enables the AuthSec plugin               |
| `gateway.auth.authsec.issuerUrl`  | `string`    | `https://api.authsec.dev` | AuthSec issuer URL (OIDC discovery base) |
| `gateway.auth.authsec.audience`   | `string`    | —                         | Expected JWT audience claim              |
| `gateway.auth.authsec.allowUsers` | `string[]`  | —                         | Allowlist of emails/subjects             |

### Environment variables

| Variable             | Default                   | Description                               |
| -------------------- | ------------------------- | ----------------------------------------- |
| `AUTHSEC_ISSUER_URL` | `https://api.authsec.dev` | Overrides `authsec.issuerUrl` from config |

---

## How Token Validation Works

The plugin uses a two-phase validation strategy. No JWT library is needed — validation is delegated to the issuer.

### Phase 1: OIDC Userinfo

```
1. Discover OIDC endpoints
   GET {issuerUrl}/.well-known/openid-configuration
   → Extract userinfo_endpoint
   → Cache result for 5 minutes

2. Validate token via userinfo
   GET {userinfo_endpoint}
   Authorization: Bearer <token>

3. If 200 OK:
   → Extract sub (subject) and email from response
   → Token is valid, user is authenticated
   → Proceed to allowUsers check

4. If 401/403:
   → Token is rejected by the issuer
   → Return "authsec_token_rejected"

5. If OIDC discovery fails (no .well-known endpoint):
   → Fall through to Phase 2
```

### Phase 2: AuthSec Native API

```
1. Call the AuthSec permissions check endpoint
   GET {issuerUrl}/uflow/user/permissions/check
     ?resource=openclaw
     &scope=access
   Authorization: Bearer <token>

2. If 200 OK and has_permission: true:
   → Extract user_id and email_id from response
   → Token is valid and user has permission
   → Proceed to allowUsers check

3. If 200 OK and has_permission: false:
   → Return "authsec_permission_denied"

4. If 401/403:
   → Return "authsec_token_rejected"

5. If request fails entirely:
   → Return "authsec_token_invalid"
```

### Why two phases?

AuthSec can operate in two modes:

- As a **standard OIDC provider** (serves `/.well-known/openid-configuration`) — Phase 1 handles this
- As a **native API** (issues HS256 JWTs, no OIDC discovery) — Phase 2 handles this

The plugin tries OIDC first (works with any OIDC-compliant issuer) and falls back to the native AuthSec API. This makes it compatible with both setups without any configuration.

---

## Using the Hosted Free Tier

AuthSec offers a hosted free tier at `https://api.authsec.dev`.

### Setup

```jsonc
// openclaw.json — that's all you need
{
  "gateway": {
    "auth": {
      "mode": "authsec",
    },
  },
}
```

The default `issuerUrl` is already `https://api.authsec.dev`.

### Getting a JWT from the hosted tier

```bash
# Enduser login (requires client_id from your AuthSec project)
curl -X POST https://dev.api.authsec.dev/uflow/auth/enduser/login \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "<your-client-id>",
    "email": "user@example.com",
    "password": "your-password"
  }'

# Response includes access_token (your JWT)
```

---

## Using a Self-Hosted AuthSec Instance

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
      "authsec": {
        "issuerUrl": "https://authsec.mycompany.com",
      },
    },
  },
}
```

Or via environment:

```bash
AUTHSEC_ISSUER_URL=https://authsec.mycompany.com openclaw gateway
```

The plugin will discover endpoints from:

```
https://authsec.mycompany.com/.well-known/openid-configuration
```

If OIDC discovery fails, it falls back to:

```
https://authsec.mycompany.com/uflow/user/permissions/check
```

---

## User Access Control

### No restrictions (default)

Any valid AuthSec token grants access:

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
    },
  },
}
```

### Restrict to specific users

Only tokens belonging to listed users are accepted:

```jsonc
{
  "gateway": {
    "auth": {
      "mode": "authsec",
      "authsec": {
        "allowUsers": ["alice@company.com", "bob@company.com"],
      },
    },
  },
}
```

The check is case-insensitive and matches against both:

- The `sub` (subject) claim from the token
- The `email` claim from the token

If `allowUsers` is empty or not set, all valid tokens are accepted.

---

## Docker Compose Deployment

The `docker-compose.yml` in this repo already supports the authsec plugin:

```yaml
services:
  openclaw-gateway:
    image: ${OPENCLAW_IMAGE:-openclaw:local}
    environment:
      ## Authsec plugin (optional) – agent-native auth
      ## To enable: set gateway.auth.mode to "authsec" in openclaw.json
      # AUTHSEC_ISSUER_URL: https://api.authsec.dev
```

### Steps

1. Ensure `openclaw.json` has `gateway.auth.mode: "authsec"` (see Step 3)

2. Optionally uncomment `AUTHSEC_ISSUER_URL` in `docker-compose.yml` to override the issuer

3. Start:

   ```bash
   docker compose up
   ```

4. Connect using your AuthSec JWT as the gateway token

---

## Files Changed from Upstream OpenClaw

These are the exact changes made to the OpenClaw source code. When submitting as an upstream PR, these are the files that differ from `main`:

### Modified files

**`src/config/types.gateway.ts`**

- Added `"authsec"` to the `GatewayAuthMode` union type
- Added `GatewayAuthSecConfig` type definition
- Added `authsec?: GatewayAuthSecConfig` to `GatewayAuthConfig`

**`src/gateway/auth.ts`**

- Added `"authsec"` to `ResolvedGatewayAuthMode` and `GatewayAuthResult.method`
- Added `authsec?: GatewayAuthSecConfig` to `ResolvedGatewayAuth`
- Added authsec config merging in `resolveGatewayAuth()`
- Added authsec branch in `authorizeGatewayConnect()` (between trusted-proxy and none)
- Added validation stub in `assertGatewayAuthConfigured()`

**`src/gateway/startup-auth.ts`**

- Added `"authsec"` to mode checks in `shouldResolveGatewayTokenSecretRef()` and `shouldResolveGatewayPasswordSecretRef()` — skips token/password auto-generation
- Added `authsec` merge in `mergeGatewayAuthConfig()`

### New files

**`src/gateway/auth-authsec.ts`** (183 lines)

- `verifyAuthSecToken()` — main entry point
- `verifyViaUserinfo()` — OIDC discovery + userinfo validation
- `verifyViaNativeApi()` — AuthSec native API fallback
- `discoverOidcEndpoints()` — cached OIDC discovery (5-min TTL)
- `clearAuthSecEndpointCache()` — for testing/rotation

### Updated documentation

- `.env.example` — added `AUTHSEC_ISSUER_URL`
- `docker-compose.yml` — added authsec env block (commented out)
- `docs/gateway/authentication.md` — added AuthSec plugin section

---

## Troubleshooting

### "authsec_token_missing"

The client didn't send a token. Ensure the gateway token is set:

```bash
export OPENCLAW_GATEWAY_TOKEN=<your-authsec-jwt>
```

### "authsec_token_invalid"

Both validation phases failed. Possible causes:

- The JWT is malformed
- The issuer URL is wrong (points to a server that doesn't recognize the token)
- The AuthSec API is unreachable (network issue, firewall)

Check: `curl -v https://api.authsec.dev/uflow/user/permissions/check` to verify connectivity.

### "authsec_token_rejected"

The issuer explicitly rejected the token (401/403). The token may be:

- Expired
- Revoked
- Issued by a different tenant

Get a fresh JWT from AuthSec.

### "authsec_permission_denied"

The token is valid but the user doesn't have the `openclaw:access` permission in AuthSec. Ask your AuthSec admin to grant the permission.

### "authsec_user_not_allowed"

The token is valid but the user's email/subject is not in the `allowUsers` list. Either:

- Add the user to `allowUsers` in `openclaw.json`
- Remove the `allowUsers` restriction entirely

### OIDC discovery fails silently

If the issuer doesn't serve `/.well-known/openid-configuration`, the plugin falls back to the native API automatically. This is expected for AuthSec instances that don't run a full OIDC server.

### Cached endpoints are stale

OIDC discovery results are cached for 5 minutes. If you've changed your AuthSec configuration and the plugin is using old endpoints, wait 5 minutes or restart the gateway.

To clear the cache programmatically:

```typescript
import { clearAuthSecEndpointCache } from "./gateway/auth-authsec.js";
clearAuthSecEndpointCache(); // clears all cached endpoints
```
