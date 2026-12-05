function createHealthController(productService, fabricConfig) {
  return async function health(req, res) {
    await productService.healthCheck();
    return res.json({
      status: "ok",
      fabric: "connected",
      channel: fabricConfig.channelName,
      chaincode: fabricConfig.chaincodeName,
    });
  };
}

module.exports = { createHealthController };
