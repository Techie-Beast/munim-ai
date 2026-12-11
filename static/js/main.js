/* Application shell, routing, auth, shortcuts, offline PWA & sync bindings */
import { api, closeModal, copyLink, esc, hasPerm, openModal, registerAppHooks, state, toast, triggerLoadAll, triggerRender } from "./state.js";
import { renderPrintableBillHTML, renderPrintableQuoteHTML, renderPrintableSalesVoucherHTML } from "./print.js";
import { refreshDashboard, renderDashboard, selectDashChartBar, toggleOverviewPrivacy } from "./views/dashboard.js";
import * as sales from "./views/sales.js";
import * as salesVouchers from "./views/sales_vouchers.js";
import * as inventory from "./views/inventory.js";
import * as parties from "./views/parties.js";
import * as purchases from "./views/purchases.js";
import * as purchaseVouchers from "./views/purchase_vouchers.js";
import * as expenses from "./views/expenses.js";
import * as reports from "./views/reports.js";
import * as cashBank from "./views/cash_bank.js";
import * as automatedBills from "./views/automated_bills.js";
import * as pos from "./views/pos.js";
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
  if (hash.startsWith("#/view/voucher/")) {
    const token = hash.replace("#/view/voucher/", "").trim();
    try {
      const { voucher, business } = await api(`/api/public/vouchers/${encodeURIComponent(token)}`);
      appEl.innerHTML = renderPrintableSalesVoucherHTML(voucher, business, false);
    } catch (e) {
      appEl.innerHTML = `<div class="doc-sheet"><h2>Document Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  if (hash.startsWith("#/view/pvoucher/")) {
    const token = hash.replace("#/view/pvoucher/", "").trim();
    try {
      const { voucher, business } = await api(`/api/public/purchase-vouchers/${encodeURIComponent(token)}`);
      appEl.innerHTML = renderPrintableSalesVoucherHTML(voucher, business, false);
    } catch (e) {
      appEl.innerHTML = `<div class="doc-sheet"><h2>Document Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  return false;
}

function defaultTabForUser(user) {
  if (!user || user.role === "client") return "client_catalog";
  const tabPermPairs = [
    ["dashboard", "dashboard"],
    ["bills", "view_sales"],
    ["customers", "parties"],
    ["inventory", "inventory"],
    ["purchases", "purchases"],
    ["expenses", "expenses"],
    ["reports", "reports"],
    ["settings", "settings"],
  ];
  for (const [tab, perm] of tabPermPairs) {
    if (hasPerm(perm)) return tab;
  }
  return "bills";
}

export function toggleLoginPasswordVisibility() {
  const input = document.getElementById("login-pass");
  const btn = document.getElementById("login-pass-toggle");
  if (!input) return;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  if (btn) btn.textContent = show ? "🙈" : "👁";
}

export function renderLogin() {
  document.getElementById("app").innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card auth-card-pro">
        <div class="auth-brand-row">
          <div class="auth-logo-mark">B</div>
          <div>
            <div class="auth-logo-title">Billeez</div>
            <div class="auth-logo-sub">GST Billing &amp; Accounting</div>
          </div>
        </div>
        <h1>Sign in to your account</h1>
        <p class="sub">Enter your registered mobile number or username to continue.</p>
        <form onsubmit="handleLogin(event)">
          <div class="field">
            <label for="login-user">Mobile Number or Username</label>
            <input id="login-user" required autocomplete="username" placeholder="e.g. 8510802777 or username" />
          </div>
          <div class="field">
            <label for="login-pass">Password</label>
            <div class="pass-input-wrap">
              <input id="login-pass" type="password" required autocomplete="current-password" placeholder="Enter your password" />
              <button type="button" id="login-pass-toggle" class="pass-eye-btn" onclick="toggleLoginPasswordVisibility()" aria-label="Toggle password visibility">👁</button>
            </div>
          </div>
          <button class="btn btn-primary auth-submit-btn" type="submit">Login to Billeez</button>
        </form>
        <div class="auth-trust-footer">
          <span>🔒 100% Secure</span>
          <span>•</span>
          <span>Offline-Ready PWA</span>
        </div>
      </div>
    </div>`;
}

export async function handleLogin(e) {
  e.preventDefault();
  try {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        identifier: document.getElementById("login-user").value,
        password: document.getElementById("login-pass").value,
      }),
    });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem("vb_token", res.token);
    await saveAuthCache(res.user, res.token).catch(() => {});
    state.tab = defaultTabForUser(res.user);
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
  const isStaff = state.user.role !== "client";
  try {
    const p = await api("/api/products");
    state.products = p.products || [];
    if (isStaff && (hasPerm("sales") || hasPerm("inventory"))) {
      const o = await api("/api/orders");
      state.orders = o.orders || [];
    } else if (!isStaff) {
      const o = await api("/api/orders");
      state.orders = o.orders || [];
    } else {
      state.orders = [];
    }
    if (isStaff) {
      const jobs = [];
      const assign = async (promise, fn) => fn(await promise);
      jobs.push(assign(api("/api/settings"), (st) => { state.settings = st.settings || {}; }));
      if (hasPerm("dashboard")) jobs.push(assign(api("/api/dashboard"), (d) => { state.dashboard = d; }));
      if (hasPerm("view_sales")) {
        jobs.push(assign(api("/api/bills"), (b) => { state.bills = b.bills || []; }));
        jobs.push(assign(api("/api/quotations"), (q) => { state.quotations = q.quotations || []; }));
        jobs.push(assign(api("/api/payments-in"), (pi) => { state.paymentsIn = pi.payments_in || []; }));
        jobs.push(assign(api("/api/sales-vouchers"), (sv) => { state.salesVouchers = sv.vouchers || []; }));
      }
      if (hasPerm("parties") || hasPerm("sales") || hasPerm("purchases") || hasPerm("reports")) {
        jobs.push(assign(api("/api/customers"), (c) => { state.customers = c.customers || []; }));
      }
      if (hasPerm("parties")) {
        jobs.push(assign(api("/api/clients"), (cl) => { state.clients = cl.clients || []; }));
      }
      if (hasPerm("purchases") || hasPerm("reports")) {
        jobs.push(assign(api("/api/purchases"), (pu) => { state.purchases = pu.purchases || []; }));
        jobs.push(assign(api("/api/payments-out"), (po) => { state.paymentsOut = po.payments_out || []; }));
        jobs.push(assign(api("/api/purchase-vouchers"), (pv) => { state.purchaseVouchers = pv.vouchers || []; }));
      }
      if (hasPerm("expenses") || hasPerm("reports")) {
        jobs.push(assign(api("/api/expenses"), (ex) => { state.expenses = ex.expenses || []; }));
        jobs.push(assign(api("/api/manufacturer-costs"), (mc) => { state.mfgCosts = mc.costs || []; }));
      }
      if (hasPerm("reports") || hasPerm("sales") || hasPerm("purchases") || hasPerm("expenses")) {
        jobs.push(assign(api("/api/cash-bank"), (cb) => { state.cashBank = cb; }).catch(() => {}));
      }
      if (hasPerm("view_sales")) {
        jobs.push(assign(api("/api/automated-bills"), (ab) => { state.automatedBills = ab.automated_bills || []; }).catch(() => {}));
      }
      await Promise.all(jobs);
      state.offlineMode = false;
      state.lastSyncedAt = new Date().toISOString();
      await saveAuthCache(state.user, state.token).catch(() => {});
      await sync.persistStateSnapshot();
      await sync.applyPendingOutboxToState();
    }
  } catch (err) {
    if (isStaff && sync.isNetworkError(err)) {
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
    shared_ledger: "parties",
    inventory: "items",
    bills: "sales",
    quotations: "sales",
    payments_in: "sales",
    sales_returns: "sales",
    credit_notes: "sales",
    delivery_challans: "sales",
    proforma_invoices: "sales",
    purchases: "purchases",
    payments_out: "purchases",
    purchase_returns: "purchases",
    debit_notes: "purchases",
    purchase_orders: "purchases",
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
  if (tab === "cash_bank" && navigator.onLine && !state.offlineMode) {
    await cashBank.loadCashBank().catch(() => {});
  }
  if (tab === "automated_bills" && navigator.onLine && !state.offlineMode) {
    await automatedBills.loadAutomatedBills().catch(() => {});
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
  const canParty = hasPerm("parties") || hasPerm("sales");
  const canItem = hasPerm("inventory");
  const canSales = hasPerm("sales");
  const canPurch = hasPerm("purchases");
  const canExp = hasPerm("expenses");
  return `<div id="${id}" class="create-dropdown" style="display:none;max-height:70vh;overflow-y:auto;">
    ${canParty || canItem ? `<div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">GENERAL</div>` : ""}
    ${canParty ? `<button onclick="closeCreateMenus();openAddCustomerModal()">Create Party</button>` : ""}
    ${canItem ? `<button onclick="closeCreateMenus();openAddSkuModal(false)">Create Item</button>` : ""}
    ${canSales ? `<div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">SALES TRANSACTIONS</div>
    <button onclick="closeCreateMenus();openCreateBillModal('B2C')">Sales Invoice</button>
    <button onclick="closeCreateMenus();openCreatePaymentInModal()">Payment In</button>
    <button onclick="closeCreateMenus();openCreateQuoteModal()">Quotation / Estimate</button>
    <button onclick="closeCreateMenus();openCreateVoucherModal('SALES_RETURN')">Sales Return</button>
    <button onclick="closeCreateMenus();openCreateVoucherModal('CREDIT_NOTE')">Credit Note</button>
    <button onclick="closeCreateMenus();openCreateVoucherModal('DELIVERY_CHALLAN')">Delivery Challan</button>
    <button onclick="closeCreateMenus();openCreateVoucherModal('PROFORMA')">Proforma Invoice</button>` : ""}
    ${canPurch || canExp ? `<div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">PURCHASES &amp; EXPENSES</div>` : ""}
    ${canPurch ? `<button onclick="closeCreateMenus();openCreatePurchaseModal()">Purchase Invoice</button>
    <button onclick="closeCreateMenus();openRecordPaymentOutModal()">Payment Out</button>
    <button onclick="closeCreateMenus();openCreatePurchaseVoucherModal('PURCHASE_RETURN')">Purchase Return</button>
    <button onclick="closeCreateMenus();openCreatePurchaseVoucherModal('DEBIT_NOTE')">Debit Note</button>
    <button onclick="closeCreateMenus();openCreatePurchaseVoucherModal('PURCHASE_ORDER')">Purchase Order</button>` : ""}
    ${canExp ? `<button onclick="closeCreateMenus();openExpenseModal()">Expense</button>
    <button onclick="closeCreateMenus();openMfgCostModal()">Label Printing Cost</button>` : ""}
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
    ["Alt + S / I", "Create Sales Invoice"],
    ["Alt + B", "Record Payment In"],
    ["Alt + Q", "Create Quotation"],
    ["Alt + R", "Create Sales Return"],
    ["Alt + C", "Issue Credit Note"],
    ["Alt + P", "Create Purchase Invoice"],
    ["Alt + O", "Record Payment Out"],
    ["Alt + E", "Record Expense"],
    ["Alt + Y", "Create Party"],
    ["Alt + M", "Create Item"],
    ["Alt + K", "Open POS Billing"],
  ];
  openModal("Keyboard shortcuts", `<p class="shortcut-panel-hint">Press <kbd>Alt</kbd> to open or close the shortcuts panel.</p><div class="shortcut-panel-list">${shortcuts.map(([keys, label]) => `<div class="shortcut-panel-row"><span>${esc(label)}</span><kbd>${esc(keys)}</kbd></div>`).join("")}</div>`);
}

