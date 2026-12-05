const { HttpError } = require("../errors");

const PRODUCT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHIPMENT_STATUSES = new Set([
  "InTransit",
  "Delayed",
  "CustomsHold",
  "OutForDelivery",
]);

function requestBody(body, allowedFields) {
  if (body === undefined) return {};
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new HttpError(400, "INVALID_BODY", "The request body must be a JSON object");
  }

  const unknownFields = Object.keys(body).filter((field) => !allowedFields.includes(field));
  if (unknownFields.length > 0) {
    throw new HttpError(400, "UNKNOWN_FIELDS", `Unsupported request field: ${unknownFields[0]}`);
  }
  return body;
}

function text(value, field, { required = true, maxLength }) {
  if (value === undefined && !required) return "";
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_FIELD", `${field} must be a string`);
  }

  const normalized = value.trim();
  if (required && normalized.length === 0) {
    throw new HttpError(400, "INVALID_FIELD", `${field} is required`);
  }
  if (Array.from(normalized).length > maxLength) {
    throw new HttpError(400, "INVALID_FIELD", `${field} must be at most ${maxLength} characters`);
  }
  return normalized;
}

function productId(value) {
  const normalized = text(value, "productId", { maxLength: 128 });
  if (!PRODUCT_ID_PATTERN.test(normalized)) {
    throw new HttpError(
      400,
      "INVALID_PRODUCT_ID",
      "productId must use 1-128 letters, digits, dots, underscores, or hyphens",
    );
  }
  return normalized;
}

function manufacturingDate(value) {
  const normalized = text(value, "manufacturingDate", { maxLength: 10 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    throw new HttpError(400, "INVALID_DATE", "manufacturingDate must use YYYY-MM-DD format");
  }

  const parsed = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== normalized) {
    throw new HttpError(400, "INVALID_DATE", "manufacturingDate must be a real calendar date");
  }
  return normalized;
}

function readRole(req) {
  return req.auth?.role || "manufacturer";
}

function createProductController(productService) {
  return {
    async register(req, res) {
      const body = requestBody(req.body, [
        "productId",
        "productName",
        "description",
        "manufacturingDate",
      ]);
      const product = await productService.registerProduct(req.auth.role, {
        productId: productId(body.productId),
        productName: text(body.productName, "productName", { maxLength: 200 }),
        description: text(body.description, "description", {
          required: false,
          maxLength: 2000,
        }),
        manufacturingDate: manufacturingDate(body.manufacturingDate),
      });
      return res.status(201).json(product);
    },

    async read(req, res) {
      const product = await productService.readProduct(readRole(req), productId(req.params.id));
      return res.json(product);
    },

    async transfer(req, res) {
      requestBody(req.body, []);
      const product = await productService.transferProduct(
        req.auth.role,
        productId(req.params.id),
      );
      return res.json(product);
    },

    async updateShipment(req, res) {
      const body = requestBody(req.body, ["shipmentStatus"]);
      const shipmentStatus = text(body.shipmentStatus, "shipmentStatus", { maxLength: 32 });
      if (!SHIPMENT_STATUSES.has(shipmentStatus)) {
        throw new HttpError(
          400,
          "INVALID_SHIPMENT_STATUS",
          "shipmentStatus must be InTransit, Delayed, CustomsHold, or OutForDelivery",
        );
      }
      const product = await productService.updateShipment(
        req.auth.role,
        productId(req.params.id),
        shipmentStatus,
      );
      return res.json(product);
    },

    async confirmDelivery(req, res) {
      requestBody(req.body, []);
      const product = await productService.confirmDelivery(
        req.auth.role,
        productId(req.params.id),
      );
      return res.json(product);
    },

    async history(req, res) {
      const history = await productService.getProductHistory(
        readRole(req),
        productId(req.params.id),
      );
      return res.json(history);
    },

    async verify(req, res) {
      const verification = await productService.verifyProduct(
        readRole(req),
        productId(req.params.id),
      );
      return res.json(verification);
    },
  };
}

module.exports = { createProductController };
