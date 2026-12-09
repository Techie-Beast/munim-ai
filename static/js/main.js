/* Application shell, routing, auth, shortcuts, offline PWA & sync bindings */
import { api, closeModal, copyLink, esc, openModal, registerAppHooks, state, toast } from "./state.js";
import { renderPrintableBillHTML, renderPrintableQuoteHTML } from "./print.js";
import { refreshDashboard, renderDashboard } from "./views/dashboard.js";
import * as sales from "./views/sales.js";
import * as inventory from "./views/inventory.js";
import * as parties from "./views/parties.js";
import * as purchases from "./views/purchases.js";
import * as expenses from "./views/expenses.js";
import * as reports from "./views/reports.js";
import * as settings from "./views/settings.js";
import * as client from "./views/client.js";
import { clearAuthCache, loadAuthCache, saveAuthCache } from "./offline_db.js";
import * as sync from "./sync.js";

let showCreateMenu = false;
let activeCreateMenuId = null;

export async function renderPublicRoute() {
  const hash = window.location.hash;
  const appEl = document.getElementById("app");
  if (hash.startsWith("#/view/bill/")) {
    const token = hash.replace("#/view/bill/", "").trim();
    try {
      const { bill, business } = await api(`/api/public/bills/${encodeURIComponent(token)}`);
      appEl.innerHTML = renderPrintableBillHTML(bill, business);
    } catch (e) {
      appEl.innerHTML = `<div class="doc-sheet"><h2>Bill Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  if (hash.startsWith("#/view/quote/")) {
    const token = hash.replace("#/view/quote/", "").trim();
    try {
      const { quotation, business } = await api(`/api/public/quotations/${encodeURIComponent(token)}`);
      appEl.innerHTML = renderPrintableQuoteHTML(quotation, business);
    } catch (e) {
      appEl.innerHTML = `<div class="doc-sheet"><h2>Quotation Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  return false;
}

export function renderLogin() {
  document.getElementById("app").innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <span class="brand-badge">VanyaBill Local</span>
        <h1>Sign in to VanyaBill</h1>
        <p class="sub">Local-first billing, purchases, expenses, inventory &amp; client portal.</p>
        <form onsubmit="handleLogin(event)">
          <div class="field">
            <label>Username</label>
            <input id="login-user" required placeholder="Enter username" />
          </div>
          <div class="field">
            <label>Password</label>
            <input id="login-pass" type="password" required placeholder="Enter password" />
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:6px;" type="submit">Sign In</button>
        </form>
        <div class="demo-box">
          <strong>Quick Demo Accounts:</strong>
          <div class="demo-row">
            <span>Admin: <code>admin</code> / <code>admin123</code></span>
            <button class="btn btn-sm btn-outline" onclick="fillLogin('admin','admin123')">Fill Admin</button>
          </div>
          <div class="demo-row">
            <span>Client Portal: <code>client1</code> / <code>client123</code></span>
            <button class="btn btn-sm btn-outline" onclick="fillLogin('client1','client123')">Fill Client</button>
          </div>
        </div>
      </div>
    </div>`;
}

export function fillLogin(u, p) {
  document.getElementById("login-user").value = u;
  document.getElementById("login-pass").value = p;
}

export async function handleLogin(e) {
  e.preventDefault();
  try {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: document.getElementById("login-user").value,
        password: document.getElementById("login-pass").value,
      }),
    });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem("vb_token", res.token);
    await saveAuthCache(res.user, res.token).catch(() => {});
    state.tab = res.user.role === "client" ? "client_catalog" : "dashboard";
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function logout() {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (_) {}
  state.token = "";
  state.user = null;
  localStorage.removeItem("vb_token");
  await clearAuthCache().catch(() => {});
  renderLogin();
}

export async function loadAll() {
  if (!state.user) return;
  try {
    const p = await api("/api/products");
    state.products = p.products;
    const o = await api("/api/orders");
    state.orders = o.orders;
    if (state.user.role === "admin") {
      const [d, b, q, c, cl, mc, st, pu, po, ex] = await Promise.all([
        api("/api/dashboard"),
        api("/api/bills"),
        api("/api/quotations"),
        api("/api/customers"),
        api("/api/clients"),
        api("/api/manufacturer-costs"),
        api("/api/settings"),
        api("/api/purchases"),
        api("/api/payments-out"),
        api("/api/expenses"),
      ]);
      state.dashboard = d;
      state.bills = b.bills;
      state.quotations = q.quotations;
      state.customers = c.customers;
      state.clients = cl.clients;
      state.mfgCosts = mc.costs;
      state.settings = st.settings;
      state.purchases = pu.purchases || [];
      state.paymentsOut = po.payments_out || [];
      state.expenses = ex.expenses || [];
      state.offlineMode = false;
      state.lastSyncedAt = new Date().toISOString();
      await saveAuthCache(state.user, state.token).catch(() => {});
      await sync.persistStateSnapshot();
      await sync.applyPendingOutboxToState();
    }
  } catch (err) {
    if (state.user.role === "admin" && sync.isNetworkError(err)) {
      const restored = await sync.restoreOfflineSnapshotToState().catch(() => false);
      if (restored) {
        toast("Offline mode: using cached local data.");
        return;
      }
    }
    throw err;
  }
}

export async function switchTab(tab) {
  state.tab = tab;
  state.mobileNavOpen = false;
  const groupForTab = {
    customers: "parties",
    inventory: "items",
    bills: "sales",
    quotations: "sales",
    purchases: "purchases",
    payments_out: "purchases",
  };
  if (groupForTab[tab]) state.navigationExpanded[groupForTab[tab]] = true;
  if (tab === "inventory" && navigator.onLine && !state.offlineMode) {
    try {
      const l = await api("/api/stock-ledger");
      state.ledger = l.ledger;
    } catch (_) {}
  }
  if (tab === "reports" && !state.report && navigator.onLine && !state.offlineMode) {
    await reports.fetchReport("monthly").catch(() => {});
  }
  renderApp();
}

export function toggleMobileNav() {
  state.mobileNavOpen = !state.mobileNavOpen;
  renderApp();
}

export function toggleCreateMenu(id = "create-dd-sidebar") {
  const el = document.getElementById(id);
  const wasOpen = activeCreateMenuId === id && el?.style.display !== "none";
  document.querySelectorAll(".create-dropdown").forEach((menu) => { menu.style.display = "none"; });
  showCreateMenu = !wasOpen;
  activeCreateMenuId = showCreateMenu ? id : null;
  if (el) el.style.display = showCreateMenu ? "block" : "none";
}

export function createInvoiceDirect() {
  closeCreateMenus();
  state.mobileNavOpen = false;
  sales.openCreateBillModal("B2C");
}

export function closeCreateMenus() {
  showCreateMenu = false;
  activeCreateMenuId = null;
  document.querySelectorAll(".create-dropdown").forEach((menu) => { menu.style.display = "none"; });
}

export function renderCreateDropdown(id) {
  return `<div id="${id}" class="create-dropdown" style="display:none;max-height:70vh;overflow-y:auto;">
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">GENERAL</div>
    <button onclick="closeCreateMenus();openAddCustomerModal()">Create Party</button>
    <button onclick="closeCreateMenus();openAddSkuModal(false)">Create Item</button>
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">SALES TRANSACTIONS</div>
    <button onclick="closeCreateMenus();openCreateBillModal('B2C')">Sales Invoice</button>
    <button onclick="closeCreateMenus();openCreateQuoteModal()">Quotation / Estimate</button>
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">PURCHASES &amp; EXPENSES</div>
    <button onclick="closeCreateMenus();openCreatePurchaseModal()">Purchase Invoice</button>
    <button onclick="closeCreateMenus();openRecordPaymentOutModal()">Payment Out</button>
    <button onclick="closeCreateMenus();openExpenseModal()">Expense</button>
    <button onclick="closeCreateMenus();openMfgCostModal()">Label Printing Cost</button>
  </div>`;
}

export function toggleNavGroup(group) {
  state.navigationExpanded[group] = !state.navigationExpanded[group];
  renderApp();
}

export function openUnbuiltModule(label) {
  toast(`${label} is scheduled for a later milestone.`);
}

export function openKeyboardShortcutPanel() {
  const shortcuts = [
    ["Alt + S", "Create Sales Invoice"],
    ["Alt + P", "Create Purchase Invoice"],
    ["Alt + O", "Record Payment Out"],
    ["Alt + E", "Record Expense"],
    ["Alt + Q", "Create Quotation"],
    ["Alt + Y", "Create Party"],
    ["Alt + M", "Create Item"],
  ];
  openModal("Keyboard shortcuts", `<p class="shortcut-panel-hint">Press <kbd>Alt</kbd> to open or close the shortcuts panel.</p><div class="shortcut-panel-list">${shortcuts.map(([keys, label]) => `<div class="shortcut-panel-row"><span>${esc(label)}</span><kbd>${esc(keys)}</kbd></div>`).join("")}</div>`);
}

export function handleGlobalShortcut(event) {
  if (event.key === "Alt" && !event.repeat && state.user?.role === "admin") {
    event.preventDefault();
    if (document.querySelector(".shortcut-panel-list")) closeModal();
    else if (!document.querySelector(".modal-backdrop")) openKeyboardShortcutPanel();
    return;
  }
  if (!event.altKey || event.ctrlKey || event.metaKey || state.user?.role !== "admin" || event.repeat) return;
  if (event.target?.closest?.("input, textarea, select, [contenteditable='true']") || document.querySelector(".modal-backdrop")) return;
  const actions = {
    s: createInvoiceDirect,
    p: purchases.openCreatePurchaseModal,
    o: () => purchases.openRecordPaymentOutModal(),
    e: expenses.openExpenseModal,
    q: sales.openCreateQuoteModal,
    y: parties.openAddCustomerModal,
    m: () => inventory.openAddSkuModal(false),
  };
  const action = actions[event.key.toLowerCase()];
  if (action) {
    event.preventDefault();
    action();
  }
}

export function renderApp() {
  const isAdmin = state.user.role === "admin";
  const pendingCount = state.orders.filter((o) => o.status === "PENDING").length;
  const bizName = state.settings.business_name || "Vanya Traders";
  const bizPhone = state.settings.business_phone || "+91 7011588082";
  const showRoadmap = state.settings.show_roadmap_modules === "1";
  const initials = bizName.split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "VT";
  const syncLabel = state.offlineMode || !navigator.onLine
    ? `Offline • Sync (${state.pendingSyncCount || 0})`
    : `Sync with Mac (${state.pendingSyncCount || 0})`;

  let navHTML = "";
  if (isAdmin) {
    const navIcon = (glyph) => `<span class="nav-icon" aria-hidden="true">${glyph}</span>`;
    const groupActive = {
      parties: state.tab === "customers",
      items: state.tab === "inventory",
      sales: state.tab === "bills" || state.tab === "bill_view" || state.tab === "quotations",
      purchases: state.tab === "purchases" || state.tab === "payments_out",
      staff: false,
    };
    const directItem = (id, label, glyph, badge = 0) => {
      const pending = id.startsWith("module_");
      const action = pending ? `openUnbuiltModule('${esc(label)}')` : `switchTab('${id}')`;
      return `<button class="nav-btn ${state.tab === id ? "active" : ""}" onclick="${action}">${navIcon(glyph)}<span class="nav-label">${esc(label)}</span>${badge > 0 ? `<span class="nav-pill">${badge}</span>` : ""}</button>`;
    };
    const childItem = (id, label) => {
      const isBuilt = Boolean(id);
      const active = isBuilt && (state.tab === id || (id === "bills" && state.tab === "bill_view"));
      return `<button class="nav-sub-btn ${active ? "active" : ""}" onclick="${isBuilt ? `switchTab('${id}')` : `openUnbuiltModule('${esc(label)}')`}"><span class="nav-sub-dot"></span><span>${esc(label)}</span></button>`;
    };
    const navGroup = (id, label, glyph, children) => {
      const visibleChildren = showRoadmap ? children : children.filter(([route]) => Boolean(route));
      if (!visibleChildren.length) return "";
      const open = state.navigationExpanded[id] ?? groupActive[id];
      const childMarkup = visibleChildren.map(([route, childLabel]) => childItem(route, childLabel)).join("");
      return `<div class="nav-group ${open ? "expanded" : ""}"><button class="nav-btn nav-group-toggle ${groupActive[id] ? "active-parent" : ""}" aria-expanded="${open}" onclick="toggleNavGroup('${id}')">${navIcon(glyph)}<span class="nav-label">${esc(label)}</span><span class="nav-chevron">${open ? "⌄" : "›"}</span></button>${open ? `<div class="nav-submenu">${childMarkup}</div>` : ""}</div>`;
    };

    navHTML = `<div class="nav-section">GENERAL</div>
      ${directItem("dashboard", "Dashboard", "▦")}
      ${navGroup("parties", "Parties", "♙", [["customers", "All Parties"], [null, "SharedLedger"]])}
      ${navGroup("items", "Items", "◇", [["inventory", "Inventory"], [null, "Godown (Warehouse)"]])}
      ${navGroup("sales", "Sales", "▤", [["bills", "Sales Invoices"], ["quotations", "Quotation / Estimate"], [null, "Payment In"], [null, "Sales Return"], [null, "Credit Note"], [null, "Delivery Challan"], [null, "Proforma Invoice"]])}
      ${navGroup("purchases", "Purchases", "▧", [["purchases", "Purchase Invoices"], ["payments_out", "Payment Out"], [null, "Purchase Return"], [null, "Debit Note"], [null, "Purchase Orders"]])}
      ${directItem("expenses", "Expenses", "▤")}
      ${directItem("reports", "Reports", "▥")}
      ${showRoadmap ? `
        <div class="nav-section">COMING SOON / ROADMAP</div>
        ${directItem("module_cash_bank", "Cash & Bank", "▣")}
        ${directItem("module_einvoice", "E-Invoicing", "▤")}
        ${directItem("module_automated_bills", "Automated Bills", "◷")}
        ${directItem("module_pos", "POS Billing", "▣")}
        ${navGroup("staff", "Staff Management", "♧", [[null, "Attendance & Payroll"], [null, "Activity"], [null, "Manage User"]])}
        ${directItem("module_sms", "SMS Marketing", "▣")}` : ""}
      <div class="nav-section">VANYABILL WORKFLOWS</div>
      ${directItem("orders", "Client Orders", "♧", pendingCount)}
      ${directItem("mfg_costs", "Label Printing Costs", "◷")}`;
  } else {
    navHTML = [
      ["client_catalog", "Catalog & Place Order", "▦"],
      ["client_orders", "My Orders & OTP", "▤"],
    ]
      .map(([id, label, glyph]) => `<button class="nav-btn ${state.tab === id ? "active" : ""}" onclick="switchTab('${id}')"><span class="nav-icon" aria-hidden="true">${glyph}</span><span class="nav-label">${esc(label)}</span></button>`)
      .join("");
  }

  let bodyHTML = "";
  if (isAdmin) {
    if (state.tab === "dashboard") bodyHTML = renderDashboard();
    else if (state.tab === "bills") bodyHTML = sales.renderBills(renderCreateDropdown);
    else if (state.tab === "bill_view") bodyHTML = sales.renderBillDetail();
    else if (state.tab === "purchases") bodyHTML = purchases.renderPurchases();
    else if (state.tab === "payments_out") bodyHTML = purchases.renderPaymentsOut();
    else if (state.tab === "expenses") bodyHTML = expenses.renderExpenses();
    else if (state.tab === "inventory") bodyHTML = inventory.renderInventory();
    else if (state.tab === "orders") bodyHTML = inventory.renderAdminOrders();
    else if (state.tab === "quotations") bodyHTML = sales.renderQuotations();
    else if (state.tab === "mfg_costs") bodyHTML = reports.renderMfgCosts();
    else if (state.tab === "reports") bodyHTML = reports.renderReports();
    else if (state.tab === "customers") bodyHTML = parties.renderCustomers();
    else if (state.tab === "settings") bodyHTML = settings.renderSettings();
  } else {
    if (state.tab === "client_catalog") bodyHTML = client.renderClientCatalog();
    else bodyHTML = client.renderClientOrders();
  }

  const offlineBanner = state.offlineMode || !navigator.onLine || state.pendingSyncCount > 0
    ? `<div class="offline-sync-banner ${state.offlineMode || !navigator.onLine ? "is-offline" : ""}">
         <span>${state.offlineMode || !navigator.onLine ? "Offline field mode active — changes save locally on this device." : `${state.pendingSyncCount} offline change(s) ready to sync with Mac.`}</span>
         <button class="btn btn-sm btn-primary" onclick="openSyncCenterModal()">${esc(syncLabel)}</button>
       </div>`
    : "";

  document.getElementById("app").innerHTML = `
    <div class="mobile-shell-bar no-print">
      <button class="btn btn-sm btn-outline" onclick="toggleMobileNav()" aria-label="Toggle menu">☰ Menu</button>
      <strong>${esc(bizName)}</strong>
      ${isAdmin ? `<button class="btn btn-sm ${state.pendingSyncCount ? "btn-primary" : "btn-outline"}" onclick="openSyncCenterModal()">${state.offlineMode || !navigator.onLine ? "Offline" : "Sync"} (${state.pendingSyncCount || 0})</button>` : `<span></span>`}
    </div>
    <div class="layout ${state.mobileNavOpen ? "mobile-nav-open" : ""}">
      <div class="mobile-nav-backdrop" onclick="toggleMobileNav()"></div>
      <aside class="sidebar no-print">
        <div class="sidebar-brand">
          <div class="brand-avatar">${esc(initials)}</div>
          <div>
            <div class="title">${esc(bizName)}</div>
            <div class="role-tag">${esc(isAdmin ? bizPhone : state.user.full_name)}</div>
          </div>
        </div>
        ${isAdmin ? `
          <div class="create-invoice-wrap">
            <div class="create-invoice-split">
              <button class="create-invoice-btn" onclick="createInvoiceDirect()">+ Create Sales Invoice</button>
              <button class="create-invoice-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-sidebar')">▾</button>
            </div>
            ${renderCreateDropdown("create-dd-sidebar")}
          </div>` : ""}
        ${navHTML}
        <div class="sidebar-footer">
          ${isAdmin ? `<button class="nav-btn" onclick="openSyncCenterModal()"><span class="nav-icon" aria-hidden="true">↻</span><span class="nav-label">${esc(syncLabel)}</span></button>` : ""}
          ${isAdmin ? `<button class="nav-btn ${state.tab === "settings" ? "active" : ""}" onclick="switchTab('settings')"><span class="nav-icon" aria-hidden="true">⚙</span><span class="nav-label">Settings</span></button>` : ""}
          <button class="nav-btn signout-btn" onclick="logout()"><span class="nav-icon" aria-hidden="true">↪</span><span class="nav-label">Sign Out</span></button>
          <div class="sidebar-trust">Local-first • IndexedDB + SQLite</div>
        </div>
      </aside>
      <main class="main">${offlineBanner}${bodyHTML}</main>
    </div>`;
}

export async function init() {
  if (await renderPublicRoute()) return;
  if (state.token) {
    try {
      const me = await api("/api/auth/me");
      state.user = me.user;
      state.tab = state.user.role === "client" ? "client_catalog" : "dashboard";
      await loadAll();
      renderApp();
      return;
    } catch (err) {
      if (sync.isNetworkError(err)) {
        const cachedAuth = await loadAuthCache().catch(() => null);
        if (cachedAuth?.user) {
          state.user = cachedAuth.user;
          state.tab = state.user.role === "client" ? "client_catalog" : "dashboard";
          const ok = await sync.restoreOfflineSnapshotToState().catch(() => false);
          if (ok) {
            renderApp();
            return;
          }
        }
      }
      state.token = "";
      localStorage.removeItem("vb_token");
    }
  }
  renderLogin();
}

if ("serviceWorker" in navigator && (window.location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(window.location.hostname))) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

window.addEventListener("online", () => {
  if (state.user?.role === "admin") sync.syncWithMac(false);
});
window.addEventListener("offline", () => {
  if (state.user) {
    state.offlineMode = true;
    renderApp();
  }
});

registerAppHooks({ renderApp, loadAll });

Object.assign(window, {
  state,
  closeModal,
  copyLink,
  init,
  renderApp,
  fillLogin,
  handleLogin,
  logout,
  switchTab,
  toggleMobileNav,
  toggleCreateMenu,
  createInvoiceDirect,
  closeCreateMenus,
  toggleNavGroup,
  openUnbuiltModule,
  openKeyboardShortcutPanel,
  refreshDashboard,
  toast,
  ...sales,
  ...inventory,
  ...parties,
  ...purchases,
  ...expenses,
  ...reports,
  ...settings,
  ...client,
  ...sync,
});

window.addEventListener("hashchange", init);
window.addEventListener("keydown", handleGlobalShortcut);
init();
