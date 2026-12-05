const { FabricTransactionError, HttpError } = require("../errors");

function fabricErrorText(error) {
  const messages = [];
  let current = error;
  while (current) {
    if (typeof current.message === "string") messages.push(current.message);
    if (Array.isArray(current.details)) {
      messages.push(...current.details.map((detail) => detail?.message || ""));
    }
    current = current.cause;
  }
  return messages.join("\n");
}

function publicFabricError(error) {
  const message = fabricErrorText(error);

  if (/already exists/i.test(message)) {
    return new HttpError(409, "PRODUCT_EXISTS", "A product with this ID already exists");
  }
  if (/already delivered/i.test(message)) {
    return new HttpError(409, "PRODUCT_ALREADY_DELIVERED", "The product has already been delivered");
  }
  if (/does not exist/i.test(message)) {
    return new HttpError(404, "PRODUCT_NOT_FOUND", "The product was not found");
  }
  if (/unsupported shipment status|product ID must|product name is required|description must|manufacturing date must/i.test(message)) {
    return new HttpError(400, "INVALID_TRANSACTION", "The chaincode rejected the supplied product data");
  }
  if (/not authorized|does not own|only Org[123]MSP|retailer does not own/i.test(message)) {
    return new HttpError(403, "CHAINCODE_FORBIDDEN", "The organization is not authorized for this product operation");
  }
  return new HttpError(502, "FABRIC_TRANSACTION_FAILED", "The Fabric transaction could not be completed");
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  const requestId = req.requestId;
  if (error instanceof HttpError) {
    return res.status(error.status).json({
      error: error.code,
      message: error.message,
      requestId,
    });
  }

  if (error instanceof FabricTransactionError) {
    console.error("Fabric transaction failed", {
      requestId,
      transaction: error.transaction,
      cause: error.cause?.message,
    });
    const safeError = req.path === "/api/health"
      ? new HttpError(503, "FABRIC_UNAVAILABLE", "The Fabric service is unavailable")
      : publicFabricError(error);
    return res.status(safeError.status).json({
      error: safeError.code,
      message: safeError.message,
      requestId,
    });
  }

  if (error?.type === "entity.parse.failed" || error instanceof SyntaxError) {
    return res.status(400).json({
      error: "INVALID_JSON",
      message: "The request body must contain valid JSON",
      requestId,
    });
  }

  console.error("Unhandled API error", { requestId, message: error.message });
  return res.status(500).json({
    error: "INTERNAL_ERROR",
    message: "The server could not complete the request",
    requestId,
  });
}

module.exports = { errorHandler };
