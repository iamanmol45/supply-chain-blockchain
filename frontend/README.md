# Supply chain frontend

The UI is plain HTML, CSS, and JavaScript. It uses the backend session API for
organization dashboards and read-only product APIs for public verification.
The browser never receives Fabric identities, organization bearer tokens, or
dashboard passwords. Only tracked Product IDs are stored in local storage;
product state and history are fetched from `mychannel`.

## Run in Codespaces

1. Make sure `backend/.env` has a strong dashboard username/password for each
   organization and `SESSION_COOKIE_SECURE=true`. The backend derives the
   Codespaces frontend origin from `CODESPACE_NAME`.
2. In one terminal, start the backend:

   ```bash
   cd /workspaces/supply-chain-blockchain/backend
   npm start
   ```

3. In a second terminal, start the frontend server:

   ```bash
   cd /workspaces/supply-chain-blockchain
   node frontend/server.js
   ```

4. Open the forwarded port 5500 URL. The frontend uses same-origin `/api`
   requests, and its server proxies those requests to the backend on port 3000.
   Keep both forwarded ports private and use HTTPS.

For local HTTP testing, use `http://127.0.0.1:5500` and set
`SESSION_COOKIE_SECURE=false` in `backend/.env`.

## Dashboard behavior

- Manufacturer can register products and transfer records currently owned by
  Org1 to Distributor.
- Distributor can update supported shipment statuses and transfer records
  currently owned by Org2 to Retailer.
- Retailer can inspect incoming products and confirm final delivery for records
  currently owned by Org3.
- Overview metrics and inventory pages are role-specific counts over tracked
  Product IDs. They are not global ledger totals.
- Product details show the current ledger state and the complete history
  returned by Fabric. Activity labels are inferred by comparing consecutive
  state snapshots; the current history API does not expose the submitting MSP.
- Shipment updates use the backend-supported values: `InTransit`, `Delayed`,
  `CustomsHold`, and `OutForDelivery`. `Registered` and `Delivered` are ledger
  lifecycle states.
- All roles can manually track Product IDs; public verification works without
  an organization session.
- The dashboard is a browser-local tracked-ID view, not a complete inventory
  query. The current chaincode does not provide a ledger-wide list transaction.
