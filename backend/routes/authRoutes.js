const express = require("express");
const { createAuthController } = require("../src/controllers/authController");
const { asyncHandler } = require("../src/middleware/asyncHandler");

function createAuthRoutes(options) {
  const router = express.Router();
  const controller = createAuthController(options);

  router.post("/session", asyncHandler(controller.login));
  router.get("/session", asyncHandler(controller.readSession));
  router.delete("/session", asyncHandler(controller.logout));
  return router;
}

module.exports = { createAuthRoutes };
