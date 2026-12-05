if (process.env.ALLOW_LEDGER_MUTATIONS !== "true") {
  console.error(
    "Refusing to run: this integration test commits real transactions to Fabric. " +
      "Set ALLOW_LEDGER_MUTATIONS=true only when ledger writes are explicitly intended.",
  );
  process.exit(1);
}

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { startServer } = require("../server");

async function main() {
  const runtime = await startServer({ host: "127.0.0.1", port: 0 });
  const address = runtime.server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const productId = `MVP-${Date.now()}-${randomBytes(4).toString("hex")}`;
  const sessions = {};

  async function login(role) {
    const account = runtime.config.dashboardCredentials.find((entry) => entry.role === role);
    const response = await fetch(`${baseUrl}/api/auth/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: runtime.config.frontendOrigin,
      },
      credentials: "include",
      body: JSON.stringify({ username: account.username, password: account.password }),
    });
    const result = await response.json();
    assert.equal(response.status, 201, JSON.stringify(result));
    assert.equal(result.role, role);
    assert.equal(response.headers.get("access-control-allow-origin"), runtime.config.frontendOrigin);
    assert.equal(response.headers.get("access-control-allow-credentials"), "true");

    const setCookie = response.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Strict/i);
    if (runtime.config.sessionCookieSecure) assert.match(setCookie, /;\s*Secure/i);
    const cookie = setCookie?.split(";", 1)[0];
    assert.ok(cookie?.startsWith("supply_chain_session="));
    const session = { cookie, csrfToken: result.csrfToken };
    const currentResponse = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { cookie, origin: runtime.config.frontendOrigin },
      credentials: "include",
    });
    const current = await currentResponse.json();
    assert.equal(current.authenticated, true);
    assert.equal(current.role, role);
    sessions[role] = session;
    return session;
  }

  async function request(path, { method = "GET", role, body, includeCsrf = true } = {}) {
    const headers = { origin: runtime.config.frontendOrigin };
    if (role) headers.cookie = sessions[role].cookie;
    if (
      role &&
      includeCsrf &&
      !["GET", "HEAD"].includes(method.toUpperCase())
    ) {
      headers["x-csrf-token"] = sessions[role].csrfToken;
    }
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      credentials: "include",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const result = text ? JSON.parse(text) : null;
    return { response, result };
  }

  try {
    const health = await request("/api/health");
    assert.equal(health.response.status, 200);
    assert.equal(health.result.fabric, "connected");
    console.log("PASS GET /api/health");

    const unauthenticated = await request("/api/products", {
      method: "POST",
      body: {
        productId,
        productName: "Unauthenticated registration",
        description: "",
        manufacturingDate: "2026-12-01",
      },
    });
    assert.equal(unauthenticated.response.status, 401);
    console.log("PASS unauthenticated write rejected");

    const invalidLoginResponse = await fetch(`${baseUrl}/api/auth/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: runtime.config.frontendOrigin,
      },
      body: JSON.stringify({ username: "manufacturer", password: "incorrect" }),
    });
    assert.equal(invalidLoginResponse.status, 401);
    console.log("PASS invalid dashboard credentials rejected");

    const preflight = await fetch(`${baseUrl}/api/products/example/transfer`, {
      method: "OPTIONS",
      headers: {
        origin: runtime.config.frontendOrigin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type,x-csrf-token",
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), runtime.config.frontendOrigin);
    assert.equal(preflight.headers.get("access-control-allow-credentials"), "true");
    console.log("PASS credentialed frontend CORS preflight");

    const manufacturerSession = await login("manufacturer");
    await login("distributor");
    await login("retailer");
    console.log("PASS secure organization sessions");

    const missingCsrf = await request("/api/products", {
      method: "POST",
      role: "manufacturer",
      includeCsrf: false,
      body: {
        productId,
        productName: "CSRF check",
        description: "",
        manufacturingDate: "2026-12-01",
      },
    });
    assert.equal(missingCsrf.response.status, 403);
    console.log("PASS session writes require CSRF token");

    const wrongOrganization = await request("/api/products", {
      method: "POST",
      role: "distributor",
      body: {
        productId,
        productName: "API authorization check",
        description: "Must not be registered by Org2",
        manufacturingDate: "2026-12-01",
      },
    });
    assert.equal(wrongOrganization.response.status, 403);
    console.log("PASS organization authorization");

    const suppliedOrganization = await request("/api/products", {
      method: "POST",
      role: "manufacturer",
      body: {
        productId,
        productName: "API validation check",
        description: "Client-supplied org must be rejected",
        manufacturingDate: "2026-12-01",
        manufacturer: "Org3MSP",
      },
    });
    assert.equal(suppliedOrganization.response.status, 400);
    console.log("PASS client cannot supply organization identity");

    const registration = await request("/api/products", {
      method: "POST",
      role: "manufacturer",
      body: {
        productId,
        productName: "Integration Test Coffee",
        description: "Real Fabric Gateway integration lifecycle",
        manufacturingDate: "2026-12-01",
      },
    });
    assert.equal(registration.response.status, 201, JSON.stringify(registration.result));
    assert.equal(registration.result.CurrentOwner, "Org1MSP");
    console.log("PASS POST /api/products -> RegisterProduct");

    const duplicateRegistration = await request("/api/products", {
      method: "POST",
      role: "manufacturer",
      body: {
        productId,
        productName: "Integration Test Coffee",
        description: "Duplicate ID must be rejected",
        manufacturingDate: "2026-12-01",
      },
    });
    assert.equal(duplicateRegistration.response.status, 409);
    console.log("PASS duplicate registration is rejected");

    const read = await request(`/api/products/${productId}`);
    assert.equal(read.response.status, 200);
    assert.equal(read.result.ProductID, productId);
    console.log("PASS GET /api/products/:id -> ReadProduct");

    const firstTransfer = await request(`/api/products/${productId}/transfer`, {
      method: "POST",
      role: "manufacturer",
    });
    assert.equal(firstTransfer.response.status, 200);
    assert.equal(firstTransfer.result.CurrentOwner, "Org2MSP");
    console.log("PASS Manufacturer-to-Distributor TransferProduct");

    const wrongOwnerUpdate = await request(`/api/products/${productId}/shipment`, {
      method: "PATCH",
      role: "manufacturer",
      body: { shipmentStatus: "Delayed" },
    });
    assert.equal(wrongOwnerUpdate.response.status, 403);
    console.log("PASS chaincode rejects shipment update by former owner");

    const invalidShipment = await request(`/api/products/${productId}/shipment`, {
      method: "PATCH",
      role: "distributor",
      body: { shipmentStatus: "Delivered" },
    });
    assert.equal(invalidShipment.response.status, 400);
    console.log("PASS shipment status validation");

    const shipment = await request(`/api/products/${productId}/shipment`, {
      method: "PATCH",
      role: "distributor",
      body: { shipmentStatus: "Delayed" },
    });
    assert.equal(shipment.response.status, 200);
    assert.equal(shipment.result.ShipmentStatus, "Delayed");
    console.log("PASS PATCH /api/products/:id/shipment -> UpdateShipment");

    const secondTransfer = await request(`/api/products/${productId}/transfer`, {
      method: "POST",
      role: "distributor",
    });
    assert.equal(secondTransfer.response.status, 200);
    assert.equal(secondTransfer.result.CurrentOwner, "Org3MSP");
    console.log("PASS Distributor-to-Retailer TransferProduct");

    const delivery = await request(`/api/products/${productId}/delivery`, {
      method: "POST",
      role: "retailer",
    });
    assert.equal(delivery.response.status, 200);
    assert.equal(delivery.result.IsDelivered, true);
    assert.equal(delivery.result.ShipmentStatus, "Delivered");
    console.log("PASS POST /api/products/:id/delivery -> ConfirmDelivery");

    const history = await request(`/api/products/${productId}/history`);
    assert.equal(history.response.status, 200);
    assert.equal(history.result.length, 5);
    console.log("PASS GET /api/products/:id/history -> five ledger records");

    const verification = await request(`/api/products/${productId}/verify`);
    assert.equal(verification.response.status, 200);
    assert.equal(verification.result.Exists, true);
    assert.equal(verification.result.CurrentOwner, "Org3MSP");
    assert.equal(verification.result.ShipmentStatus, "Delivered");
    console.log("PASS GET /api/products/:id/verify -> VerifyProduct");

    const logout = await request("/api/auth/session", {
      method: "DELETE",
      role: "manufacturer",
    });
    assert.equal(logout.response.status, 204);
    const afterLogout = await fetch(`${baseUrl}/api/auth/session`, {
      headers: {
        cookie: manufacturerSession.cookie,
        origin: runtime.config.frontendOrigin,
      },
    });
    assert.equal((await afterLogout.json()).authenticated, false);
    console.log("PASS session logout");

    console.log(`PASS complete lifecycle productId=${productId}`);
  } finally {
    await runtime.close();
  }
}

main().catch((error) => {
  console.error("Integration smoke test failed:", error.message);
  process.exitCode = 1;
});
