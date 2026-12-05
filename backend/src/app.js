const { randomUUID } = require("node:crypto");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { createHealthController } = require("./controllers/healthController");
const { HttpError } = require("./errors");
const { errorHandler } = require("./middleware/errorHandler");
const { asyncHandler } = require("./middleware/asyncHandler");
const { createAuthRoutes } = require("../routes/authRoutes");
const { createProductRoutes } = require("../routes/productRoutes");

function createApp({
  productService,
  apiTokens,
  dashboardCredentials,
  sessionStore,
  sessionTtlMs,
  sessionCookieSecure,
  frontendOrigins,
  fabric,
}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({
    origin(origin, callback) {
      callback(null, Boolean(origin && frontendOrigins.includes(origin)));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "X-CSRF-Token"],
    exposedHeaders: ["X-Request-ID"],
    maxAge: 600,
  }));
  app.use(helmet());
  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.setHeader("X-Request-ID", req.requestId);
    next();
  });
  app.use(express.json({ limit: "32kb", strict: true }));

  app.get(
    "/api/health",
    asyncHandler(createHealthController(productService, fabric)),
  );
  app.use(
    "/api/auth",
    createAuthRoutes({
      credentials: dashboardCredentials,
      sessionStore,
      sessionTtlMs,
      cookieSecure: sessionCookieSecure,
    }),
  );
  app.use("/api/products", createProductRoutes(productService, apiTokens, sessionStore));
  app.use((req, res, next) => {
    next(new HttpError(404, "ROUTE_NOT_FOUND", "The requested API route was not found"));
  });
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
