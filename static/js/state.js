/* Shared state, formatting, modal, toast, and API helpers */

export const state = {
  token: localStorage.getItem("vb_token") || "",
  user: null,
  tab: "dashboard",
  billFilter: "ALL",
  billPaymentFilter: "TOTAL",
  billPeriod: "ALL",
  billCustomStart: "",
  billCustomEnd: "",
  billSearch: "",
  hideOverviewBalances: localStorage.getItem("billeez_hide_balances") === "1",
  settingsTab: "company",
  navigationExpanded: {},
  partyFilter: "ALL",
  partySearch: "",
  partySelectedKey: "",
  partyDetailTab: "transactions",
  products: [],
  bills: [],
  purchases: [],
  paymentsOut: [],
  expenses: [],
  orders: [],
  quotations: [],
  paymentsIn: [],
  salesVouchers: [],
  purchaseVouchers: [],
  customers: [],
  clients: [],
  mfgCosts: [],
  ledger: [],
  settings: {},
  dashboard: null,
  report: null,
  cart: {},
  billViewId: null,
  dashChartMode: "monthly",
  dashChartSelectedIdx: null,
  payInSearch: "",
  voucherFilter: "OPEN",
  voucherSearch: "",
  purchaseFilter: "ALL",
  purchaseSearch: "",
  purchaseVoucherFilter: "OPEN",
  purchaseVoucherSearch: "",
  partyCategory: "ALL",
  sharedLedgerKey: "",
  inventorySearch: "",
  inventoryCategory: "ALL",
  inventoryLowStockOnly: false,
  inventorySelectedId: null,
  inventoryDetailTab: "details",
  expenseCategory: "ALL",
  expenseSearch: "",
  offlineMode: false,
  pendingSyncCount: 0,
  lastSyncedAt: "",
  mobileNavOpen: false,
};

let renderAppFn = () => {};
let loadAllFn = async () => {};

export function registerAppHooks({ renderApp, loadAll }) {
  renderAppFn = renderApp;
  loadAllFn = loadAll;
}

export function triggerRender() {
  renderAppFn();
}

export async function triggerLoadAll() {
  return loadAllFn();
}

export const fmtINR = (n) =>
  "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function maskINR(n, masked = false) {
  return masked ? "₹ ••••••" : fmtINR(n);
}

export function hasPerm(perm) {
  const u = state.user;
  if (!u) return false;
  if (u.role === "admin" && perm !== "client_portal") return true;
  const perms = new Set(u.permissions || []);
  if (perm === "view_sales") return perms.has("view_sales") || perms.has("sales");
  return perms.has(perm);
}

export function isAiScanEnabled() {
  return state.settings?.ai_scan_enabled === "1" || Boolean((state.settings?.gemini_api_key || "").trim());
}

export function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function toast(msg, isError = false) {
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  document.getElementById("toast-root")?.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

export async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers["Authorization"] = `Bearer ${state.token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function openModal(title, html) {
  document.getElementById("modal-root").innerHTML = `
    <div class="modal-backdrop" onclick="if(event.target===this) closeModal()">
      <div class="modal">
        <div class="modal-header">
          <h3>${esc(title)}</h3>
          <button class="btn btn-sm btn-outline" onclick="closeModal()">Close</button>
        </div>
        ${html}
      </div>
    </div>`;
}

export function closeModal() {
  document.getElementById("modal-root").innerHTML = "";
}

export function copyLink(type, token) {
  const url = `${window.location.origin}/#/view/${type}/${token}`;
  navigator.clipboard?.writeText(url)
    .then(() => toast("Public link copied to clipboard!"))
    .catch(() => prompt("Copy public link:", url));
}
