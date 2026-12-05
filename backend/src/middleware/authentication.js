const { timingSafeEqual } = require("node:crypto");
const { HttpError } = require("../errors");

const SESSION_COOKIE_NAME = "supply_chain_session";

function tokenMatches(supplied, expected) {
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return (
    suppliedBytes.length === expectedBytes.length &&
    timingSafeEqual(suppliedBytes, expectedBytes)
  );
}

function cookieValue(req, name) {
  const cookieHeader = req.get("cookie");
  if (!cookieHeader) return undefined;

  for (const part of cookieHeader.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}

function authenticate(apiTokens, sessionStore) {
  const roles = Object.keys(apiTokens);

  return (req, res, next) => {
    const match = /^Bearer ([A-Za-z0-9._~-]+)$/.exec(req.get("authorization") || "");
    if (match) {
      let authenticatedRole;
      for (const role of roles) {
        if (tokenMatches(match[1], apiTokens[role])) authenticatedRole = role;
      }
      if (authenticatedRole) {
        req.auth = { role: authenticatedRole, method: "bearer" };
        return next();
      }
    }

    const sessionId = cookieValue(req, SESSION_COOKIE_NAME);
    const session = sessionId && sessionStore.get(sessionId);
    if (session) {
      req.auth = {
        role: session.role,
        method: "session",
        sessionId,
        csrfToken: session.csrfToken,
      };
      return next();
    }

    return next(new HttpError(401, "AUTHENTICATION_REQUIRED", "A valid session or bearer token is required"));
  };
}

function requireCsrf(req, res, next) {
  if (req.auth?.method !== "session") return next();

  const supplied = req.get("x-csrf-token") || "";
  if (!tokenMatches(supplied, req.auth.csrfToken)) {
    return next(new HttpError(403, "CSRF_REJECTED", "A valid CSRF token is required"));
  }
  return next();
}

function requireOrganization(...allowedRoles) {
  return (req, res, next) => {
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      return next(new HttpError(403, "FORBIDDEN", "This organization cannot perform this operation"));
    }
    return next();
  };
}

module.exports = {
  SESSION_COOKIE_NAME,
  authenticate,
  cookieValue,
  requireCsrf,
  requireOrganization,
  tokenMatches,
};
