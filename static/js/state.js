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
  expensePeriod: "ALL",
  expenseCustomStart: "",
  expenseCustomEnd: "",
  expenseSearch: "",
  payInPeriod: "ALL",
  voucherPeriod: "ALL",
  purchasePeriod: "ALL",
  payOutPeriod: "ALL",
  payOutSearch: "",
  pvPeriod: "ALL",
  partyTxPeriod: "ALL",
  partyTxCustomStart: "",
  partyTxCustomEnd: "",
  partyTxType: "ALL",
  partyTxStatus: "ALL",
  partyTxSearch: "",
  partyLedgerPeriod: "ALL",
  partyLedgerCustomStart: "",
  partyLedgerCustomEnd: "",
  partyItemsPeriod: "ALL",
  partyItemsCustomStart: "",
  partyItemsCustomEnd: "",
  partyItemsSearch: "",
  sharedLedgerPeriod: "ALL",
  sharedLedgerCustomStart: "",
  sharedLedgerCustomEnd: "",
  sharedLedgerType: "ALL",
  invFilterMode: "ALL",
  invTypeFilter: "ALL",
  invStockPeriod: "ALL",
  invStockCustomStart: "",
  invStockCustomEnd: "",
  invStockType: "ALL",
  invPartyPeriod: "ALL",
  invPartyCustomStart: "",
  invPartyCustomEnd: "",
  invPartySearch: "",
  invPartyRole: "ALL",
  cashBank: null,
  cbAccountId: "ALL",
  cbPeriod: "ALL",
  cbCustomStart: "",
  cbCustomEnd: "",
  cbSearch: "",
  cbTypeFilter: "ALL",
  automatedBills: [],
  autoSearch: "",
  autoStatusFilter: "ALL",
  autoPeriod: "ALL",
  auditLogs: [],
  auditSearch: "",
  auditPeriod: "ALL",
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

export const PERIOD_OPTIONS = [
  ["TODAY", "Today"],
  ["YESTERDAY", "Yesterday"],
  ["THIS_WEEK", "This week"],
  ["LAST_WEEK", "Last week"],
  ["LAST_7", "Last 7 days"],
  ["THIS_MONTH", "This month"],
  ["PREVIOUS_MONTH", "Previous month"],
  ["30D", "Last 30 days"],
  ["THIS_QUARTER", "This quarter"],
  ["PREVIOUS_QUARTER", "Previous quarter"],
  ["THIS_FY", "Current fiscal year"],
  ["LAST_FY", "Previous fiscal year"],
  ["LAST_365", "Last 365 days"],
  ["ALL", "All dates"],
  ["CUSTOM", "Custom"],
];

export function periodStartDate(period, customStart = "") {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const monday = (d) => { const v = new Date(d); v.setDate(v.getDate() - ((v.getDay() + 6) % 7)); return v; };
  if (period === "YESTERDAY") start.setDate(start.getDate() - 1);
  else if (period === "THIS_WEEK") return monday(start);
  else if (period === "LAST_WEEK") { const lm = monday(start); lm.setDate(lm.getDate() - 7); return lm; }
  else if (period === "LAST_7") start.setDate(start.getDate() - 6);
  else if (period === "THIS_MONTH") start.setDate(1);
  else if (period === "PREVIOUS_MONTH") { start.setDate(1); start.setMonth(start.getMonth() - 1); }
  else if (period === "30D") start.setDate(start.getDate() - 29);
  else if (period === "THIS_QUARTER") start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1);
  else if (period === "PREVIOUS_QUARTER") start.setMonth(Math.floor(start.getMonth() / 3) * 3 - 3, 1);
  else if (period === "THIS_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() : start.getFullYear() - 1, 3, 1);
  else if (period === "LAST_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() - 1 : start.getFullYear() - 2, 3, 1);
  else if (period === "LAST_365") start.setDate(start.getDate() - 364);
  else if (period === "CUSTOM") return customStart ? new Date(`${customStart}T00:00:00`) : null;
  else if (period === "TODAY") return start;
  else return null;
  return start;
}

export function dateMatchesPeriod(dateStr, period = "ALL", customStart = "", customEnd = "") {
  if (!period || period === "ALL") return true;
  const iso = String(dateStr || "").slice(0, 10);
  if (!iso) return false;
  const dt = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return false;
  const start = periodStartDate(period, customStart);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  let end = new Date(9999, 11, 31);
  if (period === "TODAY") end = today;
  else if (period === "YESTERDAY" && start) { end = new Date(start); end.setHours(23, 59, 59, 999); }
  else if ((period === "THIS_WEEK" || period === "LAST_WEEK") && start) { end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(23, 59, 59, 999); }
  else if (period === "PREVIOUS_MONTH" && start) end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
  else if ((period === "THIS_QUARTER" || period === "PREVIOUS_QUARTER") && start) end = new Date(start.getFullYear(), start.getMonth() + 3, 0, 23, 59, 59, 999);
  else if (period === "LAST_FY" && start) end = new Date(start.getFullYear() + 1, 2, 31, 23, 59, 59, 999);
  else if (period === "CUSTOM") end = customEnd ? new Date(`${customEnd}T23:59:59`) : new Date(9999, 11, 31);
  else if (start && !["30D", "LAST_7", "LAST_365"].includes(period)) end = today;
  return (!start || dt >= start) && dt <= end;
}

export function renderPeriodSelectHTML(value, onchangeExpr, ariaLabel = "Date range") {
  return `<select aria-label="${esc(ariaLabel)}" class="invoice-filter" onchange="${onchangeExpr}">${PERIOD_OPTIONS.map(([k, lbl]) => `<option value="${k}" ${value === k ? "selected" : ""}>${esc(lbl)}</option>`).join("")}</select>`;
}

export function resetDraftObject(target, next) {
  Object.keys(target).forEach((k) => delete target[k]);
  Object.assign(target, next || {});
  return target;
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
