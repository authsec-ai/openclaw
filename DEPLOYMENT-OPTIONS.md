# AuthSec + OpenClaw: Deployment Options

> This is a mirror of the master deployment options document. The canonical version lives at `/Users/asif/bot-auth/DEPLOYMENT-OPTIONS.md`.

## Two Ways to Add AuthSec Auth to OpenClaw

|                 | Option A: Bot-Auth Proxy                           | Option B: OpenClaw Plugin (this repo)   |
| --------------- | -------------------------------------------------- | --------------------------------------- |
| **Repo**        | `/Users/asif/bot-auth/`                            | `/Users/asif/openclaw-mcp/` (this fork) |
| **Language**    | Go                                                 | TypeScript                              |
| **Setup guide** | [bot-auth/SETUP.md](/Users/asif/bot-auth/SETUP.md) | [SETUP.md](./SETUP.md)                  |
| **Status**      | Ready to deploy                                    | Pending upstream PR                     |

## Quick Decision

- **Option A (Proxy):** Browser login, sessions, multi-tenancy, admin bypass, audit logging. Works today. Requires a separate Go container.
- **Option B (Plugin):** API-only JWT validation inside OpenClaw. Zero extra infrastructure. Requires this fork or upstream PR merge.

## Detailed Comparison

See the full document at: **`/Users/asif/bot-auth/DEPLOYMENT-OPTIONS.md`**

It covers:

- Architecture diagrams for both options
- Feature-by-feature comparison (auth, authz, infra, security, deps)
- Complete setup summaries for both
- When to use each, including when to use both together
- Migration paths between options
- Full environment variable reference
- File locations in both repos

## This Repo (Option B) Quick Start

```bash
# 1. Configure
cat > ~/.openclaw/openclaw.json << 'EOF'
{
  "gateway": {
    "auth": {
      "mode": "authsec"
    }
  }
}
EOF

# 2. Build and run
npm install && npm run build
node dist/index.js gateway --bind lan --port 18789

# 3. Connect with AuthSec JWT
OPENCLAW_GATEWAY_TOKEN=<your-jwt> openclaw connect ws://localhost:18789
```

For the full setup guide, see [SETUP.md](./SETUP.md).
