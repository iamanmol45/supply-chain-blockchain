const { randomBytes } = require("node:crypto");

class SessionStore {
  constructor(ttlMs) {
    this.ttlMs = ttlMs;
    this.sessions = new Map();
  }

  create(role) {
    this.removeExpired();
    const sessionId = randomBytes(32).toString("base64url");
    const session = {
      role,
      csrfToken: randomBytes(32).toString("base64url"),
      expiresAt: Date.now() + this.ttlMs,
    };
    this.sessions.set(sessionId, session);
    return { sessionId, ...session };
  }

  get(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return undefined;
    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(sessionId);
      return undefined;
    }
    return session;
  }

  delete(sessionId) {
    this.sessions.delete(sessionId);
  }

  removeExpired() {
    const now = Date.now();
    for (const [sessionId, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(sessionId);
    }
  }
}

module.exports = { SessionStore };
