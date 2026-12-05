const { timingSafeEqual } = require("node:crypto");
const { HttpError } = require("../errors");
const {
  SESSION_COOKIE_NAME,
  cookieValue,
  tokenMatches,
} = require("../middleware/authentication");

function matchesCredentials(supplied, expected) {
  if (typeof supplied !== "string") return false;
  const suppliedBytes = Buffer.from(supplied);
  const expectedBytes = Buffer.from(expected);
  return (
    suppliedBytes.length === expectedBytes.length &&
    timingSafeEqual(suppliedBytes, expectedBytes)
  );
}

function validateLoginBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "INVALID_BODY", "The login request must be a JSON object");
  }
  if (Object.keys(body).some((key) => !["username", "password"].includes(key))) {
    throw new HttpError(400, "UNKNOWN_FIELDS", "The login request contains unsupported fields");
  }
  if (typeof body.username !== "string" || typeof body.password !== "string") {
    throw new HttpError(400, "INVALID_CREDENTIALS", "Username and password are required");
  }
}

function createAuthController({ credentials, sessionStore, sessionTtlMs, cookieSecure }) {
  function setSessionCookie(res, sessionId) {
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: "strict",
      path: "/api",
      maxAge: sessionTtlMs,
    });
  }

  function clearSessionCookie(res) {
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: "strict",
      path: "/api",
    });
  }

  return {
    login(req, res, next) {
      try {
        validateLoginBody(req.body);
        const account = credentials.find(({ username }) =>
          matchesCredentials(req.body.username, username),
        );
        const passwordMatches = account
          ? matchesCredentials(req.body.password, account.password)
          : matchesCredentials(req.body.password, "invalid-login-password-placeholder");

        if (!account || !passwordMatches) {
          throw new HttpError(401, "INVALID_CREDENTIALS", "Username or password is incorrect");
        }

        const session = sessionStore.create(account.role);
        setSessionCookie(res, session.sessionId);
        res.setHeader("Cache-Control", "no-store");
        return res.status(201).json({
          authenticated: true,
          role: session.role,
          csrfToken: session.csrfToken,
          expiresAt: new Date(session.expiresAt).toISOString(),
        });
      } catch (error) {
        return next(error);
      }
    },

    readSession(req, res) {
      const sessionId = cookieValue(req, SESSION_COOKIE_NAME);
      const session = sessionId && sessionStore.get(sessionId);
      res.setHeader("Cache-Control", "no-store");
      if (!session) {
        clearSessionCookie(res);
        return res.json({ authenticated: false });
      }
      return res.json({
        authenticated: true,
        role: session.role,
        csrfToken: session.csrfToken,
        expiresAt: new Date(session.expiresAt).toISOString(),
      });
    },

    logout(req, res, next) {
      const sessionId = cookieValue(req, SESSION_COOKIE_NAME);
      const session = sessionId && sessionStore.get(sessionId);
      if (!session) {
        clearSessionCookie(res);
        return res.status(204).end();
      }
      if (!tokenMatches(req.get("x-csrf-token") || "", session.csrfToken)) {
        return next(new HttpError(403, "CSRF_REJECTED", "A valid CSRF token is required"));
      }

      sessionStore.delete(sessionId);
      clearSessionCookie(res);
      return res.status(204).end();
    },
  };
}

module.exports = { createAuthController };
