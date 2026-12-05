class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

class FabricTransactionError extends Error {
  constructor(transaction, cause) {
    super(`Fabric transaction ${transaction} failed`, { cause });
    this.transaction = transaction;
  }
}

module.exports = { FabricTransactionError, HttpError };
