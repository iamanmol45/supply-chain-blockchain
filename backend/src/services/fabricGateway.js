const fs = require("node:fs");
const { createPrivateKey } = require("node:crypto");
const grpc = require("@grpc/grpc-js");
const { connect, hash, signers } = require("@hyperledger/fabric-gateway");

class FabricGatewayService {
  constructor(config) {
    this.config = config;
    this.connections = new Map();
  }

  async connect() {
    for (const organization of this.config.organizations) {
      try {
        const tlsRootCert = fs.readFileSync(organization.tlsRootCertPath);
        const certificate = fs.readFileSync(organization.clientCertPath);
        const privateKey = createPrivateKey(fs.readFileSync(organization.clientKeyPath));
        const client = new grpc.Client(
          organization.endpoint,
          grpc.credentials.createSsl(tlsRootCert),
          { "grpc.ssl_target_name_override": organization.serverName },
        );
        const gateway = connect({
          client,
          identity: {
            mspId: organization.mspId,
            credentials: certificate,
          },
          signer: signers.newPrivateKeySigner(privateKey),
          hash: hash.sha256,
          evaluateOptions: () => ({ deadline: Date.now() + this.config.requestTimeoutMs }),
          endorseOptions: () => ({ deadline: Date.now() + this.config.requestTimeoutMs }),
          submitOptions: () => ({ deadline: Date.now() + this.config.requestTimeoutMs }),
          commitStatusOptions: () => ({ deadline: Date.now() + this.config.requestTimeoutMs }),
        });

        this.connections.set(organization.role, {
          client,
          gateway,
          contract: gateway
            .getNetwork(this.config.channelName)
            .getContract(this.config.chaincodeName),
        });
      } catch (error) {
        throw new Error(
          `Unable to initialize the Fabric identity for ${organization.role}: ${error.message}`,
          { cause: error },
        );
      }
    }
  }

  getContract(role) {
    const connection = this.connections.get(role);
    if (!connection) {
      throw new Error(`Fabric Gateway identity is not initialized for ${role}`);
    }
    return connection.contract;
  }

  async close() {
    for (const connection of this.connections.values()) {
      connection.gateway.close();
      connection.client.close();
    }
    this.connections.clear();
  }
}

module.exports = { FabricGatewayService };
