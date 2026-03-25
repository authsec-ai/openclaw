import { randomBytes } from "node:crypto";

export type AuthSecSession = {
  sessionId: string;
  user: string;
  email?: string;
  accessToken: string;
  createdAt: number;
  expiresAt: number;
};

export type PendingOidcFlow = {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  returnTo: string;
  createdAt: number;
};

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours
const PENDING_FLOW_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_SESSIONS = 1000;
const MAX_PENDING_FLOWS = 200;
const PRUNE_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export class AuthSecSessionStore {
  private sessions = new Map<string, AuthSecSession>();
  private pendingFlows = new Map<string, PendingOidcFlow>();
  private pruneTimer: ReturnType<typeof setInterval>;

  constructor() {
    this.pruneTimer = setInterval(() => this.prune(), PRUNE_INTERVAL_MS);
    this.pruneTimer.unref();
  }

  createSession(params: { user: string; email?: string; accessToken: string }): AuthSecSession {
    // Evict oldest if at capacity
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest) {
        this.sessions.delete(oldest);
      }
    }
    const now = Date.now();
    const session: AuthSecSession = {
      sessionId: randomBytes(32).toString("base64url"),
      user: params.user,
      email: params.email,
      accessToken: params.accessToken,
      createdAt: now,
      expiresAt: now + SESSION_TTL_MS,
    };
    this.sessions.set(session.sessionId, session);
    return session;
  }

  getSession(sessionId: string): AuthSecSession | null {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return null;
    }
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  deleteSession(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  storePendingFlow(flow: PendingOidcFlow): void {
    if (this.pendingFlows.size >= MAX_PENDING_FLOWS) {
      const oldest = this.pendingFlows.keys().next().value;
      if (oldest) {
        this.pendingFlows.delete(oldest);
      }
    }
    this.pendingFlows.set(flow.state, flow);
  }

  consumePendingFlow(state: string): PendingOidcFlow | null {
    const flow = this.pendingFlows.get(state);
    if (!flow) {
      return null;
    }
    this.pendingFlows.delete(state);
    if (Date.now() - flow.createdAt > PENDING_FLOW_TTL_MS) {
      return null;
    }
    return flow;
  }

  prune(): void {
    const now = Date.now();
    for (const [id, session] of this.sessions) {
      if (now > session.expiresAt) {
        this.sessions.delete(id);
      }
    }
    for (const [state, flow] of this.pendingFlows) {
      if (now - flow.createdAt > PENDING_FLOW_TTL_MS) {
        this.pendingFlows.delete(state);
      }
    }
  }

  dispose(): void {
    clearInterval(this.pruneTimer);
  }
}