export function handleGlobalShortcut(event) {
  const isStaff = state.user && state.user.role !== "client";
  if (event.key === "Alt" && !event.repeat && isStaff) {
    event.preventDefault();
    if (document.querySelector(".shortcut-panel-list")) closeModal();
    else if (!document.querySelector(".modal-backdrop")) openKeyboardShortcutPanel();
    return;
  }
  if (!event.altKey || event.ctrlKey || event.metaKey || !isStaff || event.repeat) return;
  if (event.target?.closest?.("input, textarea, select, [contenteditable='true']") || document.querySelector(".modal-backdrop")) return;
  const actions = {
    s: hasPerm("sales") ? createInvoiceDirect : null,
    i: hasPerm("sales") ? createInvoiceDirect : null,
    b: hasPerm("sales") ? () => salesVouchers.openCreatePaymentInModal() : null,
    r: hasPerm("sales") ? () => salesVouchers.openCreateVoucherModal("SALES_RETURN") : null,
    c: hasPerm("sales") ? () => salesVouchers.openCreateVoucherModal("CREDIT_NOTE") : null,
    p: hasPerm("purchases") ? purchases.openCreatePurchaseModal : null,
    o: hasPerm("purchases") ? () => purchases.openRecordPaymentOutModal() : null,
    e: hasPerm("expenses") ? expenses.openExpenseModal : null,
    q: hasPerm("sales") ? sales.openCreateQuoteModal : null,
    y: hasPerm("parties") ? parties.openAddCustomerModal : null,
    m: hasPerm("inventory") ? () => inventory.openAddSkuModal(false) : null,
    k: hasPerm("sales") ? () => switchTab("pos") : null,
  };
  const action = actions[event.key.toLowerCase()];
  if (action) {
    event.preventDefault();
    action();
  }
}

