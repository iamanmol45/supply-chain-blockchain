# Supply chain backend

This Express API submits real transactions to the `supply-chain` chaincode on
`mychannel`. It uses the Fabric Gateway SDK with separate Org1, Org2, and Org3
client identities. The authenticated server-side role determines which Fabric
identity is used; request bodies cannot select an organization or destination
owner.

## Local setup

Requirements: Node.js 20 or later and the existing Fabric test network with
Org1, Org2, and Org3 joined to `mychannel`.

1. Copy `.env.example` to `.env`.
2. Replace each API-token and dashboard-password placeholder with a distinct
   value generated using `openssl rand -hex 32`.
3. Ensure the three `ORG*_CLIENT_CERT` and `ORG*_CLIENT_KEY` paths point to
   client identities, and the `ORG*_TLS_ROOT_CERT` paths point to the matching
   peer TLS roots. The example uses the existing Codespaces test-network paths.
4. Install and start:

   ```bash
   npm install
   npm start
   ```

The backend does not generate, enroll, or overwrite Fabric identities. Keep
client private keys outside this repository with owner-only permissions. The
development setup uses the test network's `User1` identities; production should
use dedicated application identities with narrowly scoped enrollment and
rotation.

The server listens on `0.0.0.0:3000` by default so Codespaces can forward it.
Keep the forwarded port private. In Codespaces, the backend derives the exact
HTTPS frontend origin from `CODESPACE_NAME`; local development allows only the
exact `localhost:5500` and `127.0.0.1:5500` origins in addition to the configured
frontend origin.

## Authentication and authorization

Dashboard users sign in with environment-configured usernames and high-entropy
passwords. The backend creates an opaque, in-memory session and returns it only
as an `HttpOnly`, `SameSite=Strict` cookie. Unsafe session requests also require
a CSRF token returned at login/session inspection; the frontend keeps that
token in memory only. Set `FRONTEND_ORIGIN` to the exact frontend origin and
`SESSION_COOKIE_SECURE=true` when using HTTPS. Sessions are lost when the
process restarts; production should use a persistent, shared session store.

Trusted server-to-server clients may continue using
`Authorization: Bearer <organization-token>`. The browser does not use or
receive those tokens.

The existing high-entropy bearer tokens remain available for trusted
server-to-server API clients. They are not used by the browser. Each maps to
exactly one Fabric identity:

- Manufacturer token → `Org1MSP`
- Distributor token → `Org2MSP`
- Retailer token → `Org3MSP`

Credentials are compared in constant time and are never logged. Product
read/history/verification routes and `GET /api/health` are public and
read-only; this intentionally exposes ledger product details and history for
authenticity verification. Fabric certificates and private keys are never
returned by the API. See [the frontend setup](../frontend/README.md) for the
Codespaces UI and port-forwarding instructions.

## REST endpoints

| Method | Path | Authorization | Chaincode transaction |
| --- | --- | --- | --- |
| `POST` | `/api/products` | Manufacturer | `RegisterProduct` |
| `GET` | `/api/products/:id` | Any organization | `ReadProduct` |
| `POST` | `/api/products/:id/transfer` | Manufacturer or Distributor | `TransferProduct` |
| `PATCH` | `/api/products/:id/shipment` | Any organization; contract checks current owner | `UpdateShipment` |
| `POST` | `/api/products/:id/delivery` | Retailer | `ConfirmDelivery` |
| `GET` | `/api/products/:id/history` | Any organization | `GetProductHistory` |
| `GET` | `/api/products/:id/verify` | Any organization | `VerifyProduct` |
| `GET` | `/api/health` | Public, read-only | `VerifyProduct` health query |
| `POST` | `/api/auth/session` | Username/password | Creates an HTTP-only session |
| `GET` | `/api/auth/session` | Session cookie | Returns current session role and CSRF token |
| `DELETE` | `/api/auth/session` | Session cookie + CSRF token | Ends the current session |

`POST /api/products` accepts `productId`, `productName`, `description`, and
`manufacturingDate` (`YYYY-MM-DD`). Shipment updates accept `InTransit`,
`Delayed`, `CustomsHold`, or `OutForDelivery`; delivery can only be confirmed
through the retailer-only delivery endpoint.

## Integration test

This test commits real transactions: it registers a new product, transfers it,
updates shipment status, and confirms delivery. Ledger history is immutable;
the test product cannot be cleaned up afterward. By default, the script refuses
to run. Only explicitly opt in when permanent test entries are acceptable:

```bash
ALLOW_LEDGER_MUTATIONS=true npm run test:integration
```

With the network running and `.env` configured, this starts the API on an
ephemeral localhost port and exercises the real chaincode, including session
login, registration, cross-organization reads, both transfers, shipment update,
retailer delivery, history, and verification.

The current chaincode has no transaction to enumerate all products. Dashboards
therefore keep only product IDs in browser storage and fetch every product's
current state and history from Fabric. This is a local tracked-product view,
not a complete ledger-wide inventory query.
