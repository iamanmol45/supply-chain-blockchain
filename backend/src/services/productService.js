const { FabricTransactionError } = require("../errors");

class ProductService {
  constructor(fabricGateway) {
    this.fabricGateway = fabricGateway;
  }

  async evaluate(role, transaction, args) {
    return this.execute(role, transaction, args, "evaluateTransaction");
  }

  async submit(role, transaction, args) {
    return this.execute(role, transaction, args, "submitTransaction");
  }

  async execute(role, transaction, args, method) {
    let result;
    try {
      result = await this.fabricGateway
        .getContract(role)[method](transaction, ...args);
    } catch (cause) {
      throw new FabricTransactionError(transaction, cause);
    }

    try {
      return JSON.parse(Buffer.from(result).toString("utf8"));
    } catch (cause) {
      throw new FabricTransactionError(transaction, cause);
    }
  }

  registerProduct(role, product) {
    return this.submit(role, "RegisterProduct", [
      product.productId,
      product.productName,
      product.description,
      product.manufacturingDate,
    ]);
  }

  readProduct(role, productId) {
    return this.evaluate(role, "ReadProduct", [productId]);
  }

  transferProduct(role, productId) {
    return this.submit(role, "TransferProduct", [productId]);
  }

  updateShipment(role, productId, shipmentStatus) {
    return this.submit(role, "UpdateShipment", [productId, shipmentStatus]);
  }

  confirmDelivery(role, productId) {
    return this.submit(role, "ConfirmDelivery", [productId]);
  }

  getProductHistory(role, productId) {
    return this.evaluate(role, "GetProductHistory", [productId]);
  }

  verifyProduct(role, productId) {
    return this.evaluate(role, "VerifyProduct", [productId]);
  }

  healthCheck() {
    return this.verifyProduct("manufacturer", "backend-healthcheck");
  }
}

module.exports = { ProductService };
