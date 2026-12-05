const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const ORGANIZATIONS = [
  {
    role: "manufacturer",
    mspId: "Org1MSP",
    prefix: "ORG1",
    defaultEndpoint: "127.0.0.1:7051",
    defaultServerName: "peer0.org1.example.com",
  },
  {
    role: "distributor",
    mspId: "Org2MSP",
    prefix: "ORG2",
    defaultEndpoint: "127.0.0.1:9051",
    defaultServerName: "peer0.org2.example.com",
  },
  {
    role: "retailer",
    mspId: "Org3MSP",
    prefix: "ORG3",
    defaultEndpoint: "127.0.0.1:11051",
    defaultServerName: "peer0.org3.example.com",
  },
];

const DASHBOARD_ROLES = [
  { role: "manufacturer", prefix: "MANUFACTURER" },
  { role: "distributor", prefix: "DISTRIBUTOR" },
  { role: "retailer", prefix: "RETAILER" },
];

function expandHome(value) {
  if (value === "~") return os.homedir();
  if (value.startsWith("~/")) return path.join(os.homedir(), value.slice(2));
  return path.resolve(value);
}

function requiredValue(env, name) {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable ${name}`);
  }
  return value;
}

function loadConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535");
  }

  const tokenVariables = {
    manufacturer: "MANUFACTURER_API_TOKEN",
    distributor: "DISTRIBUTOR_API_TOKEN",
    retailer: "RETAILER_API_TOKEN",
  };
  const apiTokens = {};

  for (const [role, variable] of Object.entries(tokenVariables)) {
    const token = requiredValue(env, variable);
    if (token.length < 32 || /^(replace|change[-_ ]?me)/i.test(token)) {
      throw new Error(`${variable} must be a unique high-entropy token of at least 32 characters`);
    }
    apiTokens[role] = token;
  }

  if (new Set(Object.values(apiTokens)).size !== Object.keys(apiTokens).length) {
    throw new Error("Each organization must use a different API token");
  }

  const dashboardCredentials = DASHBOARD_ROLES.map(({ role, prefix }) => {
    const username = requiredValue(env, `${prefix}_LOGIN_USERNAME`);
    const password = requiredValue(env, `${prefix}_LOGIN_PASSWORD`);
    if (password.length < 32 || /^(replace|change[-_ ]?me)/i.test(password)) {
      throw new Error(`${prefix}_LOGIN_PASSWORD must be a unique high-entropy secret of at least 32 characters`);
    }
    return { role, username, password };
  });

  if (
    new Set(dashboardCredentials.map(({ username }) => username)).size !==
      dashboardCredentials.length ||
    new Set(dashboardCredentials.map(({ password }) => password)).size !==
      dashboardCredentials.length
  ) {
    throw new Error("Dashboard usernames and passwords must be unique");
  }

  const organizations = ORGANIZATIONS.map((organization) => {
    const { prefix } = organization;
    return {
      ...organization,
      endpoint: env[`${prefix}_PEER_ENDPOINT`] || organization.defaultEndpoint,
      serverName: env[`${prefix}_PEER_SERVER_NAME`] || organization.defaultServerName,
      tlsRootCertPath: expandHome(requiredValue(env, `${prefix}_TLS_ROOT_CERT`)),
      clientCertPath: expandHome(requiredValue(env, `${prefix}_CLIENT_CERT`)),
      clientKeyPath: expandHome(requiredValue(env, `${prefix}_CLIENT_KEY`)),
    };
  });

  for (const organization of organizations) {
    for (const [label, filePath] of [
      ["TLS root certificate", organization.tlsRootCertPath],
      ["client certificate", organization.clientCertPath],
      ["client private key", organization.clientKeyPath],
    ]) {
      try {
        fs.accessSync(filePath, fs.constants.R_OK);
      } catch (error) {
        throw new Error(
          `${label} for ${organization.role} is not readable at ${filePath}`,
          { cause: error },
        );
      }
    }
  }

  const requestTimeoutMs = Number(env.FABRIC_REQUEST_TIMEOUT_MS || 20000);
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1000) {
    throw new Error("FABRIC_REQUEST_TIMEOUT_MS must be an integer of at least 1000");
  }

  const sessionTtlMinutes = Number(env.SESSION_TTL_MINUTES || 30);
  if (!Number.isInteger(sessionTtlMinutes) || sessionTtlMinutes < 5 || sessionTtlMinutes > 1440) {
    throw new Error("SESSION_TTL_MINUTES must be an integer from 5 to 1440");
  }

  const sessionCookieSecure = env.SESSION_COOKIE_SECURE === undefined
    ? env.NODE_ENV === "production"
    : env.SESSION_COOKIE_SECURE === "true";
  if (
    env.SESSION_COOKIE_SECURE !== undefined &&
    !["true", "false"].includes(env.SESSION_COOKIE_SECURE)
  ) {
    throw new Error("SESSION_COOKIE_SECURE must be true or false");
  }

  const codespaceName = env.CODESPACE_NAME?.trim();
  const frontendOrigin = codespaceName
    ? `https://${codespaceName}-5500.app.github.dev`
    : requiredValue(env, "FRONTEND_ORIGIN");
  let parsedFrontendOrigin;
  try {
    parsedFrontendOrigin = new URL(frontendOrigin);
  } catch (error) {
    throw new Error("FRONTEND_ORIGIN must be a valid origin URL", { cause: error });
  }
  if (parsedFrontendOrigin.origin !== frontendOrigin) {
    throw new Error("FRONTEND_ORIGIN must not include a path or trailing slash");
  }

  const frontendOrigins = new Set([frontendOrigin]);
  if (env.NODE_ENV !== "production") {
    frontendOrigins.add("http://localhost:5500");
    frontendOrigins.add("http://127.0.0.1:5500");
  }

  return {
    host: env.HOST || "0.0.0.0",
    port,
    apiTokens,
    dashboardCredentials,
    frontendOrigin,
    frontendOrigins: [...frontendOrigins],
    sessionTtlMs: sessionTtlMinutes * 60 * 1000,
    sessionCookieSecure,
    fabric: {
      channelName: env.FABRIC_CHANNEL || "mychannel",
      chaincodeName: env.FABRIC_CHAINCODE || "supply-chain",
      requestTimeoutMs,
      organizations,
    },
  };
}

module.exports = { loadConfig };
