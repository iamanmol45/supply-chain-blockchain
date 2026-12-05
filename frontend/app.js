(() => {
  "use strict";

  const API_BASE_URL = window.SUPPLY_CHAIN_CONFIG?.apiBaseUrl;
  const STORAGE_KEY = "traceledger.trackedProductIds.v1";
  const PRODUCT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  const organizations = {
    manufacturer: { label: "Manufacturer", mspId: "Org1MSP" },
    distributor: { label: "Distributor", mspId: "Org2MSP" },
    retailer: { label: "Retailer", mspId: "Org3MSP" },
  };
  const organizationLabels = {
    Org1MSP: "Manufacturer",
    Org2MSP: "Distributor",
    Org3MSP: "Retailer",
  };
  const shipmentLabels = {
    Registered: "Registered",
    InTransit: "In transit",
    Delayed: "Delayed",
    CustomsHold: "Customs hold",
    OutForDelivery: "Out for delivery",
    Delivered: "Delivered",
  };
  const inProgressStatuses = new Set(["InTransit", "Delayed", "CustomsHold", "OutForDelivery"]);

  const state = {
    session: null,
    activeView: "login",
    previousView: "products",
    products: [],
    productErrors: [],
    historyItems: [],
    historyErrors: [],
    historyByTxId: new Map(),
    historyLoading: false,
    productsLoading: false,
    selectedProduct: null,
    selectedHistory: [],
    shipmentFilter: "all",
    historyFilter: "all",
    historySearch: "",
    storageWarningShown: false,
  };

  const element = (selector) => document.querySelector(selector);
  const loginScreen = element("#login-screen");
  const appShell = element("#app-shell");
  const confirmDialog = element("#confirm-dialog");
  let pendingConfirmation = null;

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  }

  function setNotice(message, type = "info") {
    const notice = element("#global-notice");
    notice.textContent = message;
    notice.className = `global-notice global-notice--${type}`;
    notice.hidden = !message;
  }

  function clearNotice() {
    setNotice("");
  }

  function showToast(message, type = "success") {
    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.setAttribute("role", type === "error" ? "alert" : "status");
    toast.textContent = message;
    element("#toast-region").append(toast);
    window.setTimeout(() => toast.remove(), 4800);
  }

  function displayError(error) {
    if (error.status === 401) return "Your session has expired. Sign in again to continue.";
    if (error.status === 403) return "Your organization is not permitted to perform this action.";
    if (error.status === 404) return "The product or API route was not found.";
    return error.message || "The request could not be completed.";
  }

  async function api(path, options = {}) {
    if (!API_BASE_URL) throw new Error("The frontend API address is not configured.");
    const method = (options.method || "GET").toUpperCase();
    const url = `${API_BASE_URL}${path}`;
    const headers = new Headers(options.headers || {});
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    if (state.session?.csrfToken && !["GET", "HEAD", "OPTIONS"].includes(method)) {
      headers.set("X-CSRF-Token", state.session.csrfToken);
    }

    let response;
    try {
      response = await fetch(url, {
        ...options,
        method,
        headers,
        credentials: "include",
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch {
      throw new Error(`Could not reach ${method} ${url}. Check that the frontend proxy and backend are running.`);
    }

    const responseText = await response.text();
    let result = null;
    if (responseText) {
      try {
        result = JSON.parse(responseText);
      } catch {
        throw new Error("The service returned a response that could not be read.");
      }
    }
    if (!response.ok) {
      const error = new Error(result?.message || `Request failed with status ${response.status}`);
      error.status = response.status;
      error.code = result?.error;
      if (response.status === 401 && state.session && path !== "/auth/session") {
        state.session = null;
        state.activeView = "login";
        renderShell();
      }
      throw error;
    }
    return result;
  }

  function trackedIds() {
    try {
      const stored = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
      if (!Array.isArray(stored)) return [];
      return [...new Set(stored.filter((id) => typeof id === "string" && PRODUCT_ID_PATTERN.test(id)))];
    } catch {
      if (!state.storageWarningShown) {
        state.storageWarningShown = true;
        setNotice("Browser storage is unavailable. You can still search products, but tracked IDs cannot be saved.", "warning");
      }
      return [];
    }
  }

  function saveTrackedId(productId) {
    const id = String(productId || "").trim();
    if (!PRODUCT_ID_PATTERN.test(id)) throw new Error("Enter a valid Product ID.");
    const ids = trackedIds();
    if (ids.includes(id)) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids, id]));
    } catch {
      if (!state.storageWarningShown) {
        state.storageWarningShown = true;
        setNotice("The ledger record is available, but this browser could not save its Product ID.", "warning");
      }
    }
  }

  function ownerLabel(mspId) {
    return organizationLabels[mspId] || (mspId ? String(mspId) : "Not assigned");
  }

  function shipmentLabel(status) {
    return shipmentLabels[status] || (status ? String(status) : "Unknown");
  }

  function shipmentClass(status) {
    return `status--${String(status || "").toLowerCase().replace(/[^a-z]/g, "")}`;
  }

  function formatDate(value, includeTime = false) {
    if (!value) return "—";
    let date;
    if (typeof value === "object" && value !== null) {
      const seconds = Number(value.seconds ?? value.Seconds);
      const nanos = Number(value.nanos ?? value.Nanos ?? 0);
      date = new Date(seconds * 1000 + nanos / 1e6);
    } else {
      date = new Date(value);
    }
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(undefined, includeTime
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "medium", timeZone: "UTC" }).format(date);
  }

  function timestampValue(value) {
    if (typeof value === "object" && value !== null) {
      const seconds = Number(value.seconds ?? value.Seconds);
      const nanos = Number(value.nanos ?? value.Nanos ?? 0);
      return Number.isFinite(seconds) ? seconds * 1000 + nanos / 1e6 : 0;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function readHistory(productId, history) {
    const ordered = (Array.isArray(history) ? history : [])
      .map((entry, index) => ({ entry, index }))
      .sort((left, right) =>
        timestampValue(left.entry.Timestamp) - timestampValue(right.entry.Timestamp) ||
        left.index - right.index,
      );
    let previousProduct = null;
    return ordered.map(({ entry }) => {
      const product = entry.Product && typeof entry.Product === "object" ? entry.Product : {};
      let activity = "Ledger state update";
      if (entry.IsDelete) {
        activity = "Record deleted";
      } else if (!previousProduct) {
        activity = "Product registered";
      } else if (product.IsDelivered && !previousProduct.IsDelivered) {
        activity = "Delivery confirmation";
      } else if (product.CurrentOwner !== previousProduct.CurrentOwner) {
        activity = "Ownership transfer";
      } else if (product.ShipmentStatus !== previousProduct.ShipmentStatus) {
        activity = "Shipment update";
      }
      previousProduct = product;
      const item = {
        txId: String(entry.TxID || ""),
        productId: String(product.ProductID || productId),
        timestamp: entry.Timestamp,
        activity,
        owner: product.CurrentOwner || "",
        shipmentStatus: product.ShipmentStatus || "",
        productName: product.ProductName || "",
        isDelete: Boolean(entry.IsDelete),
      };
      if (item.txId) state.historyByTxId.set(item.txId, item);
      return item;
    });
  }

  function renderShell() {
    const authenticated = Boolean(state.session && organizations[state.session.role]);
    const publicOnly = !authenticated && state.activeView === "verification";
    loginScreen.hidden = authenticated || publicOnly;
    appShell.hidden = !authenticated && !publicOnly;
    document.querySelectorAll("[data-auth-only]").forEach((item) => {
      item.hidden = !authenticated;
    });
    element("#sidebar-label").textContent = authenticated ? "WORKSPACE" : "PUBLIC ACCESS";
    element("#sidebar-account").hidden = !authenticated;
    element("#sidebar-signin").hidden = authenticated;
    element("#profile-menu").hidden = !authenticated;
    element("#topbar-signin").hidden = authenticated;
    const navigationLabels = {
      manufacturer: ["Products", "Shipment progress"],
      distributor: ["Received products", "Shipment management"],
      retailer: ["Incoming inventory", "Deliveries"],
    };
    const labels = navigationLabels[state.session?.role] || ["Products", "Shipments"];
    element("#nav-products-label").textContent = labels[0];
    element("#nav-shipments-label").textContent = labels[1];
    if (authenticated) {
      const organization = organizations[state.session.role].label;
      element("#account-avatar").textContent = organization.slice(0, 1);
      element("#account-org").textContent = organization;
      element("#account-role").textContent = `${organization} member`;
      element("#profile-avatar").textContent = organization.slice(0, 1);
      element("#profile-org").textContent = organization;
      element("#profile-role").textContent = "Organization workspace";
      element("#popover-org").textContent = organization;
      element("#popover-role").textContent = `${organization} session`;
    }
    renderViewVisibility();
  }

  const pageTitles = {
    overview: "Overview",
    products: "Products",
    shipments: "Shipments",
    history: "Blockchain history",
    verification: "Product verification",
    detail: "Product details",
  };

  function renderViewVisibility() {
    const page = state.activeView === "login" ? "overview" : state.activeView;
    document.querySelectorAll(".page-view").forEach((view) => {
      view.hidden = view.dataset.page !== page;
    });
    element("#page-title").textContent = page === "products" && state.session?.role === "distributor"
      ? "Received products"
      : page === "products" && state.session?.role === "retailer"
        ? "Incoming inventory"
        : page === "shipments" && state.session?.role === "retailer"
          ? "Deliveries"
          : pageTitles[page] || "SupplyChain Ledger";
    document.querySelectorAll(".nav-item[data-view]").forEach((item) => {
      const activeView = page === "detail" ? "products" : page;
      item.classList.toggle("is-active", item.dataset.view === activeView);
      item.setAttribute("aria-current", item.dataset.view === activeView ? "page" : "false");
    });
    element("#register-card").hidden = !state.session || state.session.role !== "manufacturer";
    element("#overview-register").hidden = !state.session || state.session.role !== "manufacturer";
    element("#profile-popover").hidden = true;
    element("#profile-trigger").setAttribute("aria-expanded", "false");
  }

  function navigate(view) {
    if (view !== "verification" && view !== "detail" && !state.session) {
      state.activeView = "login";
      renderShell();
      return;
    }
    if (view === "detail") state.previousView = state.activeView === "detail" ? state.previousView : state.activeView;
    state.activeView = view;
    closeMobileNavigation();
    renderShell();
    clearNotice();

    if (view === "overview" || view === "products" || view === "shipments") {
      void refreshWorkspace({ withHistory: view === "overview" });
    } else if (view === "history") {
      void refreshWorkspace({ withHistory: true });
    }
  }

  function closeMobileNavigation() {
    element("#sidebar").classList.remove("is-open");
    element("#sidebar-scrim").classList.remove("is-visible");
    element("#mobile-menu-button").setAttribute("aria-expanded", "false");
  }

  async function checkNetwork() {
    const label = element("#network-label");
    const indicator = element("#network-indicator");
    try {
      const result = await api("/health");
      const connected = result?.fabric === "connected";
      label.textContent = connected ? "Fabric connected" : "Fabric unavailable";
      indicator.className = `network-indicator ${connected ? "is-online" : "is-offline"}`;
    } catch {
      label.textContent = "Backend unavailable";
      indicator.className = "network-indicator is-offline";
    }
  }

  async function restoreSession() {
    try {
      const result = await api("/auth/session");
      if (result?.authenticated && organizations[result.role] && result.csrfToken) {
        state.session = { role: result.role, csrfToken: result.csrfToken };
        state.activeView = "overview";
      } else if (state.activeView === "login") {
        state.session = null;
      }
    } catch (error) {
      if (state.activeView === "login") {
        element("#login-error").textContent = error.message;
        element("#login-error").hidden = false;
      }
    }
    renderShell();
    if (state.session) await refreshWorkspace({ withHistory: true });
  }

  async function refreshWorkspace({ withHistory = false } = {}) {
    const ids = trackedIds();
    state.productsLoading = true;
    renderCurrentData();
    const results = await Promise.all(ids.map(async (productId) => {
      try {
        return { product: await api(`/products/${encodeURIComponent(productId)}`) };
      } catch (error) {
        return { productId, error };
      }
    }));
    state.products = results.filter((result) => result.product).map(({ product }) => product);
    state.productErrors = results.filter((result) => result.error);
    state.productsLoading = false;
    renderCurrentData();

    if (withHistory && state.session) await refreshHistories();
    if (state.productErrors.length && state.productErrors.some(({ error }) => error.status !== 404)) {
      setNotice("One or more tracked products could not be refreshed. Check the service and retry.", "warning");
    }
  }

  async function refreshHistories() {
    state.historyLoading = true;
    state.historyByTxId = new Map();
    renderCurrentData();
    const results = await Promise.all(state.products.map(async (product) => {
      try {
        const history = await api(`/products/${encodeURIComponent(product.ProductID)}/history`);
        return { productId: product.ProductID, history };
      } catch (error) {
        return { productId: product.ProductID, error };
      }
    }));
    state.historyItems = results
      .filter((result) => result.history)
      .flatMap(({ productId, history }) => readHistory(productId, history))
      .sort((left, right) => timestampValue(right.timestamp) - timestampValue(left.timestamp));
    state.historyErrors = results.filter((result) => result.error);
    state.historyLoading = false;
    renderCurrentData();
  }

  function getMetrics() {
    const products = state.products;
    const totalTracked = trackedIds().length;
    const counts = (predicate) => products.filter(predicate).length;
    const statusIsActive = (product) => inProgressStatuses.has(product.ShipmentStatus) && !product.IsDelivered;

    if (state.session?.role === "manufacturer") {
      return [
        ["Products registered", counts((product) => product.Manufacturer === "Org1MSP"), "Tracked ledger records"],
        ["Products transferred", counts((product) => product.Distributor === "Org2MSP" || product.Retailer === "Org3MSP"), "Assigned beyond Manufacturer"],
        ["Products in transit", counts(statusIsActive), "Active shipment statuses"],
        ["Delivered products", counts((product) => product.IsDelivered), "Retailer confirmations"],
      ];
    }
    if (state.session?.role === "distributor") {
      return [
        ["Products received", counts((product) => product.Distributor === "Org2MSP"), "Assigned to Distributor"],
        ["In transit", counts(statusIsActive), "Active shipment statuses"],
        ["Delayed", counts((product) => product.ShipmentStatus === "Delayed"), "Current ledger status"],
        ["Transferred to Retailer", counts((product) => product.Retailer === "Org3MSP"), "Assigned to Retailer"],
      ];
    }
    return [
      ["Products received", counts((product) => product.Retailer === "Org3MSP" || product.CurrentOwner === "Org3MSP"), "Assigned to Retailer"],
      ["Awaiting confirmation", counts((product) => product.Retailer === "Org3MSP" && !product.IsDelivered), "Not yet marked delivered"],
      ["Delivered", counts((product) => product.IsDelivered), "Confirmed on the ledger"],
      ["Tracked Product IDs", products.length, `of ${totalTracked} saved IDs`],
    ];
  }

  function roleProducts() {
    if (state.session?.role === "manufacturer") {
      return state.products.filter((product) => product.Manufacturer === "Org1MSP");
    }
    if (state.session?.role === "distributor") {
      return state.products.filter((product) =>
        product.Distributor === "Org2MSP" || product.CurrentOwner === "Org2MSP",
      );
    }
    if (state.session?.role === "retailer") {
      return state.products.filter((product) =>
        product.Retailer === "Org3MSP" || product.CurrentOwner === "Org3MSP",
      );
    }
    return state.products;
  }

  function renderMetricCards() {
    const metrics = getMetrics();
    const icons = ["▤", "⇄", "◷", "✓"];
    const tones = ["blue", "violet", "amber", "green"];
    element("#metric-grid").innerHTML = metrics.map(([label, count, note], index) => `
      <article class="metric-card">
        <span class="metric-icon metric-icon--${tones[index]}" aria-hidden="true">${icons[index]}</span>
        <div><span class="metric-label">${escapeHtml(label)}</span><strong>${state.productsLoading ? '<span class="skeleton skeleton-number"></span>' : count}</strong><small>${escapeHtml(note)} · tracked IDs only</small></div>
      </article>
    `).join("");
  }

  function productRows(products, errors = []) {
    if (state.productsLoading) {
      return '<tr><td colspan="6"><div class="table-loading"><span class="spinner" aria-hidden="true"></span>Reading tracked products from Fabric…</div></td></tr>';
    }
    const rows = products.map((product) => `
      <tr>
        <td><span class="product-name-cell"><span class="product-avatar">${escapeHtml((product.ProductName || "P").slice(0, 1).toUpperCase())}</span><strong>${escapeHtml(product.ProductName || "Unnamed product")}</strong></span></td>
        <td><code>${escapeHtml(product.ProductID)}</code></td>
        <td>${escapeHtml(ownerLabel(product.CurrentOwner))}</td>
        <td><span class="status-pill ${shipmentClass(product.ShipmentStatus)}">${escapeHtml(shipmentLabel(product.ShipmentStatus))}</span></td>
        <td>${escapeHtml(formatDate(product.UpdatedAt, true))}</td>
        <td><button class="table-link" type="button" data-open-product="${escapeHtml(product.ProductID)}">View product <span aria-hidden="true">→</span></button></td>
      </tr>
    `);
    const failedRows = errors.map(({ productId, error }) => `
      <tr class="row-error"><td>Unavailable</td><td><code>${escapeHtml(productId)}</code></td><td colspan="3">${escapeHtml(error.status === 404 ? "Not found on the ledger" : displayError(error))}</td><td><button class="table-link" type="button" data-remove-product="${escapeHtml(productId)}">Remove ID</button></td></tr>
    `);
    if (rows.length === 0 && failedRows.length === 0) {
      return '<tr><td colspan="6"><div class="empty-state"><span class="empty-icon" aria-hidden="true">▤</span><strong>No tracked products yet</strong><span>Enter a Product ID to fetch its live state from the ledger.</span></div></td></tr>';
    }
    return [...rows, ...failedRows].join("");
  }

  function renderOverview() {
    const organization = state.session && organizations[state.session.role];
    element("#overview-eyebrow").textContent = organization ? `${organization.label.toUpperCase()} WORKSPACE` : "PUBLIC LOOKUP";
    element("#overview-title").textContent = organization ? `${organization.label} overview` : "Supply chain overview";
    element("#overview-subtitle").textContent = organization
      ? "Live ledger records for Product IDs tracked in this browser."
      : "Sign in to manage products, or use public verification to inspect a product.";
    renderMetricCards();

    const role = state.session?.role;
    element("#recent-products-title").textContent = role === "manufacturer"
      ? "Recently registered products"
      : role === "distributor"
        ? "Products in your supply chain"
        : "Incoming and delivered products";
    const relevantProducts = roleProducts();
    const recent = [...relevantProducts]
      .sort((left, right) => timestampValue(
        role === "manufacturer" ? right.CreatedAt : right.UpdatedAt,
      ) - timestampValue(role === "manufacturer" ? left.CreatedAt : left.UpdatedAt))
      .slice(0, 5);
    element("#recent-products").innerHTML = state.productsLoading
      ? '<div class="loading-inline"><span class="spinner" aria-hidden="true"></span>Refreshing ledger records…</div>'
      : recent.length
        ? recent.map((product) => `
          <button class="compact-product" type="button" data-open-product="${escapeHtml(product.ProductID)}">
            <span class="product-avatar">${escapeHtml((product.ProductName || "P").slice(0, 1).toUpperCase())}</span>
            <span class="compact-product-copy"><strong>${escapeHtml(product.ProductName || "Unnamed product")}</strong><small>${escapeHtml(product.ProductID)} · ${escapeHtml(ownerLabel(product.CurrentOwner))}</small></span>
            <span class="status-pill ${shipmentClass(product.ShipmentStatus)}">${escapeHtml(shipmentLabel(product.ShipmentStatus))}</span>
            <span class="compact-arrow" aria-hidden="true">→</span>
          </button>
        `).join("")
        : '<div class="empty-state empty-state--compact"><strong>No product records to show</strong><span>Track an existing Product ID to load its ledger state.</span></div>';

    const activities = state.historyItems.slice(0, 5);
    element("#recent-activity").innerHTML = state.historyLoading
      ? '<div class="loading-inline"><span class="spinner" aria-hidden="true"></span>Reading committed history…</div>'
      : activities.length
        ? activities.map((item) => activityMarkup(item)).join("")
        : '<div class="empty-state empty-state--compact"><strong>No history loaded</strong><span>Tracked products’ Fabric transactions will appear here.</span></div>';
  }

  function activityMarkup(item) {
    return `<button class="activity-row" type="button" data-open-tx="${escapeHtml(item.txId)}">
      <span class="activity-dot" aria-hidden="true"></span>
      <span class="activity-copy"><strong>${escapeHtml(item.activity)}</strong><small>${escapeHtml(item.productId)} · owner after transaction: ${escapeHtml(ownerLabel(item.owner))}</small></span>
      <span class="activity-time">${escapeHtml(formatDate(item.timestamp, true))}</span>
    </button>`;
  }

  function renderProducts() {
    element("#products-count").textContent = `${trackedIds().length} tracked ${trackedIds().length === 1 ? "ID" : "IDs"}`;
    element("#products-table").innerHTML = productRows(roleProducts(), state.productErrors);
  }

  function renderShipments() {
    const relevantProducts = roleProducts();
    const shipments = relevantProducts.filter((product) =>
      state.shipmentFilter === "all" || product.ShipmentStatus === state.shipmentFilter,
    );
    const summary = [
      ["Tracked", relevantProducts.length],
      ["In transit", relevantProducts.filter((product) => statusIsInProgress(product.ShipmentStatus) && !product.IsDelivered).length],
      ["Delayed", relevantProducts.filter((product) => product.ShipmentStatus === "Delayed").length],
      ["Delivered", relevantProducts.filter((product) => product.IsDelivered).length],
    ];
    element("#shipment-summary").innerHTML = summary.map(([label, value], index) => `
      <article class="shipment-stat"><span class="shipment-stat-icon shipment-stat-icon--${["blue", "amber", "warning", "green"][index]}" aria-hidden="true">${["▤", "⇢", "!", "✓"][index]}</span><span>${escapeHtml(label)}</span><strong>${state.productsLoading ? "—" : value}</strong><small>tracked records</small></article>
    `).join("");
    element("#shipments-table").innerHTML = state.productsLoading
      ? '<tr><td colspan="6"><div class="table-loading"><span class="spinner" aria-hidden="true"></span>Loading shipment state…</div></td></tr>'
      : shipments.length
        ? productRows(shipments)
        : '<tr><td colspan="6"><div class="empty-state"><strong>No shipments match this view</strong><span>Track a Product ID to view its current shipment status.</span></div></td></tr>';
  }

  function statusIsInProgress(status) {
    return inProgressStatuses.has(status);
  }

  function renderHistory() {
    const search = state.historySearch.trim().toLowerCase();
    const items = state.historyItems.filter((item) => {
      if (state.historyFilter !== "all" && item.activity !== state.historyFilter) return false;
      return !search || [item.productId, item.txId, item.activity, ownerLabel(item.owner)]
        .some((value) => String(value).toLowerCase().includes(search));
    });
    element("#history-table").innerHTML = state.historyLoading
      ? '<tr><td colspan="6"><div class="table-loading"><span class="spinner" aria-hidden="true"></span>Reading Fabric history…</div></td></tr>'
      : items.length
        ? items.map((item) => `
          <tr>
            <td><code class="tx-id">${escapeHtml(item.txId || "Unavailable")}</code></td>
            <td><button class="table-link table-link--plain" type="button" data-open-product="${escapeHtml(item.productId)}">${escapeHtml(item.productId)}</button></td>
            <td><span class="activity-type">${escapeHtml(item.activity)}</span></td>
            <td>${escapeHtml(ownerLabel(item.owner))}</td>
            <td>${escapeHtml(formatDate(item.timestamp, true))}</td>
            <td><button class="table-link" type="button" data-open-tx="${escapeHtml(item.txId)}">Details</button></td>
          </tr>
        `).join("")
        : '<tr><td colspan="6"><div class="empty-state"><strong>No matching transactions</strong><span>History is available for Product IDs tracked in this browser.</span></div></td></tr>';
  }

  function renderCurrentData() {
    renderOverview();
    renderProducts();
    renderShipments();
    renderHistory();
  }

  function journeyMarkup(product) {
    const stages = [
      {
        name: "Manufacturer",
        organization: ownerLabel(product.Manufacturer),
        complete: Boolean(product.Manufacturer),
        detail: product.Manufacturer ? "Product registered" : "Not recorded on ledger",
      },
      {
        name: "Distributor",
        organization: ownerLabel(product.Distributor),
        complete: Boolean(product.Distributor),
        detail: product.Distributor ? "Custody assigned" : "Awaiting handoff",
      },
      {
        name: "Shipment",
        organization: shipmentLabel(product.ShipmentStatus),
        complete: Boolean(product.ShipmentStatus && product.ShipmentStatus !== "Registered"),
        detail: product.ShipmentStatus && product.ShipmentStatus !== "Registered"
          ? "Status recorded on ledger"
          : "No shipment update recorded",
      },
      {
        name: "Retailer",
        organization: ownerLabel(product.Retailer),
        complete: Boolean(product.Retailer),
        detail: product.IsDelivered ? "Delivery confirmed" : product.Retailer ? "Receipt pending" : "Awaiting handoff",
      },
    ];
    return `<div class="journey-track">${stages.map((stage, index) => `
      <div class="journey-stage ${stage.complete ? "is-complete" : ""}">
        <span class="journey-number">${stage.complete ? "✓" : index + 1}</span>
        <span class="journey-copy"><strong>${escapeHtml(stage.name)}</strong><small>${escapeHtml(stage.detail)}</small><em>${escapeHtml(stage.organization)}</em></span>
      </div>${index < stages.length - 1 ? '<span class="journey-connector" aria-hidden="true"></span>' : ""}
    `).join("")}</div>`;
  }

  function timelineMarkup(history) {
    const entries = readHistory(state.selectedProduct?.ProductID || "", history);
    if (!entries.length) return '<div class="empty-state empty-state--compact"><strong>No history entries returned</strong><span>The backend did not return committed history for this product.</span></div>';
    return `<ol class="ledger-timeline">${entries.map((item) => `
      <li class="ledger-event">
        <span class="timeline-marker" aria-hidden="true"></span>
        <button class="timeline-event-button" type="button" data-open-tx="${escapeHtml(item.txId)}">
          <span class="timeline-event-top"><strong>${escapeHtml(item.activity)}</strong><time>${escapeHtml(formatDate(item.timestamp, true))}</time></span>
          <span class="timeline-event-meta">Owner after transaction: ${escapeHtml(ownerLabel(item.owner))}${item.shipmentStatus ? ` · ${escapeHtml(shipmentLabel(item.shipmentStatus))}` : ""}</span>
          <code>${escapeHtml(item.txId || "Transaction ID not returned")}</code>
        </button>
      </li>
    `).join("")}</ol>`;
  }

  function productActionsMarkup(product) {
    if (!state.session) return '<p class="muted-copy">Sign in to an organization account to submit an authorized ledger transaction.</p>';
    if (product.IsDelivered) return '<p class="muted-copy">The ledger marks this product as delivered. No further custody action is available.</p>';
    if (state.session.role === "manufacturer" && product.CurrentOwner === "Org1MSP") {
      return '<button class="button button--primary" type="button" data-ledger-action="transfer">Transfer to Distributor <span aria-hidden="true">→</span></button>';
    }
    if (state.session.role === "distributor" && product.CurrentOwner === "Org2MSP") {
      return `<form class="shipment-update-form" id="shipment-update-form">
        <label for="shipment-status">Update shipment status</label>
        <div class="shipment-update-controls"><select id="shipment-status" name="shipmentStatus" required><option value="InTransit">In transit</option><option value="Delayed">Delayed</option><option value="CustomsHold">Customs hold</option><option value="OutForDelivery">Out for delivery</option></select><button class="button button--secondary" type="submit">Update status</button></div>
      </form>
      <button class="button button--primary" type="button" data-ledger-action="transfer">Transfer to Retailer <span aria-hidden="true">→</span></button>`;
    }
    if (state.session.role === "retailer" && product.CurrentOwner === "Org3MSP") {
      return '<button class="button button--primary" type="button" data-ledger-action="delivery">Confirm final delivery <span aria-hidden="true">✓</span></button>';
    }
    return `<p class="muted-copy">No action is available for ${escapeHtml(organizations[state.session.role].label)} while this product is held by ${escapeHtml(ownerLabel(product.CurrentOwner))}.</p>`;
  }

  function productDetailsMarkup(product) {
    const details = [
      ["Product ID", product.ProductID],
      ["Product name", product.ProductName],
      ["Description", product.Description || "—"],
      ["Manufacturing date", formatDate(product.ManufacturingDate)],
      ["Manufacturer", ownerLabel(product.Manufacturer)],
      ["Distributor", ownerLabel(product.Distributor)],
      ["Retailer", ownerLabel(product.Retailer)],
      ["Current owner", ownerLabel(product.CurrentOwner)],
      ["Shipment status", shipmentLabel(product.ShipmentStatus)],
      ["Delivery confirmed", product.IsDelivered ? "Yes" : "No"],
      ["Registered", formatDate(product.CreatedAt, true)],
      ["Last updated", formatDate(product.UpdatedAt, true)],
    ];
    return `<dl class="product-detail-grid">${details.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>`;
  }

  function renderProductDetail(product, history) {
    state.selectedProduct = product;
    state.selectedHistory = history;
    const content = element("#product-detail-content");
    content.innerHTML = `
      <div class="detail-heading">
        <div><p class="eyebrow">LIVE FABRIC RECORD</p><h1>${escapeHtml(product.ProductName || "Product details")}</h1><code>${escapeHtml(product.ProductID)}</code></div>
        <span class="status-pill ${shipmentClass(product.ShipmentStatus)}">${escapeHtml(shipmentLabel(product.ShipmentStatus))}</span>
      </div>
      <section class="panel journey-panel"><div class="panel-heading"><div><p class="eyebrow">CUSTODY JOURNEY</p><h2>Manufacturer <span>→</span> Distributor <span>→</span> Shipment <span>→</span> Retailer</h2></div><span class="record-source">Derived from current ledger state</span></div>${journeyMarkup(product)}</section>
      <div class="detail-columns">
        <section class="panel detail-panel"><div class="panel-heading"><div><p class="eyebrow">PRODUCT RECORD</p><h2>Product details</h2></div></div>${productDetailsMarkup(product)}</section>
        <section class="panel action-panel"><div class="panel-heading"><div><p class="eyebrow">ORGANIZATION WORKFLOW</p><h2>Available action</h2></div></div><div class="action-controls">${productActionsMarkup(product)}</div><p class="panel-footnote">Write actions require your authenticated organization session and are submitted to Fabric.</p></section>
      </div>
      <section class="panel history-panel detail-history"><div class="panel-heading"><div><p class="eyebrow">IMMUTABLE LEDGER</p><h2>Complete transaction history</h2><p class="panel-subtitle">Each event below is generated from a committed Fabric history snapshot.</p></div><span class="result-count">${Array.isArray(history) ? history.length : 0} entries</span></div>
        <p class="history-disclosure">Activity labels compare adjacent ledger states. The history API does not include the submitting organization identity; “owner after transaction” is the owner recorded in each snapshot.</p>
        ${timelineMarkup(history)}
      </section>
    `;
    bindProductActions();
  }

  async function openProductDetails(productId) {
    const id = String(productId || "").trim();
    if (!PRODUCT_ID_PATTERN.test(id)) {
      showToast("Enter a valid Product ID.", "error");
      return;
    }
    if (state.activeView !== "detail") state.previousView = state.activeView === "login" ? "products" : state.activeView;
    state.activeView = "detail";
    renderShell();
    element("#product-detail-content").innerHTML = '<div class="loading-panel"><span class="spinner" aria-hidden="true"></span>Reading current product and complete Fabric history…</div>';
    try {
      const [product, history] = await Promise.all([
        api(`/products/${encodeURIComponent(id)}`),
        api(`/products/${encodeURIComponent(id)}/history`),
      ]);
      renderProductDetail(product, history);
    } catch (error) {
      element("#product-detail-content").innerHTML = `<div class="panel result-error"><strong>Product could not be loaded</strong><span>${escapeHtml(displayError(error))}</span><code>${escapeHtml(id)}</code></div>`;
    }
  }

  function bindProductActions() {
    const container = element("#product-detail-content");
    container.querySelectorAll("[data-ledger-action]").forEach((button) => {
      button.addEventListener("click", () => submitLedgerAction(button.dataset.ledgerAction));
    });
    const shipmentForm = element("#shipment-update-form");
    if (shipmentForm) shipmentForm.addEventListener("submit", submitShipmentUpdate);
  }

  function confirmLedgerWrite({ title, message, actionLabel }) {
    element("#confirm-title").textContent = title;
    element("#confirm-message").textContent = message;
    element("#confirm-accept").textContent = actionLabel;
    confirmDialog.showModal();
    return new Promise((resolve) => {
      pendingConfirmation = resolve;
    });
  }

  confirmDialog.addEventListener("close", () => {
    const resolve = pendingConfirmation;
    pendingConfirmation = null;
    if (resolve) resolve(confirmDialog.returnValue === "confirm");
  });
  element("#confirm-cancel").addEventListener("click", () => confirmDialog.close("cancel"));
  element("#confirm-accept").addEventListener("click", () => confirmDialog.close("confirm"));

  async function submitLedgerAction(action, shipmentStatus) {
    const product = state.selectedProduct;
    if (!product) return;
    const options = action === "transfer"
      ? {
        title: "Confirm ownership transfer",
        message: `Transfer ${product.ProductID} to ${state.session.role === "manufacturer" ? "the Distributor" : "the Retailer"}? This will submit a permanent transaction to the Fabric ledger.`,
        actionLabel: "Transfer ownership",
      }
      : action === "delivery"
        ? {
          title: "Confirm final delivery",
          message: `Record final delivery for ${product.ProductID}? This transaction will be permanently committed to the Fabric ledger.`,
          actionLabel: "Confirm delivery",
        }
        : {
          title: "Update shipment status",
          message: `Record “${shipmentLabel(shipmentStatus)}” for ${product.ProductID} on the Fabric ledger?`,
          actionLabel: "Update shipment",
        };
    if (!await confirmLedgerWrite(options)) return;

    const actionButtons = element("#product-detail-content").querySelectorAll("[data-ledger-action], #shipment-update-form button");
    actionButtons.forEach((button) => { button.disabled = true; });
    try {
      if (action === "transfer") {
        await api(`/products/${encodeURIComponent(product.ProductID)}/transfer`, { method: "POST", body: {} });
      } else if (action === "delivery") {
        await api(`/products/${encodeURIComponent(product.ProductID)}/delivery`, { method: "POST", body: {} });
      } else if (action === "shipment") {
        await api(`/products/${encodeURIComponent(product.ProductID)}/shipment`, {
          method: "PATCH",
          body: { shipmentStatus },
        });
      } else {
        throw new Error("Unsupported organization action.");
      }
      showToast(action === "transfer"
        ? "Ownership transfer committed to the Fabric ledger."
        : action === "delivery"
          ? "Delivery confirmation committed to the Fabric ledger."
          : "Shipment status committed to the Fabric ledger.");
      await refreshWorkspace({ withHistory: false });
      await openProductDetails(product.ProductID);
    } catch (error) {
      showToast(displayError(error), "error");
      actionButtons.forEach((button) => { button.disabled = false; });
    }
  }

  async function submitShipmentUpdate(event) {
    event.preventDefault();
    const status = String(new FormData(event.currentTarget).get("shipmentStatus") || "");
    if (!["InTransit", "Delayed", "CustomsHold", "OutForDelivery"].includes(status)) {
      showToast("Choose a supported shipment status.", "error");
      return;
    }
    await submitLedgerAction("shipment", status);
  }

  async function submitRegistration(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const product = {
      productId: String(data.get("productId") || "").trim(),
      productName: String(data.get("productName") || "").trim(),
      description: String(data.get("description") || "").trim(),
      manufacturingDate: String(data.get("manufacturingDate") || ""),
    };
    if (!PRODUCT_ID_PATTERN.test(product.productId)) {
      showToast("Product ID must contain 1–128 letters, digits, dots, underscores, or hyphens.", "error");
      return;
    }
    if (!await confirmLedgerWrite({
      title: "Register product on the ledger",
      message: `Register ${product.productName || product.productId} (${product.productId}) as a new product? This transaction will be permanently committed to Fabric.`,
      actionLabel: "Register product",
    })) return;
    const button = element("#register-submit");
    button.disabled = true;
    button.innerHTML = '<span class="spinner spinner--light" aria-hidden="true"></span>Submitting to Fabric…';
    try {
      const created = await api("/products", { method: "POST", body: product });
      saveTrackedId(created.ProductID);
      form.reset();
      element("#register-feedback").textContent = "Product registration confirmed by the backend.";
      element("#register-feedback").hidden = false;
      showToast(`${created.ProductID} was registered on the ledger.`);
      await refreshWorkspace({ withHistory: true });
      await openProductDetails(created.ProductID);
    } catch (error) {
      showToast(displayError(error), "error");
    } finally {
      button.disabled = false;
      button.innerHTML = 'Register on ledger <span aria-hidden="true">→</span>';
    }
  }

  async function trackProduct(productId, input) {
    const id = String(productId || "").trim();
    if (!PRODUCT_ID_PATTERN.test(id)) {
      showToast("Use 1–128 letters, digits, dots, underscores, or hyphens for the Product ID.", "error");
      return;
    }
    const verification = await api(`/products/${encodeURIComponent(id)}/verify`);
    if (!verification?.Exists) {
      showToast("That Product ID was not found on the ledger; no ID was saved.", "error");
      return;
    }
    saveTrackedId(id);
    if (input) input.value = "";
    showToast(`${id} is now tracked in this browser.`);
    await refreshWorkspace({ withHistory: state.activeView === "overview" || state.activeView === "history" });
  }

  async function submitTracking(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.productId;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await trackProduct(input.value, input);
    } catch (error) {
      showToast(displayError(error), "error");
    } finally {
      button.disabled = false;
    }
  }

  function historyResultMarkup(product, history) {
    state.selectedProduct = product;
    const entries = readHistory(product.ProductID, history);
    return `<section class="verified-result">
      <div class="verified-banner"><span class="verified-shield" aria-hidden="true">✓</span><div><span class="verified-label">LEDGER MATCH</span><h2>Verified on Hyperledger Fabric</h2><p>Product ${escapeHtml(product.ProductID)} exists on the ledger. Current owner: <strong>${escapeHtml(ownerLabel(product.CurrentOwner))}</strong>.</p></div><span class="verified-pill">Verified</span></div>
      <div class="verification-detail-grid">
        <section class="panel verification-record"><div class="panel-heading"><div><p class="eyebrow">CURRENT LEDGER STATE</p><h2>${escapeHtml(product.ProductName || "Product record")}</h2></div><span class="status-pill ${shipmentClass(product.ShipmentStatus)}">${escapeHtml(shipmentLabel(product.ShipmentStatus))}</span></div>${productDetailsMarkup(product)}<button class="text-link detail-open-link" type="button" data-open-product="${escapeHtml(product.ProductID)}">Open full product page <span aria-hidden="true">→</span></button></section>
        <section class="panel verification-history"><div class="panel-heading"><div><p class="eyebrow">COMMITTED TRANSACTIONS</p><h2>Product history</h2></div><span class="result-count">${Array.isArray(history) ? history.length : 0} entries</span></div><p class="history-disclosure">Activity labels are derived from returned state snapshots; owner shown is the recorded state owner, not a claimed transaction submitter.</p>${timelineMarkup(history)}</section>
      </div>
    </section>`;
  }

  async function submitVerification(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const input = form.elements.productId;
    const id = String(input.value || "").trim();
    const button = element("#verification-submit");
    const result = element("#verification-result");
    if (!PRODUCT_ID_PATTERN.test(id)) {
      result.innerHTML = '<div class="result-message result-message--warning">Enter a valid Product ID using letters, digits, dots, underscores, or hyphens.</div>';
      return;
    }
    button.disabled = true;
    button.innerHTML = '<span class="spinner spinner--light" aria-hidden="true"></span>Checking ledger…';
    result.innerHTML = '<div class="loading-panel"><span class="spinner" aria-hidden="true"></span>Reading verification and transaction history from Fabric…</div>';
    try {
      const verification = await api(`/products/${encodeURIComponent(id)}/verify`);
      if (!verification?.Exists) {
        result.innerHTML = `<div class="not-found-panel"><span class="not-found-icon" aria-hidden="true">?</span><div><strong>Product not found</strong><p>No product with ID <code>${escapeHtml(id)}</code> was returned by the ledger.</p></div></div>`;
        return;
      }
      const [product, history] = await Promise.all([
        api(`/products/${encodeURIComponent(id)}`),
        api(`/products/${encodeURIComponent(id)}/history`),
      ]);
      saveTrackedId(id);
      result.innerHTML = historyResultMarkup(product, history);
    } catch (error) {
      result.innerHTML = `<div class="result-message result-message--error">${escapeHtml(displayError(error))}</div>`;
    } finally {
      button.disabled = false;
      button.innerHTML = 'Verify product <span aria-hidden="true">→</span>';
    }
  }

  function openTransaction(txId) {
    const item = state.historyByTxId.get(txId);
    if (!item) {
      showToast("Transaction details are no longer available. Refresh the history.", "warning");
      return;
    }
    element("#transaction-content").innerHTML = `
      <dl class="transaction-details">
        <div><dt>Transaction ID</dt><dd><code class="full-tx-id">${escapeHtml(item.txId || "Not returned")}</code></dd></div>
        <div><dt>Product ID</dt><dd><button class="table-link table-link--plain" type="button" data-open-product="${escapeHtml(item.productId)}">${escapeHtml(item.productId)}</button></dd></div>
        <div><dt>Activity</dt><dd>${escapeHtml(item.activity)} <small>(derived from adjacent state snapshots)</small></dd></div>
        <div><dt>Timestamp</dt><dd>${escapeHtml(formatDate(item.timestamp, true))}</dd></div>
        <div><dt>Owner after transaction</dt><dd>${escapeHtml(ownerLabel(item.owner))}</dd></div>
        <div><dt>Shipment state</dt><dd>${escapeHtml(shipmentLabel(item.shipmentStatus))}</dd></div>
        <div><dt>Transaction submitter</dt><dd>Not provided by the existing history API</dd></div>
      </dl>`;
    element("#transaction-dialog").showModal();
  }

  async function submitLogin(event) {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const button = element("#login-submit");
    const errorBox = element("#login-error");
    errorBox.hidden = true;
    button.disabled = true;
    button.innerHTML = '<span class="spinner spinner--light" aria-hidden="true"></span>Signing in…';
    const formData = new FormData(form);
    try {
      const result = await api("/auth/session", {
        method: "POST",
        body: {
          username: String(formData.get("username") || ""),
          password: String(formData.get("password") || ""),
        },
      });
      if (!result?.authenticated || !organizations[result.role] || !result.csrfToken) {
        throw new Error("The backend did not return a valid organization session.");
      }
      state.session = { role: result.role, csrfToken: result.csrfToken };
      state.activeView = "overview";
      form.reset();
      clearNotice();
      renderShell();
      await refreshWorkspace({ withHistory: true });
    } catch (error) {
      errorBox.textContent = error.status === 401
        ? "The username or password was not accepted."
        : displayError(error);
      errorBox.hidden = false;
    } finally {
      button.disabled = false;
      button.innerHTML = 'Sign in <span aria-hidden="true">→</span>';
    }
  }

  async function signOut() {
    try {
      await api("/auth/session", { method: "DELETE" });
      state.session = null;
      state.products = [];
      state.productErrors = [];
      state.historyItems = [];
      state.activeView = "login";
      renderShell();
      clearNotice();
      element("#login-error").hidden = true;
      showToast("You have signed out.");
    } catch (error) {
      showToast(displayError(error), "error");
    }
  }

  function showPublicVerification() {
    state.activeView = "verification";
    renderShell();
    clearNotice();
  }

  function showLogin() {
    state.activeView = "login";
    renderShell();
    element("#login-username").focus();
  }

  element("#login-form").addEventListener("submit", submitLogin);
  element("#open-public-verification").addEventListener("click", showPublicVerification);
  element("#sidebar-signin").addEventListener("click", showLogin);
  element("#topbar-signin").addEventListener("click", showLogin);
  element("#sidebar-logout").addEventListener("click", signOut);
  element("#logout-button").addEventListener("click", signOut);
  element("#register-form").addEventListener("submit", submitRegistration);
  element("#track-form").addEventListener("submit", submitTracking);
  element("#quick-track-form").addEventListener("submit", submitTracking);
  element("#verification-form").addEventListener("submit", submitVerification);
  element("#global-search-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = element("#global-product-id");
    const id = String(input.value || "").trim();
    if (!PRODUCT_ID_PATTERN.test(id)) {
      showToast("Enter a valid Product ID to search.", "error");
      return;
    }
    input.value = "";
    void openProductDetails(id);
  });
  element("#refresh-products").addEventListener("click", () => void refreshWorkspace({ withHistory: false }));
  document.querySelectorAll("[data-refresh]").forEach((button) => {
    button.addEventListener("click", () => void refreshWorkspace({ withHistory: state.activeView === "history" }));
  });
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => navigate(button.dataset.view));
  });
  document.querySelectorAll("[data-open-view]").forEach((button) => {
    button.addEventListener("click", () => navigate(button.dataset.openView));
  });
  element("#detail-back").addEventListener("click", () => navigate(state.previousView || "products"));
  element("#shipment-filter").addEventListener("change", (event) => {
    state.shipmentFilter = event.currentTarget.value;
    renderShipments();
  });
  element("#history-search").addEventListener("input", (event) => {
    state.historySearch = event.currentTarget.value;
    renderHistory();
  });
  element("#history-type-filter").addEventListener("change", (event) => {
    state.historyFilter = event.currentTarget.value;
    renderHistory();
  });
  element("#mobile-menu-button").addEventListener("click", () => {
    const open = element("#sidebar").classList.toggle("is-open");
    element("#sidebar-scrim").classList.toggle("is-visible", open);
    element("#mobile-menu-button").setAttribute("aria-expanded", String(open));
  });
  element("#sidebar-scrim").addEventListener("click", closeMobileNavigation);
  element("#profile-trigger").addEventListener("click", () => {
    const popover = element("#profile-popover");
    popover.hidden = !popover.hidden;
    element("#profile-trigger").setAttribute("aria-expanded", String(!popover.hidden));
  });
  element("#transaction-close").addEventListener("click", () => element("#transaction-dialog").close());
  element("#transaction-dialog").addEventListener("click", (event) => {
    if (event.target === element("#transaction-dialog")) element("#transaction-dialog").close();
  });
  document.querySelectorAll("[data-home]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      if (state.session) navigate("overview");
      else showLogin();
    });
  });
  document.body.addEventListener("click", (event) => {
    const productButton = event.target.closest("[data-open-product]");
    if (productButton) {
      if (element("#transaction-dialog").open) element("#transaction-dialog").close();
      void openProductDetails(productButton.dataset.openProduct);
      return;
    }
    const txButton = event.target.closest("[data-open-tx]");
    if (txButton) {
      openTransaction(txButton.dataset.openTx);
      return;
    }
    const removeButton = event.target.closest("[data-remove-product]");
    if (removeButton) {
      const removedId = removeButton.dataset.removeProduct;
      const remainingIds = trackedIds().filter((id) => id !== removedId);
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(remainingIds));
      } catch {
        showToast("Could not update browser storage.", "error");
      }
      void refreshWorkspace({ withHistory: state.activeView === "overview" || state.activeView === "history" });
    }
    if (!event.target.closest(".profile-menu")) {
      element("#profile-popover").hidden = true;
      element("#profile-trigger").setAttribute("aria-expanded", "false");
    }
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMobileNavigation();
  });

  element("#manufacturing-date").value = new Date().toISOString().slice(0, 10);
  renderShell();
  void checkNetwork();
  void restoreSession();
  window.setInterval(() => void checkNetwork(), 45000);
})();