export function renderApp() {
  const isStaff = state.user.role !== "client";
  const pendingCount = state.orders.filter((o) => o.status === "PENDING").length;
  const bizName = state.settings.business_name || "Billeez";
  const roleLabel = String(state.user.role || "user").toUpperCase();
  const subTag = isStaff ? `${roleLabel} • ${state.user.phone || state.user.username}` : state.user.full_name;
  const showRoadmap = state.settings.show_roadmap_modules === "1";
  const initials = bizName.split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "BZ";
  const syncLabel = state.offlineMode || !navigator.onLine
    ? `Offline • Sync (${state.pendingSyncCount || 0})`
    : `Sync with Mac (${state.pendingSyncCount || 0})`;

  let navHTML = "";
  if (isStaff) {
    const navIcon = (glyph) => `<span class="nav-icon" aria-hidden="true">${glyph}</span>`;
    const groupActive = {
      parties: state.tab === "customers" || state.tab === "shared_ledger",
      items: state.tab === "inventory",
      sales: ["bills", "bill_view", "quotations", "payments_in", "sales_returns", "credit_notes", "delivery_challans", "proforma_invoices"].includes(state.tab),
      purchases: ["purchases", "payments_out", "purchase_returns", "debit_notes", "purchase_orders"].includes(state.tab),
      staff: state.tab === "settings" && state.settingsTab === "users",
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
      ${hasPerm("dashboard") ? directItem("dashboard", "Dashboard", "▦") : ""}
      ${hasPerm("parties") ? navGroup("parties", "Parties", "♙", [["customers", "All Parties"], ["shared_ledger", "SharedLedger"]]) : ""}
      ${hasPerm("inventory") ? navGroup("items", "Items", "◇", [["inventory", "Inventory"], [null, "Godown (Warehouse)"]]) : ""}
      ${hasPerm("view_sales") ? navGroup("sales", "Sales", "▤", [["bills", "Sales Invoices"], ["quotations", "Quotation / Estimate"], ["payments_in", "Payment In"], ["sales_returns", "Sales Return"], ["credit_notes", "Credit Note"], ["delivery_challans", "Delivery Challan"], ["proforma_invoices", "Proforma Invoice"]]) : ""}
      ${hasPerm("purchases") ? navGroup("purchases", "Purchases", "▧", [["purchases", "Purchase Invoices"], ["payments_out", "Payment Out"], ["purchase_returns", "Purchase Return"], ["debit_notes", "Debit Note"], ["purchase_orders", "Purchase Orders"]]) : ""}
      ${hasPerm("expenses") ? directItem("expenses", "Expenses", "▤") : ""}
      ${hasPerm("reports") || hasPerm("sales") || hasPerm("purchases") ? directItem("cash_bank", "Cash & Bank", "▣") : ""}
      ${hasPerm("view_sales") ? directItem("automated_bills", "Automated Bills", "◷") : ""}
      ${hasPerm("sales") ? directItem("pos", "POS Billing", "▤") : ""}
      ${hasPerm("reports") ? directItem("reports", "Reports", "▥") : ""}
      ${showRoadmap ? `
        <div class="nav-section">COMING SOON / ROADMAP</div>
        ${directItem("module_einvoice", "E-Invoicing", "▤")}
        ${directItem("module_sms", "SMS Marketing", "▣")}` : ""}
      <div class="nav-section">WORKFLOWS</div>
      ${hasPerm("sales") || hasPerm("inventory") ? directItem("orders", "Client Orders", "♧", pendingCount) : ""}
      ${hasPerm("expenses") ? directItem("mfg_costs", "Label Printing Costs", "◷") : ""}
      ${hasPerm("settings") ? `<button class="nav-btn ${state.tab === "settings" && state.settingsTab === "users" ? "active" : ""}" onclick="state.settingsTab='users';switchTab('settings')"><span class="nav-icon" aria-hidden="true">👥</span><span class="nav-label">Manage Users</span></button>` : ""}`;
  } else {
    navHTML = [
      ["client_catalog", "Catalog & Place Order", "▦"],
      ["client_orders", "My Orders & OTP", "▤"],
    ]
      .map(([id, label, glyph]) => `<button class="nav-btn ${state.tab === id ? "active" : ""}" onclick="switchTab('${id}')"><span class="nav-icon" aria-hidden="true">${glyph}</span><span class="nav-label">${esc(label)}</span></button>`)
      .join("");
  }

  let bodyHTML = "";
  if (isStaff) {
    if (state.tab === "dashboard") bodyHTML = renderDashboard();
    else if (state.tab === "bills") bodyHTML = sales.renderBills(renderCreateDropdown);
    else if (state.tab === "bill_view") bodyHTML = sales.renderBillDetail();
    else if (state.tab === "purchases") bodyHTML = purchases.renderPurchases();
    else if (state.tab === "payments_out") bodyHTML = purchases.renderPaymentsOut();
    else if (state.tab === "purchase_returns") bodyHTML = purchaseVouchers.renderPurchaseVoucherRegister("PURCHASE_RETURN");
    else if (state.tab === "debit_notes") bodyHTML = purchaseVouchers.renderPurchaseVoucherRegister("DEBIT_NOTE");
    else if (state.tab === "purchase_orders") bodyHTML = purchaseVouchers.renderPurchaseVoucherRegister("PURCHASE_ORDER");
    else if (state.tab === "expenses") bodyHTML = expenses.renderExpenses();
    else if (state.tab === "inventory") bodyHTML = inventory.renderInventory();
    else if (state.tab === "orders") bodyHTML = inventory.renderAdminOrders();
    else if (state.tab === "quotations") bodyHTML = sales.renderQuotations();
    else if (state.tab === "payments_in") bodyHTML = salesVouchers.renderPaymentsIn();
    else if (state.tab === "sales_returns") bodyHTML = salesVouchers.renderVoucherRegister("SALES_RETURN");
    else if (state.tab === "credit_notes") bodyHTML = salesVouchers.renderVoucherRegister("CREDIT_NOTE");
    else if (state.tab === "delivery_challans") bodyHTML = salesVouchers.renderVoucherRegister("DELIVERY_CHALLAN");
    else if (state.tab === "proforma_invoices") bodyHTML = salesVouchers.renderVoucherRegister("PROFORMA");
    else if (state.tab === "mfg_costs") bodyHTML = reports.renderMfgCosts();
    else if (state.tab === "reports") bodyHTML = reports.renderReports();
    else if (state.tab === "cash_bank") bodyHTML = cashBank.renderCashBank();
    else if (state.tab === "automated_bills") bodyHTML = automatedBills.renderAutomatedBills();
    else if (state.tab === "pos") bodyHTML = pos.renderPosBilling();
    else if (state.tab === "customers") bodyHTML = parties.renderCustomers();
    else if (state.tab === "shared_ledger") bodyHTML = parties.renderSharedLedger();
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
      ${isStaff ? `<button class="btn btn-sm ${state.pendingSyncCount ? "btn-primary" : "btn-outline"}" onclick="openSyncCenterModal()">${state.offlineMode || !navigator.onLine ? "Offline" : "Sync"} (${state.pendingSyncCount || 0})</button>` : `<span></span>`}
    </div>
    <div class="layout ${state.mobileNavOpen ? "mobile-nav-open" : ""}">
      <div class="mobile-nav-backdrop" onclick="toggleMobileNav()"></div>
      <aside class="sidebar no-print">
        <div class="sidebar-top">
          <div class="sidebar-brand">
            <div class="brand-avatar">${esc(initials)}</div>
            <div>
              <div class="title">${esc(bizName)}</div>
              <div class="role-tag">${esc(subTag)}</div>
            </div>
          </div>
          ${isStaff && (hasPerm("sales") || hasPerm("purchases") || hasPerm("expenses") || hasPerm("parties")) ? `
            <div class="create-invoice-wrap">
              <div class="create-invoice-split">
                <button class="create-invoice-btn" onclick="createInvoiceDirect()">+ Create Sales Invoice</button>
                <button class="create-invoice-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-sidebar')">▾</button>
              </div>
              ${renderCreateDropdown("create-dd-sidebar")}
            </div>` : ""}
        </div>
        <div class="nav-scroll">${navHTML}</div>
        <div class="sidebar-footer">
          ${isStaff ? `<button class="nav-btn" onclick="openSyncCenterModal()"><span class="nav-icon" aria-hidden="true">↻</span><span class="nav-label">${esc(syncLabel)}</span></button>` : ""}
          ${hasPerm("settings") ? `<button class="nav-btn ${state.tab === "settings" ? "active" : ""}" onclick="state.settingsTab='company';switchTab('settings')"><span class="nav-icon" aria-hidden="true">⚙</span><span class="nav-label">Settings</span></button>` : ""}
          <button class="nav-btn signout-btn" onclick="logout()"><span class="nav-icon" aria-hidden="true">↪</span><span class="nav-label">Sign Out</span></button>
          <div class="sidebar-trust">100% Secure • Billeez Local PWA</div>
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
      state.tab = defaultTabForUser(state.user);
      await loadAll();
      renderApp();
      return;
    } catch (err) {
      if (sync.isNetworkError(err)) {
        const cachedAuth = await loadAuthCache().catch(() => null);
        if (cachedAuth?.user) {
          state.user = cachedAuth.user;
          state.tab = defaultTabForUser(state.user);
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
  if (state.user && state.user.role !== "client") sync.syncWithMac(false);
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
  triggerRender,
  triggerLoadAll,
  toggleLoginPasswordVisibility,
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
  selectDashChartBar,
  toggleOverviewPrivacy,
  toast,
  ...sales,
  ...salesVouchers,
  ...inventory,
  ...parties,
  ...purchases,
  ...purchaseVouchers,
  ...expenses,
  ...reports,
  ...cashBank,
  ...automatedBills,
  ...pos,
  ...settings,
  ...client,
  ...sync,
});

window.addEventListener("hashchange", init);
window.addEventListener("keydown", handleGlobalShortcut);
init();
