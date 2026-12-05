const express = require("express");
const { createProductController } = require("../src/controllers/productController");
const {
  authenticate,
  requireCsrf,
  requireOrganization,
} = require("../src/middleware/authentication");
const { asyncHandler } = require("../src/middleware/asyncHandler");

function createProductRoutes(productService, apiTokens, sessionStore) {
  const router = express.Router();
  const controller = createProductController(productService);
  const authenticateRequest = authenticate(apiTokens, sessionStore);

  router.post(
    "/",
    authenticateRequest,
    requireCsrf,
    requireOrganization("manufacturer"),
    asyncHandler(controller.register),
  );
  router.get("/:id", asyncHandler(controller.read));
  router.post(
    "/:id/transfer",
    authenticateRequest,
    requireCsrf,
    requireOrganization("manufacturer", "distributor"),
    asyncHandler(controller.transfer),
  );
  router.patch(
    "/:id/shipment",
    authenticateRequest,
    requireCsrf,
    asyncHandler(controller.updateShipment),
  );
  router.post(
    "/:id/delivery",
    authenticateRequest,
    requireCsrf,
    requireOrganization("retailer"),
    asyncHandler(controller.confirmDelivery),
  );
  router.get("/:id/history", asyncHandler(controller.history));
  router.get("/:id/verify", asyncHandler(controller.verify));

  return router;
}

module.exports = { createProductRoutes };
