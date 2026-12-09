/* Sales invoices, invoice composer/editor, delivery confirmation, and quotations */
import { api, closeModal, copyLink, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate, renderImportedInvoiceDocument, renderPrintableBillHTML } from "../print.js";
import { matchCatalogProduct, matchPartyByNameOrGstin, runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

let showBillBulkMenu = false;
export let draftBillItems = [];
export let draftBillForm = {};
let createBillPreview = false;
let editingBillId = null;
let pendingSalesScanFile = null;

export function billPeriodStart(period) {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const monday = (date) => {
    const value = new Date(date);
    value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
    return value;
  };
  if (period === "YESTERDAY") start.setDate(start.getDate() - 1);
  else if (period === "THIS_WEEK") return monday(start);
  else if (period === "LAST_WEEK") { const lastMonday = monday(start); lastMonday.setDate(lastMonday.getDate() - 7); return lastMonday; }
  else if (period === "LAST_7") start.setDate(start.getDate() - 6);
  else if (period === "THIS_MONTH") start.setDate(1);
  else if (period === "PREVIOUS_MONTH") { start.setDate(1); start.setMonth(start.getMonth() - 1); }
  else if (period === "30D") start.setDate(start.getDate() - 29);
  else if (period === "THIS_QUARTER") start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1);
  else if (period === "PREVIOUS_QUARTER") start.setMonth(Math.floor(start.getMonth() / 3) * 3 - 3, 1);
  else if (period === "THIS_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() : start.getFullYear() - 1, 3, 1);
  else if (period === "LAST_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() - 1 : start.getFullYear() - 2, 3, 1);
  else if (period === "LAST_365") start.setDate(start.getDate() - 364);
  else if (period === "CUSTOM") return state.billCustomStart ? new Date(`${state.billCustomStart}T00:00:00`) : null;
  else if (period === "TODAY") return start;
  else return null;
  return start;
}

export function getBillListBase() {
  const start = billPeriodStart(state.billPeriod);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  let end = new Date(9999, 11, 31);
  if (state.billPeriod === "TODAY") end = today;
  else if (state.billPeriod === "YESTERDAY") { end = new Date(start); end.setHours(23, 59, 59, 999); }
  else if (state.billPeriod === "THIS_WEEK" || state.billPeriod === "LAST_WEEK") { end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(23, 59, 59, 999); }
  else if (state.billPeriod === "PREVIOUS_MONTH") end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
  else if (state.billPeriod === "THIS_QUARTER" || state.billPeriod === "PREVIOUS_QUARTER") end = new Date(start.getFullYear(), start.getMonth() + 3, 0, 23, 59, 59, 999);
  else if (state.billPeriod === "LAST_FY") end = new Date(start.getFullYear() + 1, 2, 31, 23, 59, 59, 999);
  else if (state.billPeriod === "CUSTOM") end = state.billCustomEnd ? new Date(`${state.billCustomEnd}T23:59:59`) : new Date(9999, 11, 31);
  else if (start && !["30D", "LAST_7", "LAST_365"].includes(state.billPeriod)) end = today;
  return state.bills.filter((bill) => {
    const date = new Date(`${bill.bill_date}T00:00:00`);
    const typeMatches = state.billFilter === "ALL" || bill.bill_type === state.billFilter;
    return typeMatches && (!start || (date >= start && date <= end));
  });
}

export function getVisibleBills() {
  const base = getBillListBase();
  const search = (state.billSearch || "").trim().toLocaleLowerCase();
  return base.filter((bill) => {
    const payMatches = state.billPaymentFilter === "TOTAL" ||
      (state.billPaymentFilter === "UNPAID" ? !["PAID", "CANCELLED"].includes(bill.payment_status) : bill.payment_status === state.billPaymentFilter);
    const text = [bill.bill_number, bill.customer_name, bill.customer_phone, bill.customer_gstin, bill.bill_type, bill.payment_status, bill.delivery_status].join(" ").toLocaleLowerCase();
    return payMatches && (!search || text.includes(search));
  });
}

export const moneyTotal = (bills) => bills.reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);

export function formatBillDueIn(bill) {
  if (!bill.due_date) return "—";
  const due = new Date(`${bill.due_date}T00:00:00`);
  if (Number.isNaN(due.getTime())) return "—";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (days === 0) return "Due today";
  if (days > 0) return `${days} day${days === 1 ? "" : "s"}`;
  return `${Math.abs(days)} day${days === -1 ? "" : "s"} overdue`;
}

export function openBillDetail(id) {
  state.billViewId = Number(id);
  state.tab = "bill_view";
  state.navigationExpanded.sales = true;
  triggerRender();
}

export function backToBills() {
  state.billViewId = null;
  state.tab = "bills";
  triggerRender();
}

export function renderBillDetail() {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(state.billViewId));
  if (!bill) return `<div class="topbar"><h2>Invoice not found</h2><button class="btn btn-outline" onclick="backToBills()">Back to Sales Invoices</button></div>`;
  if (bill.is_imported_summary) {
    const statusLabel = bill.payment_status === "PAID" ? "Paid" : bill.payment_status === "PARTIAL" ? "Partially Paid" : "Unpaid";
    let sourceInvoiceLink = "";
    try {
      const sourceUrl = new URL(bill.source_invoice_link);
      if (sourceUrl.protocol === "https:" && ["mybillbook.in", "www.mybillbook.in"].includes(sourceUrl.hostname)) sourceInvoiceLink = sourceUrl.href;
    } catch {}
    const hasPdfDetails = bill.has_imported_pdf_details && bill.invoice_details;
    return `<div class="bill-detail-page">
      <div class="bill-detail-header no-print"><button class="btn btn-outline" onclick="backToBills()">← Sales Invoices</button>
        <div class="bill-detail-heading"><div><small>IMPORTED SALES SUMMARY</small><h2>${esc(bill.bill_number)}</h2></div><span class="badge ${bill.payment_status === "PAID" ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${statusLabel}</span></div>
      </div>
      <div class="bill-detail-layout"><div class="bill-detail-document">${hasPdfDetails ? renderImportedInvoiceDocument(bill) : `<section class="doc-sheet"><h2>${esc(bill.customer_name)}</h2><p>Invoice date: ${esc(formatBillDate(bill.bill_date))}</p><p>Due date: ${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</p><hr><div class="bill-history-stat"><span>Invoice amount</span><strong>${fmtINR(bill.grand_total)}</strong></div><div class="bill-history-stat"><span>Amount received</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div><div class="bill-history-total"><span>Balance amount</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div></section>`}</div>
        <aside class="bill-payment-history"><div class="bill-payment-history-head"><div><small>IMPORTED FROM MYBILLBOOK</small><h3>${hasPdfDetails ? "Original invoice details" : "Historical summary"}</h3></div><span class="badge badge-pending">Delivery unknown</span></div><p class="muted">${hasPdfDetails ? "Invoice items, tax, business details, and totals were extracted from the original PDF. Payment status is retained from the summary export. This record is read-only, and its balance stays outside To Collect because delivery cannot be confirmed." : "The source export did not include item lines, tax breakdown, customer type, or delivery status. This record is read-only. Its unpaid balance is excluded from To Collect because delivery cannot be confirmed from this export."}</p><div class="bill-history-meta"><span>Payment type</span><strong>${esc(bill.payment_mode || "—")}</strong><span>Source file</span><strong>${esc(bill.source_file || "—")}</strong>${hasPdfDetails ? `<span>PDF detail</span><strong>Imported ${esc(bill.invoice_details.source || "")}</strong>` : ""}</div>${sourceInvoiceLink ? `<p><a class="btn btn-outline" href="${esc(sourceInvoiceLink)}" target="_blank" rel="noopener noreferrer">Open original invoice</a></p>` : ""}</aside>
      </div></div>`;
  }
  const isPaid = String(bill.payment_status || "").toUpperCase() === "PAID";
  const isDelivered = String(bill.delivery_status || "").toUpperCase() === "DELIVERED";
  const statusLabel = bill.payment_status === "PARTIAL" ? "Partially Paid" : isPaid ? "Paid" : "Unpaid";
  return `<div class="bill-detail-page">
    <div class="bill-detail-header no-print">
      <button class="btn btn-outline" onclick="backToBills()">← Sales Invoices</button>
      <div class="bill-detail-heading"><div><small>SALES INVOICE</small><h2>${esc(bill.bill_number)}</h2></div><span class="badge ${isPaid ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${statusLabel}</span></div>
      <div class="bill-detail-actions">
        <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='block';document.getElementById('paper-slip-view').style.display='none'">Invoice</button>
        <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='none';document.getElementById('paper-slip-view').style.display='block'">Paper Slip</button>
        <button class="btn btn-outline" onclick="window.print()">Print / Save PDF</button>
        <button class="btn btn-outline" onclick="copyLink('bill','${esc(bill.public_token)}')">Copy public link</button>
        ${!isDelivered ? `<button class="btn btn-outline" onclick="openDeliveryModal(${bill.id}, '${esc(bill.bill_number)}')">Confirm delivery</button>` : `<span class="badge badge-delivered">Delivered</span>`}
        ${!isPaid ? `<button class="btn btn-outline" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
        <button class="btn btn-primary" onclick="openEditBillModal(${bill.id})">Edit Invoice</button>
      </div>
    </div>
    <div class="bill-detail-layout">
      <div class="bill-detail-document">${renderPrintableBillHTML(bill, state.settings, true)}</div>
      <aside class="bill-payment-history no-print"><div class="bill-payment-history-head"><div><small>PAYMENT HISTORY</small><h3>${esc(bill.bill_number)}</h3></div><span class="badge ${isDelivered ? "badge-delivered" : "badge-pending"}">${isDelivered ? "Delivered" : "Pending delivery"}</span></div>
        <div class="bill-history-stat"><span>Invoice amount</span><strong>${fmtINR(bill.grand_total)}</strong></div>
        <div class="bill-history-stat"><span>Amount received</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div>
        <div class="bill-history-total"><span>Balance amount</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div>
        <div class="bill-history-meta"><span>Invoice date</span><strong>${esc(formatBillDate(bill.bill_date))}</strong><span>Due date</span><strong>${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</strong><span>Payment mode</span><strong>${esc(bill.payment_mode || "—")}</strong></div>
        ${!isPaid ? `<button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px;" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
      </aside>
    </div>
  </div>`;
}

export function renderBills(renderCreateDropdownFn) {
  const base = getBillListBase();
  const filtered = getVisibleBills();
  const paid = base.filter((b) => b.payment_status === "PAID");
  const unpaid = base.filter((b) => !["PAID", "CANCELLED"].includes(b.payment_status));
  const cancelled = base.filter((b) => b.payment_status === "CANCELLED");
  const rows = filtered
    .map((b) => {
      const paymentLabel = b.payment_status === "PARTIAL" ? "Partially Paid" : b.payment_status === "PAID" ? "Paid" : "Unpaid";
      const statusClass = b.payment_status === "PAID" ? "badge-paid" : b.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid";
      const searchText = [b.bill_number, b.customer_name, b.customer_phone, b.customer_gstin, b.bill_type, b.payment_status, b.delivery_status].join(" ").toLocaleLowerCase();
      return `
      <tr class="invoice-row-clickable" data-bill-row data-bill-id="${b.id}" data-search="${esc(searchText)}" onclick="handleBillRowClick(event, ${b.id})">
        <td class="select-cell">${b.is_imported_summary ? "—" : `<input type="checkbox" aria-label="Select invoice ${esc(b.bill_number)}" value="${b.id}" />`}</td>
        <td class="invoice-date-cell">${esc(formatBillDate(b.bill_date))}</td>
        <td><strong>${esc(b.bill_number)}</strong>${b.is_imported_summary ? `<br><small class="muted">Imported summary</small>` : ""}</td>
        <td><strong>${esc(b.customer_name)}</strong>${b.customer_gstin ? `<br><small class="muted">GSTIN: ${esc(b.customer_gstin)}</small>` : ""}</td>
        <td class="due-cell">${esc(formatBillDueIn(b))}</td>
        <td class="invoice-amount"><strong>${fmtINR(b.grand_total)}</strong>${b.payment_status !== "PAID" ? `<small>${fmtINR(billOutstandingAmount(b))} due</small>` : ""}</td>
        <td><span class="badge ${statusClass}">${paymentLabel}</span><small class="invoice-delivery ${b.delivery_status === "DELIVERED" ? "text-success" : ""}">${b.delivery_status === "DELIVERED" ? "Delivered" : b.is_imported_summary ? "Delivery unknown" : "Delivery pending"}</small></td>
        <td class="invoice-actions-cell">
          <div class="bill-actions-wrap">
            <button class="icon-action" aria-label="Actions for ${esc(b.bill_number)}" onclick="event.stopPropagation();toggleBillActions(${b.id})">⋮</button>
            <div class="bill-actions-menu" id="bill-actions-${b.id}">
              <button onclick="event.stopPropagation();openBillDetail(${b.id})">${b.is_imported_summary ? "View imported summary" : "View Invoice"}</button>
              ${!b.is_imported_summary ? `<button onclick="event.stopPropagation();openEditBillModal(${b.id})">Edit Invoice</button>
              <button onclick="event.stopPropagation();copyLink('bill','${esc(b.public_token)}')">Copy public link</button>
              ${b.delivery_status !== "DELIVERED" ? `<button onclick="event.stopPropagation();openDeliveryModal(${b.id}, '${esc(b.bill_number)}')">Confirm delivery</button>` : ""}
              ${b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();openBillPaymentModal(${b.id})">Record payment</button>` : ""}
              ${b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();markBillPaid(${b.id})">Mark as paid</button>` : ""}` : ""}
            </div>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  const statCard = (key, label, amount, tone) => `<button class="invoice-stat ${tone} ${state.billPaymentFilter === key ? "selected" : ""}" onclick="state.billPaymentFilter='${key}';renderApp()"><span>${label}</span><strong>${fmtINR(amount)}</strong></button>`;
  const emptyText = state.bills.length ? "No invoices match these filters." : "No invoices created yet.";

  return `
    <div class="topbar">
      <h2>Sales Invoices</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>
        <button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid">
      ${statCard("TOTAL", "Total Sales", moneyTotal(base), "stat-total")}
      ${statCard("PAID", "Paid", moneyTotal(paid), "stat-paid")}
      ${statCard("UNPAID", "Unpaid", unpaid.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0), "stat-unpaid")}
      ${statCard("CANCELLED", "Cancelled", moneyTotal(cancelled), "stat-cancelled")}
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input id="bill-search" type="search" placeholder="Search invoice or party" value="${esc(state.billSearch)}" oninput="state.billSearch=this.value;applyBillSearch()" /></label>
      <select aria-label="Invoice date range" class="invoice-filter" onchange="state.billPeriod=this.value;renderApp()">
        <option value="TODAY" ${state.billPeriod === "TODAY" ? "selected" : ""}>Today</option>
        <option value="YESTERDAY" ${state.billPeriod === "YESTERDAY" ? "selected" : ""}>Yesterday</option>
        <option value="THIS_WEEK" ${state.billPeriod === "THIS_WEEK" ? "selected" : ""}>This week</option>
        <option value="LAST_WEEK" ${state.billPeriod === "LAST_WEEK" ? "selected" : ""}>Last week</option>
        <option value="LAST_7" ${state.billPeriod === "LAST_7" ? "selected" : ""}>Last 7 days</option>
        <option value="THIS_MONTH" ${state.billPeriod === "THIS_MONTH" ? "selected" : ""}>This month</option>
        <option value="PREVIOUS_MONTH" ${state.billPeriod === "PREVIOUS_MONTH" ? "selected" : ""}>Previous month</option>
        <option value="30D" ${state.billPeriod === "30D" ? "selected" : ""}>Last 30 days</option>
        <option value="THIS_QUARTER" ${state.billPeriod === "THIS_QUARTER" ? "selected" : ""}>This quarter</option>
        <option value="PREVIOUS_QUARTER" ${state.billPeriod === "PREVIOUS_QUARTER" ? "selected" : ""}>Previous quarter</option>
        <option value="THIS_FY" ${state.billPeriod === "THIS_FY" ? "selected" : ""}>Current fiscal year</option>
        <option value="LAST_FY" ${state.billPeriod === "LAST_FY" ? "selected" : ""}>Previous fiscal year</option>
        <option value="LAST_365" ${state.billPeriod === "LAST_365" ? "selected" : ""}>Last 365 days</option>
        <option value="ALL" ${state.billPeriod === "ALL" ? "selected" : ""}>All dates</option>
        <option value="CUSTOM" ${state.billPeriod === "CUSTOM" ? "selected" : ""}>Custom</option>
      </select>
      <select aria-label="Invoice type" class="invoice-filter" onchange="state.billFilter=this.value;renderApp()">
        <option value="ALL" ${state.billFilter === "ALL" ? "selected" : ""}>All types</option>
        <option value="B2B" ${state.billFilter === "B2B" ? "selected" : ""}>B2B</option>
        <option value="B2C" ${state.billFilter === "B2C" ? "selected" : ""}>B2C</option>
      </select>
      <select aria-label="Invoice payment status" class="invoice-filter" onchange="state.billPaymentFilter=this.value;renderApp()">
        <option value="TOTAL" ${state.billPaymentFilter === "TOTAL" ? "selected" : ""}>All statuses</option>
        <option value="PAID" ${state.billPaymentFilter === "PAID" ? "selected" : ""}>Paid</option>
        <option value="UNPAID" ${state.billPaymentFilter === "UNPAID" ? "selected" : ""}>Unpaid</option>
        <option value="PARTIAL" ${state.billPaymentFilter === "PARTIAL" ? "selected" : ""}>Partially paid</option>
        <option value="CANCELLED" ${state.billPaymentFilter === "CANCELLED" ? "selected" : ""}>Cancelled</option>
      </select>
      ${state.billPeriod === "CUSTOM" ? `<input class="invoice-filter" aria-label="Start date" type="date" value="${esc(state.billCustomStart)}" onchange="state.billCustomStart=this.value;renderApp()" /><input class="invoice-filter" aria-label="End date" type="date" value="${esc(state.billCustomEnd)}" onchange="state.billCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <div class="bill-bulk-wrap">
        <button class="btn btn-outline" onclick="toggleBillBulkMenu()">▤ Bulk Actions ▾</button>
        <div class="bill-bulk-menu ${showBillBulkMenu ? "open" : ""}">
          <button onclick="selectVisibleBills(true)">Select visible invoices</button>
          <button onclick="selectVisibleBills(false)">Clear selection</button>
          <button onclick="downloadSelectedBillsCsv()">Export selected as CSV</button>
        </div>
      </div>
      <div class="invoice-create-split">
        <button class="btn btn-primary invoice-create-main" onclick="createInvoiceDirect()">Create Sales Invoice</button>
        <button class="invoice-create-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-top')">▾</button>
        ${renderCreateDropdownFn("create-dd-top")}
      </div>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table class="invoice-table">
          <thead><tr><th class="select-cell"><input type="checkbox" aria-label="Select all visible invoices" onchange="selectVisibleBills(this.checked)" /></th><th>Date</th><th>Invoice Number</th><th>Party Name</th><th>Due In</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="invoice-empty">${emptyText}</td></tr>`}</tbody>
        </table>
        <div id="bills-no-matches" class="invoice-empty" hidden>No invoices match your search.</div>
      </div>
    </div>`;
}

export function handleBillRowClick(event, id) {
  if (event.target.closest("button, input, select, textarea, a, label")) return;
  openBillDetail(id);
}

export function toggleBillActions(id) {
  document.querySelectorAll(".bill-actions-menu.open").forEach((el) => { if (el.id !== `bill-actions-${id}`) el.classList.remove("open"); });
  document.getElementById(`bill-actions-${id}`)?.classList.toggle("open");
}

export function toggleBillBulkMenu() {
  showBillBulkMenu = !showBillBulkMenu;
  document.querySelector(".bill-bulk-menu")?.classList.toggle("open", showBillBulkMenu);
}

export function applyBillSearch() {
  const query = (state.billSearch || "").trim().toLocaleLowerCase();
  const rows = [...document.querySelectorAll("[data-bill-row]")];
  let visible = 0;
  rows.forEach((row) => {
    const matches = !query || row.dataset.search.includes(query);
    row.hidden = !matches;
    if (matches) visible++;
  });
  const empty = document.getElementById("bills-no-matches");
  if (empty) empty.hidden = visible !== 0 || rows.length === 0;
}

export function selectVisibleBills(checked) {
  document.querySelectorAll("[data-bill-row]:not([hidden]) input[type=checkbox]").forEach((el) => { el.checked = checked; });
  showBillBulkMenu = false;
  document.querySelector(".bill-bulk-menu")?.classList.remove("open");
}

export function downloadSelectedBillsCsv() {
  const ids = new Set([...document.querySelectorAll("[data-bill-row] input[type=checkbox]:checked")].map((el) => Number(el.value)));
  const selected = state.bills.filter((bill) => ids.has(Number(bill.id)));
  if (!selected.length) { toast("Select one or more invoices first", true); return; }
  const columns = ["Invoice Number", "Date", "Type", "Party", "Amount", "Payment Status", "Delivery Status"];
  const lines = [columns, ...selected.map((b) => [b.bill_number, b.bill_date, b.bill_type, b.customer_name, b.grand_total, b.payment_status, b.delivery_status])]
    .map((line) => line.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(","));
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "vanyabill_invoices.csv";
  link.click();
  URL.revokeObjectURL(link.href);
  showBillBulkMenu = false;
  document.querySelector(".bill-bulk-menu")?.classList.remove("open");
}

export async function confirmDeliveryFromPublic(token) {
  if (!window.confirm("Confirm that this invoice has been delivered?")) return;
  try {
    await api(`/api/public/bills/${encodeURIComponent(token)}/confirm-delivery`, { method: "POST", body: JSON.stringify({}) });
    toast("Delivery confirmed");
    if (window.init) await window.init();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function markBillPaid(id) {
  await api(`/api/bills/${id}/payment`, { method: "PUT", body: JSON.stringify({ payment_status: "PAID", payment_mode: "UPI/Bank" }) });
  toast("Bill marked as PAID");
  await triggerLoadAll();
  triggerRender();
}

export function openBillPaymentModal(id) {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  const outstanding = billOutstandingAmount(bill);
  openModal(`Record Payment — ${bill.bill_number}`, `<form id="bill-payment-form" onsubmit="submitBillPayment(event, ${bill.id})">
    <div class="field"><label>Amount received now</label><input id="bill-payment-amount" type="number" min="0.01" max="${outstanding.toFixed(2)}" step="0.01" required value="${outstanding.toFixed(2)}" /></div>
    <div class="field"><label>Payment mode</label><select id="bill-payment-mode"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Cheque</option></select></div>
    <div class="bill-payment-preview"><span>Invoice amount <strong>${fmtINR(bill.grand_total)}</strong></span><span>Previously received <strong>${fmtINR(bill.amount_received || 0)}</strong></span><span>Balance after this payment <strong id="bill-payment-balance">${fmtINR(0)}</strong></span></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;"><button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button><button class="btn btn-primary" type="submit">Save Payment</button></div>
  </form>`);
  const amountInput = document.getElementById("bill-payment-amount");
  amountInput?.addEventListener("input", () => {
    const totalReceived = Number(bill.amount_received || 0) + Math.max(0, Number(amountInput.value || 0));
    const balance = document.getElementById("bill-payment-balance");
    if (balance) balance.textContent = fmtINR(Math.max(0, Number(bill.grand_total || 0) - totalReceived));
  });
}

export async function submitBillPayment(event, id) {
  event.preventDefault();
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  const payment = Number(document.getElementById("bill-payment-amount").value || 0);
  const amountReceived = Math.min(Number(bill.grand_total || 0), Number(bill.amount_received || 0) + payment);
  if (payment <= 0 || payment > billOutstandingAmount(bill)) { toast("Enter an amount within the outstanding balance.", true); return; }
  const paymentStatus = amountReceived >= Number(bill.grand_total || 0) ? "PAID" : "PARTIAL";
  try {
    await api(`/api/bills/${id}/payment`, { method: "PUT", body: JSON.stringify({ payment_status: paymentStatus, amount_received: amountReceived, payment_mode: document.getElementById("bill-payment-mode").value }) });
    closeModal();
    await triggerLoadAll();
    if (state.tab === "bill_view") state.billViewId = Number(id);
    triggerRender();
    toast("Payment recorded.");
  } catch (err) {
    if (isNetworkError(err) && Number(id) > 0) {
      const mode = document.getElementById("bill-payment-mode").value;
      await queueOfflineMutation("RECORD_BILL_PAYMENT", "", { bill_id: Number(id), amount_received: amountReceived, payment_mode: mode });
      bill.amount_received = amountReceived;
      bill.payment_status = paymentStatus;
      closeModal();
      triggerRender();
      toast("Payment queued offline — will sync to Mac when connected.");
      return;
    }
    toast(err.message, true);
  }
}

export function openDeliveryModal(billId, billNumber) {
  openModal(
    `Confirm Delivery — ${billNumber}`,
    `<div class="tabs">
       <button class="tab-btn active" id="dm-otp-tab" onclick="document.getElementById('dm-otp').style.display='block';document.getElementById('dm-paper').style.display='none';">Customer OTP</button>
       <button class="tab-btn" id="dm-paper-tab" onclick="document.getElementById('dm-otp').style.display='none';document.getElementById('dm-paper').style.display='block';">Paper Bill (No Phone)</button>
     </div>
     <form id="dm-otp" onsubmit="submitDelivery(event, ${billId}, 'OTP')">
       <div class="field"><label>Enter 6-Digit Delivery OTP from Customer</label><input id="deliv-otp" required placeholder="e.g. 123456" /></div>
       <button class="btn btn-success" type="submit">Verify OTP &amp; Mark Delivered</button>
     </form>
     <form id="dm-paper" style="display:none;" onsubmit="submitDelivery(event, ${billId}, 'PAPER_BILL')">
       <div class="field"><label>Delivery Boy Name</label><input id="deliv-boy" required placeholder="Name of delivery person" /></div>
       <div class="field"><label>Paper Bill / Slip Reference #</label><input id="deliv-ref" placeholder="Signed slip or book ref #" /></div>
       <button class="btn btn-success" type="submit">Confirm Paper Bill Delivery</button>
     </form>`
  );
}

export async function submitDelivery(e, billId, method) {
  e.preventDefault();
  try {
    const payload = method === "OTP"
      ? { method: "OTP", otp: document.getElementById("deliv-otp").value }
      : { method: "PAPER_BILL", delivery_boy_name: document.getElementById("deliv-boy").value, paper_bill_ref: document.getElementById("deliv-ref").value };
    await api(`/api/bills/${billId}/confirm-delivery`, { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    toast("Delivery confirmed!");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

function getEffectiveProductPrice(product, billType) {
  if (!product) return 0;
  if (billType === "B2B" && Number(product.b2b_price || 0) > 0) return Number(product.b2b_price);
  return Number(product.b2c_price || product.b2b_price || 0);
}

export function openCreateBillModal(billType = "B2C") {
  editingBillId = null;
  draftBillItems = [];
  createBillPreview = false;
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  draftBillForm = {
    bill_type: billType || "B2C",
    manual_bill_type: false,
    customer_id: "",
    customer_name: "",
    customer_phone: "",
    customer_gstin: "",
    customer_state: state.settings.business_state || "Haryana",
    customer_address: "",
    bill_date: date,
    due_date: "",
    delivery_cost: 0,
    label_printing_cost: 0,
    discount_amount: 0,
    amount_received: 0,
    payment_mode: "Cash",
    notes: "",
    mark_fully_paid: false,
  };
  renderCreateBillModal();
}

export function openEditBillModal(id) {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  editingBillId = Number(id);
  createBillPreview = false;
  draftBillForm = {
    bill_type: bill.bill_type || (bill.customer_gstin ? "B2B" : "B2C"),
    manual_bill_type: true,
    customer_id: bill.customer_id ? String(bill.customer_id) : "",
    customer_name: bill.customer_name || "",
    customer_phone: bill.customer_phone || "",
    customer_gstin: bill.customer_gstin || "",
    customer_state: bill.customer_state || state.settings.business_state || "Haryana",
    customer_address: bill.customer_address || "",
    bill_date: bill.bill_date || "",
    due_date: bill.due_date || "",
    delivery_cost: Number(bill.delivery_cost || 0),
    label_printing_cost: Number(bill.label_printing_cost || 0),
    discount_amount: Number(bill.discount_amount || 0),
    amount_received: Number(bill.amount_received || (bill.payment_status === "PAID" ? bill.grand_total : 0)),
    payment_mode: bill.payment_mode || "Cash",
    notes: bill.notes || "",
    mark_fully_paid: bill.payment_status === "PAID",
  };
  draftBillItems = (bill.items || []).map((item) => ({
    product_id: item.product_id || "",
    sku: item.sku || "",
    item_name: item.item_name || "",
    hsn_code: item.hsn_code || "",
    unit: item.unit || "Unit",
    qty: Number(item.qty || 1),
    unit_price: Number(item.unit_price || 0),
    gst_rate: Number(item.gst_rate || 0),
  }));
  renderCreateBillModal();
}

export function updateBillDraft(key, value) {
  draftBillForm[key] = value;
  if (key === "customer_gstin" && !draftBillForm.manual_bill_type) {
    const nextType = String(value || "").trim() ? "B2B" : "B2C";
    if (nextType !== draftBillForm.bill_type) {
      draftBillForm.bill_type = nextType;
      const badge = document.getElementById("invoice-type-badge");
      if (badge) {
        badge.textContent = nextType;
        badge.className = `badge ${nextType === "B2B" ? "badge-b2b" : "badge-b2c"}`;
      }
      const toggle = document.getElementById("b-is-b2b");
      if (toggle) toggle.checked = nextType === "B2B";
    }
  }
  if (key !== "amount_received" && key !== "mark_fully_paid") draftBillForm.mark_fully_paid = false;
  refreshBillSummary();
}

export function toggleBillB2B(checked) {
  draftBillForm.manual_bill_type = true;
  draftBillForm.bill_type = checked ? "B2B" : "B2C";
  renderCreateBillModal();
}

export function selectBillCustomer(customerId) {
  const customer = state.customers.find((item) => String(item.id) === String(customerId));
  if (!customer) {
    draftBillForm.customer_id = "";
    refreshBillSummary();
    return;
  }
  const hasGstin = Boolean((customer.gstin || "").trim());
  const nextType = hasGstin || customer.customer_type === "B2B" ? "B2B" : "B2C";
  Object.assign(draftBillForm, {
    customer_id: String(customer.id),
    customer_name: customer.company_name || customer.name,
    customer_phone: customer.phone || "",
    customer_gstin: customer.gstin || "",
    customer_state: customer.state || state.settings.business_state || "Haryana",
    customer_address: customer.address || "",
    bill_type: nextType,
    manual_bill_type: false,
  });
  renderCreateBillModal();
}

export function updateDraftBillItem(index, key, value) {
  const item = draftBillItems[index];
  if (!item) return;
  if (key === "product_id") {
    const product = state.products.find((entry) => String(entry.id) === String(value));
    item.product_id = value;
    if (product) {
      Object.assign(item, {
        sku: product.sku,
        item_name: product.name,
        hsn_code: product.hsn_code,
        unit: product.unit,
        gst_rate: Number(product.gst_rate || 0),
        unit_price: getEffectiveProductPrice(product, draftBillForm.bill_type),
      });
    }
  } else if (key === "qty") item.qty = Math.max(1, parseInt(value || 1, 10));
  else item[key] = Number(value || 0);
  refreshBillSummary();
  const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
  const lineTotal = document.getElementById(`invoice-line-total-${index}`);
  if (lineTotal) lineTotal.textContent = fmtINR(Number(item.qty || 0) * Number(item.unit_price || 0) * (1 + Number(product?.gst_rate ?? item.gst_rate ?? 0) / 100));
}

export function addBillDraftItem(productId) {
  const product = state.products.find((entry) => String(entry.id) === String(productId));
  if (!product) return;
  const existing = draftBillItems.find((entry) => String(entry.product_id) === String(product.id));
  if (existing) existing.qty = Number(existing.qty || 1) + 1;
  else {
    draftBillItems.push({
      product_id: product.id,
      sku: product.sku,
      item_name: product.name,
      hsn_code: product.hsn_code,
      unit: product.unit,
      gst_rate: Number(product.gst_rate || 0),
      qty: 1,
      unit_price: getEffectiveProductPrice(product, draftBillForm.bill_type),
    });
  }
  closeBillItemPicker();
  renderCreateBillModal();
}

export function openBillItemPicker() {
  const picker = document.getElementById("bill-item-picker");
  if (!picker) return;
  picker.classList.add("open");
  const search = document.getElementById("bill-item-search");
  if (search) { search.value = ""; search.focus(); }
  renderBillItemPickerRows();
}

export function closeBillItemPicker() {
  document.getElementById("bill-item-picker")?.classList.remove("open");
}

export function renderBillItemPickerRows() {
  const list = document.getElementById("bill-item-list");
  if (!list) return;
  const query = (document.getElementById("bill-item-search")?.value || "").trim().toLocaleLowerCase();
  const rows = state.products.filter((product) => [product.sku, product.name, product.hsn_code, product.category].join(" ").toLocaleLowerCase().includes(query));
  list.innerHTML = rows.map((product) => {
    const price = getEffectiveProductPrice(product, draftBillForm.bill_type);
    return `<div class="invoice-picker-row"><div><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · HSN ${esc(product.hsn_code || "—")}</small></div><span>${product.available_qty} ${esc(product.unit || "units")}</span><strong>${fmtINR(price)}</strong><button type="button" class="btn btn-sm btn-outline" onclick="addBillDraftItem(${product.id})">+ Add</button></div>`;
  }).join("") || `<div class="invoice-picker-empty">No matching items.</div>`;
}

export function getDraftBillTotals() {
  const subtotal = draftBillItems.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.unit_price || 0), 0);
  const tax = draftBillItems.reduce((sum, item) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    return sum + Number(item.qty || 0) * Number(item.unit_price || 0) * Number(product?.gst_rate ?? item.gst_rate ?? 0) / 100;
  }, 0);
  const discount = Number(draftBillForm.discount_amount || 0);
  const delivery = Number(draftBillForm.delivery_cost || 0);
  const labelCost = Number(draftBillForm.label_printing_cost || 0);
  return { subtotal, tax, discount, delivery, labelCost, total: Math.max(0, subtotal + tax + delivery + labelCost - discount) };
}

export function refreshBillSummary() {
  const totals = getDraftBillTotals();
  const total = document.getElementById("invoice-grand-total");
  const tax = document.getElementById("invoice-tax-total");
  const subtotal = document.getElementById("invoice-subtotal");
  const balance = document.getElementById("invoice-balance");
  const received = document.getElementById("b-amount-received");
  const receivedTotal = document.getElementById("invoice-received-total");
  if (total) total.textContent = fmtINR(totals.total);
  if (tax) tax.textContent = fmtINR(totals.tax);
  if (subtotal) subtotal.textContent = fmtINR(totals.subtotal);
  if (draftBillForm.mark_fully_paid && received) received.value = totals.total.toFixed(2);
  const receivedAmount = Number(received?.value ?? draftBillForm.amount_received ?? 0);
  if (receivedTotal) receivedTotal.textContent = fmtINR(receivedAmount);
  if (balance) balance.textContent = fmtINR(Math.max(0, totals.total - receivedAmount));
}

export function renderBillItemRows() {
  const body = document.getElementById("invoice-item-rows");
  if (!body) return;
  body.innerHTML = draftBillItems.map((item, index) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    const tax = Number(product?.gst_rate ?? item.gst_rate ?? 0);
    const lineTotal = Number(item.qty || 0) * Number(item.unit_price || 0) * (1 + tax / 100);
    return `<tr>
      <td>${index + 1}</td>
      <td><strong>${esc(product?.name || item.item_name || "Item")}</strong><small>${esc(product?.sku || item.sku || "")}</small></td>
      <td>${esc(product?.hsn_code || item.hsn_code || "—")}</td>
      <td>${product?.available_qty ?? "—"} ${esc(product?.unit || item.unit || "")}</td>
      <td><input aria-label="Quantity for item ${index + 1}" type="number" min="1" value="${Number(item.qty || 1)}" oninput="updateDraftBillItem(${index}, 'qty', this.value)" /></td>
      <td><input aria-label="Price for item ${index + 1}" type="number" min="0" step="0.01" value="${Number(item.unit_price || 0)}" oninput="updateDraftBillItem(${index}, 'unit_price', this.value)" /></td>
      <td>${tax}%</td>
      <td class="num" id="invoice-line-total-${index}">${fmtINR(lineTotal)}</td>
      <td><button class="icon-action" type="button" aria-label="Remove ${esc(product?.name || item.item_name || "item")}" onclick="draftBillItems.splice(${index},1);renderCreateBillModal()">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="9" class="invoice-empty">Add an item to start this invoice.</td></tr>`;
  const subtotal = document.getElementById("invoice-subtotal");
  if (subtotal) subtotal.textContent = fmtINR(getDraftBillTotals().subtotal);
}

export function renderBillPreview() {
  const totals = getDraftBillTotals();
  return `<div class="invoice-preview-paper">
    <div class="invoice-preview-head"><div><small>TAX INVOICE</small><h2>${esc(state.settings.business_name || "Vanya Traders")}</h2><p>${esc(state.settings.business_address || "")}</p></div><div><strong>Sales Invoice (${esc(draftBillForm.bill_type)})</strong><p>${esc(draftBillForm.bill_date || "")}</p></div></div>
    <div class="invoice-preview-party"><small>BILL TO</small><strong>${esc(draftBillForm.customer_name || "Customer name")}</strong><span>${esc(draftBillForm.customer_address || "")}</span>${draftBillForm.customer_gstin ? `<span>GSTIN: ${esc(draftBillForm.customer_gstin)}</span>` : ""}</div>
    <table><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Price</th><th class="num">Amount</th></tr></thead><tbody>${draftBillItems.map((item) => { const product = state.products.find((entry) => String(entry.id) === String(item.product_id)); return `<tr><td>${esc(product?.name || item.item_name || "Item")}</td><td>${esc(product?.hsn_code || item.hsn_code || "—")}</td><td>${Number(item.qty || 0)}</td><td>${fmtINR(item.unit_price)}</td><td class="num">${fmtINR(Number(item.qty || 0) * Number(item.unit_price || 0))}</td></tr>`; }).join("") || `<tr><td colspan="5">No items added</td></tr>`}</tbody></table>
    <div class="invoice-preview-total"><span>Subtotal</span><strong>${fmtINR(totals.subtotal)}</strong><span>Tax</span><strong>${fmtINR(totals.tax)}</strong><span>Delivery &amp; label costs</span><strong>${fmtINR(totals.delivery + totals.labelCost)}</strong><span>Discount</span><strong>− ${fmtINR(totals.discount)}</strong><span class="total">Total</span><strong class="total">${fmtINR(totals.total)}</strong></div>
    ${draftBillForm.notes ? `<div class="invoice-preview-notes"><strong>Notes</strong><p>${esc(draftBillForm.notes)}</p></div>` : ""}
  </div>`;
}

export function renderCreateBillModal() {
  const billType = draftBillForm.bill_type || (draftBillForm.customer_gstin ? "B2B" : "B2C");
  const customers = state.customers.slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name));
  const customerOptions = customers.map((customer) => `<option value="${customer.id}" ${String(draftBillForm.customer_id) === String(customer.id) ? "selected" : ""}>${esc(customer.company_name || customer.name)}${customer.gstin ? ` (${esc(customer.gstin)})` : ""}</option>`).join("");
  const previewClass = createBillPreview ? "preview-mode" : "";
  const itemTotal = draftBillItems.length;
  const editing = Boolean(editingBillId);
  const invoiceHeading = editing ? "Edit Sales Invoice" : "Create Sales Invoice";
  document.getElementById("modal-root").innerHTML = `
    <div class="invoice-editor-screen ${previewClass}">
      <form id="invoice-edit-form" onsubmit="submitBill(event)">
        <header class="invoice-editor-header">
          <button type="button" class="btn btn-outline" onclick="closeModal()">← Exit</button>
          <div class="invoice-editor-title">
            <strong>${invoiceHeading}</strong>
            <span id="invoice-type-badge" class="badge ${billType === "B2B" ? "badge-b2b" : "badge-b2c"}">${billType}</span>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;margin-left:8px;cursor:pointer;">
              <input id="b-is-b2b" type="checkbox" ${billType === "B2B" ? "checked" : ""} onchange="toggleBillB2B(this.checked)" /> Mark as B2B
            </label>
          </div>
          <div class="invoice-editor-mode"><button type="button" class="${!createBillPreview ? "active" : ""}" onclick="setCreateBillPreview(false)">Edit Mode</button><button type="button" class="${createBillPreview ? "active" : ""}" onclick="setCreateBillPreview(true)">Preview Mode</button></div>
          <div class="invoice-editor-actions">${editing ? "" : `<button type="button" class="btn btn-outline" onclick="submitBill(null, true)">Save &amp; New</button>`}<button type="submit" class="btn btn-primary">${editing ? "Update Invoice" : "Save Invoice"}</button></div>
        </header>
        <div class="invoice-editor-body">
          <aside class="invoice-editor-rail">
            <section class="invoice-scan-panel">
              <div class="invoice-scan-title"><span class="invoice-scan-icon">✦</span><div><strong>Autofill this bill</strong><small>Gemini AI + Local PDF</small></div></div>
              <label class="invoice-scan-drop" style="cursor:pointer;">
                <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" hidden onchange="handleSalesScanFile(this)" />
                <strong>▤</strong><span>Choose PDF or bill photo</span><small id="sales-scan-file-name">${esc(pendingSalesScanFile?.name || "PDF, JPG, JPEG & PNG · max 5 MB")}</small>
              </label>
              <button id="sales-scan-btn" class="btn btn-primary invoice-scan-proceed" type="button" onclick="runSalesScan()">Scan &amp; Autofill</button>
              <p id="invoice-scan-status" class="invoice-scan-status">${state.settings.gemini_api_key ? "Gemini AI key ready for photos & PDFs." : "No Gemini key set (PDF text fallback works offline; add key in Settings for photos)."}</p>
              <div class="invoice-scan-how"><strong>How it works</strong><span>Upload invoice document</span><span>AI scans and extracts data</span><span>Review fields before saving</span></div>
            </section>
            <div class="invoice-rail-tip"><strong>Quick tips</strong><span>Unified numbering (${esc(state.settings.invoice_prefix || "VT/IN/26-27/")}).</span><span>Entering a GSTIN auto-marks the bill as B2B.</span><span>Stock updates only after you save.</span></div>
          </aside>
          <main class="invoice-editor-main">
            ${createBillPreview ? renderBillPreview() : `
              <div class="invoice-editor-banner"><span class="invoice-banner-icon">↗</span><div><strong>Invoice sharing is ready</strong><span>After saving, customers can view or download this invoice from a link without signing in. Delivery can be confirmed from that page.</span></div></div>
              <div class="invoice-editor-overview">
                <section class="invoice-editor-card invoice-party-details">
                  <div class="invoice-section-heading"><div><small>Bill To</small><h2>Party details</h2></div><button type="button" class="btn btn-sm btn-outline" onclick="openAddCustomerModal()">+ Add Party</button></div>
                  <div class="invoice-party-grid">
                    <div class="field invoice-customer-pick"><label>Saved party (${customers.length})</label><select onchange="selectBillCustomer(this.value)"><option value="">Walk-in / custom customer</option>${customerOptions}</select></div>
                    <div class="field"><label>Customer / Business Name *</label><input id="b-cname" required value="${esc(draftBillForm.customer_name)}" oninput="updateBillDraft('customer_name', this.value)" /></div>
                    <div class="field"><label>Phone</label><input id="b-cphone" value="${esc(draftBillForm.customer_phone)}" oninput="updateBillDraft('customer_phone', this.value)" /></div>
                    <div class="field"><label>GSTIN (auto-marks B2B)</label><input id="b-cgstin" value="${esc(draftBillForm.customer_gstin)}" oninput="updateBillDraft('customer_gstin', this.value)" /></div>
                    <div class="field"><label>State</label><input id="b-cstate" value="${esc(draftBillForm.customer_state)}" oninput="updateBillDraft('customer_state', this.value)" /></div>
                    <div class="field"><label>Billing address</label><input id="b-caddr" value="${esc(draftBillForm.customer_address)}" oninput="updateBillDraft('customer_address', this.value)" /></div>
                  </div>
                </section>
                <section class="invoice-editor-card invoice-details-card">
                  <div class="invoice-section-heading"><div><small>Invoice details</small><h2>Document</h2></div><span class="invoice-number-note">${editing ? "Editing existing invoice" : `${esc(state.settings.invoice_prefix || "VT/IN/26-27/")} assigned on save`}</span></div>
                  <div class="invoice-details-grid"><div class="field"><label>Invoice date</label><input id="b-date" type="date" value="${esc(draftBillForm.bill_date)}" onchange="updateBillDraft('bill_date', this.value)" /></div><div class="field"><label>Due date</label><input id="b-due" type="date" value="${esc(draftBillForm.due_date)}" onchange="updateBillDraft('due_date', this.value)" /></div></div>
                </section>
              </div>
              <section class="invoice-editor-card invoice-items-card">
                <div class="invoice-section-heading"><div><small>Items</small><h2>Invoice items</h2></div><div class="invoice-item-actions"><button type="button" class="btn btn-outline" onclick="openAddSkuModal(true, '${billType}')">+ New SKU</button><button type="button" class="btn btn-primary" onclick="openBillItemPicker()">+ Add Item</button></div></div>
                <div class="table-wrap"><table class="invoice-editor-items"><thead><tr><th>No.</th><th>Item</th><th>HSN</th><th>Available</th><th>Qty</th><th>Price / Item</th><th>Tax</th><th class="num">Amount</th><th></th></tr></thead><tbody id="invoice-item-rows"></tbody></table></div>
                <div class="invoice-item-footer"><button type="button" class="btn btn-sm btn-outline" onclick="openBillItemPicker()">+ Add another item</button><span>${itemTotal} item${itemTotal === 1 ? "" : "s"}</span></div>
              </section>
              <section class="invoice-editor-lower">
                <div class="invoice-editor-card invoice-notes-card"><div class="invoice-section-heading"><div><small>Optional</small><h2>Notes &amp; terms</h2></div></div><textarea id="b-notes" rows="4" placeholder="Add a note for this customer" oninput="updateBillDraft('notes', this.value)">${esc(draftBillForm.notes)}</textarea><div class="invoice-support-links"><span>Delivery and label printing charges stay separate from product totals.</span></div></div>
                <aside class="invoice-editor-card invoice-summary-card">
                  <div class="invoice-section-heading"><div><small>Totals</small><h2>Payment summary</h2></div></div>
                  <div class="invoice-cost-fields"><label>Delivery cost <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.delivery_cost || 0)}" oninput="updateBillDraft('delivery_cost', this.value)" /></label><label>Label printing cost <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.label_printing_cost || 0)}" oninput="updateBillDraft('label_printing_cost', this.value)" /></label><label>Discount <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.discount_amount || 0)}" oninput="updateBillDraft('discount_amount', this.value)" /></label></div>
                  <div class="invoice-total-row"><span>Subtotal</span><strong id="invoice-subtotal">₹0.00</strong></div><div class="invoice-total-row"><span>Tax</span><strong id="invoice-tax-total">₹0.00</strong></div><div class="invoice-total-row invoice-grand-row"><span>Total Amount</span><strong id="invoice-grand-total">₹0.00</strong></div>
                  <label class="invoice-payment-label">Amount received</label><div class="invoice-payment-row"><span>₹</span><input id="b-amount-received" type="number" min="0" step="0.01" value="${Number(draftBillForm.amount_received || 0)}" oninput="updateBillDraft('amount_received', this.value)" /><select id="b-payment-mode" onchange="updateBillDraft('payment_mode', this.value)"><option ${draftBillForm.payment_mode === "Cash" ? "selected" : ""}>Cash</option><option ${draftBillForm.payment_mode === "UPI" ? "selected" : ""}>UPI</option><option ${draftBillForm.payment_mode === "Bank Transfer" ? "selected" : ""}>Bank Transfer</option><option ${draftBillForm.payment_mode === "Card" ? "selected" : ""}>Card</option><option ${draftBillForm.payment_mode === "Cheque" ? "selected" : ""}>Cheque</option></select></div>
                  <div class="invoice-payment-tools"><label><input type="checkbox" ${draftBillForm.mark_fully_paid ? "checked" : ""} onchange="draftBillForm.mark_fully_paid=this.checked;if(this.checked)document.getElementById('b-amount-received').value=getDraftBillTotals().total.toFixed(2);else document.getElementById('b-amount-received').value='0';draftBillForm.amount_received=document.getElementById('b-amount-received').value;refreshBillSummary()" /> Mark as fully paid</label></div>
                  <div class="invoice-total-row invoice-balance-row"><span>Balance Amount</span><strong id="invoice-balance">₹0.00</strong></div>
                </aside>
              </section>`}
          </main>
        </div>
      </form>
      <div class="invoice-item-picker" id="bill-item-picker"><div class="invoice-item-picker-dialog"><div class="invoice-picker-header"><div><small>PRODUCT CATALOG</small><h2>Add Items to Invoice</h2></div><button type="button" class="icon-action" aria-label="Close item picker" onclick="closeBillItemPicker()">×</button></div><div class="invoice-picker-tools"><input id="bill-item-search" type="search" placeholder="Search item, SKU, HSN or category" oninput="renderBillItemPickerRows()" /><button type="button" class="btn btn-outline" onclick="closeBillItemPicker()">Done</button></div><div class="invoice-picker-list" id="bill-item-list"></div></div></div>
    </div>`;
  if (!createBillPreview) {
    renderBillItemRows();
    refreshBillSummary();
  }
}

export function handleSalesScanFile(input) {
  pendingSalesScanFile = input.files?.[0] || null;
  const el = document.getElementById("sales-scan-file-name");
  if (el) el.textContent = pendingSalesScanFile ? pendingSalesScanFile.name : "PDF, JPG, JPEG & PNG · max 5 MB";
}

export async function runSalesScan() {
  if (!pendingSalesScanFile) { toast("Select a bill PDF or photo first.", true); return; }
  const btn = document.getElementById("sales-scan-btn");
  const statusEl = document.getElementById("invoice-scan-status");
  if (btn) btn.disabled = true;
  if (statusEl) statusEl.textContent = "Scanning invoice...";
  try {
    const res = await runBillScan(pendingSalesScanFile, "sales");
    const ex = res.extracted || {};
    const matched = matchPartyByNameOrGstin(ex.party_name, ex.party_gstin);
    const gstin = ex.party_gstin || matched?.gstin || draftBillForm.customer_gstin;
    Object.assign(draftBillForm, {
      customer_id: matched ? String(matched.id) : draftBillForm.customer_id,
      customer_name: matched ? (matched.company_name || matched.name) : (ex.party_name || draftBillForm.customer_name),
      customer_gstin: gstin,
      customer_phone: ex.party_phone || matched?.phone || draftBillForm.customer_phone,
      customer_address: ex.party_address || matched?.address || draftBillForm.customer_address,
      customer_state: ex.party_state || matched?.state || draftBillForm.customer_state,
      bill_date: ex.invoice_date || draftBillForm.bill_date,
      due_date: ex.due_date || draftBillForm.due_date,
      delivery_cost: Number(ex.delivery_cost || 0),
      discount_amount: Number(ex.discount_amount || 0),
      notes: ex.notes || draftBillForm.notes,
      bill_type: gstin ? "B2B" : draftBillForm.bill_type,
    });
    if (Array.isArray(ex.items) && ex.items.length) {
      draftBillItems = ex.items.map((it) => {
        const prod = matchCatalogProduct(it);
        return {
          product_id: prod ? prod.id : "",
          sku: prod ? prod.sku : "",
          item_name: prod ? prod.name : (it.item_name || "Scanned Item"),
          hsn_code: it.hsn_code || prod?.hsn_code || "",
          unit: it.unit || prod?.unit || "Unit",
          qty: Math.max(1, Math.round(Number(it.qty || 1))),
          unit_price: Number(it.unit_price || prod?.b2c_price || 0),
          gst_rate: Number(it.gst_rate ?? prod?.gst_rate ?? 0),
        };
      });
    }
    renderCreateBillModal();
    toast(res.warning || `Extracted invoice via ${res.source === "gemini" ? "Gemini AI" : "Local PDF"}. Please review before saving.`);
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function setCreateBillPreview(val) {
  createBillPreview = Boolean(val);
  renderCreateBillModal();
}

export async function quickAddStockOnFly(rowIdx) {
  const pid = draftBillItems[rowIdx]?.product_id;
  if (!pid) return;
  const prod = state.products.find((p) => String(p.id) === String(pid));
  const qtyStr = prompt(`Add stock on the fly for ${prod?.name || "item"} (Current available: ${prod?.available_qty ?? 0}):`, "50");
  if (!qtyStr) return;
  const delta = parseInt(qtyStr, 10);
  if (!delta) return;
  try {
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ qty_delta: delta, note: "Added on the fly during invoicing" }) });
    toast(`Added ${delta} units to ${prod.sku}`);
    const p = await api("/api/products");
    state.products = p.products;
    if (document.getElementById("invoice-edit-form")) renderCreateBillModal();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function submitBill(e, saveAndNew = false) {
  e?.preventDefault();
  try {
    const billType = draftBillForm.bill_type || (String(draftBillForm.customer_gstin || "").trim() ? "B2B" : "B2C");
    const items = draftBillItems.map((it) => {
      const p = state.products.find((x) => String(x.id) === String(it.product_id));
      if (!p && !it.item_name) throw new Error("Choose an item for every invoice row.");
      const price = Number(it.unit_price ?? getEffectiveProductPrice(p, billType));
      return {
        product_id: p?.id || it.product_id || null,
        sku: p?.sku || it.sku || "",
        item_name: p?.name || it.item_name || "",
        hsn_code: p?.hsn_code || it.hsn_code || "",
        unit: p?.unit || it.unit || "Unit",
        qty: it.qty,
        unit_price: price,
        gst_rate: Number(p?.gst_rate ?? it.gst_rate ?? 0),
      };
    });
    if (!items.length) throw new Error("Add at least one item before saving the invoice.");
    if (!String(draftBillForm.customer_name || "").trim()) throw new Error("Enter a customer name before saving the invoice.");
    const total = getDraftBillTotals().total;
    const amountReceived = Math.min(total, Math.max(0, Number(draftBillForm.amount_received || 0)));
    const paymentStatus = amountReceived >= total && total > 0 ? "PAID" : amountReceived > 0 ? "PARTIAL" : "UNPAID";
    const payload = {
      bill_type: billType,
      customer_id: draftBillForm.customer_id || null,
      customer_name: draftBillForm.customer_name,
      customer_phone: draftBillForm.customer_phone,
      customer_gstin: draftBillForm.customer_gstin,
      customer_state: draftBillForm.customer_state,
      customer_address: draftBillForm.customer_address,
      bill_date: draftBillForm.bill_date,
      due_date: draftBillForm.due_date,
      delivery_cost: parseFloat(draftBillForm.delivery_cost || 0),
      label_printing_cost: parseFloat(draftBillForm.label_printing_cost || 0),
      discount_amount: parseFloat(draftBillForm.discount_amount || 0),
      amount_received: amountReceived,
      payment_status: paymentStatus,
      payment_mode: draftBillForm.payment_mode || "Cash",
      notes: draftBillForm.notes,
      items,
    };
    const isEditing = Boolean(editingBillId);
    const editId = editingBillId;
    let res;
    try {
      res = await api(isEditing ? `/api/bills/${editId}` : "/api/bills", {
        method: isEditing ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
    } catch (netErr) {
      if (!isEditing && isNetworkError(netErr)) {
        const op = await queueOfflineMutation("CREATE_BILL", "MOB", payload);
        if (saveAndNew) {
          openCreateBillModal("B2C");
          toast(`Offline bill ${op.temp_number} saved locally! Start the next invoice.`);
        } else {
          closeModal();
          toast(`Saved offline as ${op.temp_number} — will sync to Mac when connected.`);
          triggerRender();
        }
        return;
      }
      throw netErr;
    }
    await triggerLoadAll();
    if (isEditing) {
      editingBillId = null;
      closeModal();
      state.billViewId = editId;
      state.tab = "bill_view";
      triggerRender();
      toast(`Invoice ${res.bill_number} updated.`);
    } else if (saveAndNew) {
      openCreateBillModal("B2C");
      toast(`Invoice ${res.bill_number} created. Start the next invoice.`);
    } else {
      closeModal();
      toast(`Invoice ${res.bill_number} created! Stock updated.`);
      triggerRender();
    }
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderQuotations() {
  const rows = state.quotations
    .map(
      (q) => `
      <tr>
        <td><strong>${esc(q.quote_number)}</strong><br><small>${esc(q.quote_date)}</small></td>
        <td>${esc(q.customer_company || q.customer_name)}<br><small>${esc(q.customer_phone)}</small></td>
        <td><span class="badge ${q.quote_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(q.quote_type)}</span></td>
        <td class="num"><strong>${fmtINR(q.grand_total)}</strong></td>
        <td><span class="badge badge-sent">${esc(q.status)}</span></td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/quote/${esc(q.public_token)}'">View/Print</button>
          <button class="btn btn-sm btn-outline" onclick="copyLink('quote','${esc(q.public_token)}')">Copy Link</button>
          ${q.status !== "CONVERTED" ? `<button class="btn btn-sm btn-primary" onclick="convertQuote(${q.id})">Convert to Bill</button>` : ""}
        </td>
      </tr>`
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Custom Quotations (Registered &amp; Walk-in)</h2>
      <button class="btn btn-primary" onclick="openCreateQuoteModal()">+ New Quotation</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Quote #</th><th>Customer</th><th>Type</th><th class="num">Total</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No quotations yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openCreateQuoteModal() {
  const prodOpts = state.products.map((p) => `<option value="${p.id}">${esc(p.sku)} — ${esc(p.name)} (₹${p.b2c_price || p.b2b_price})</option>`).join("");
  openModal(
    "Create Custom Quotation (Any Customer)",
    `<form onsubmit="submitQuote(event)">
       <div class="form-grid">
         <div class="field"><label>Customer Name *</label><input id="q-cname" required /></div>
         <div class="field"><label>Company (Optional)</label><input id="q-comp" /></div>
         <div class="field"><label>Phone</label><input id="q-phone" /></div>
         <div class="field"><label>GSTIN (Optional — auto-marks B2B)</label><input id="q-gstin" /></div>
         <div class="field"><label>Valid Until</label><input id="q-valid" type="date" /></div>
       </div>
       <div class="form-grid">
         <div class="field"><label>Product</label><select id="q-prod">${prodOpts}</select></div>
         <div class="field"><label>Qty</label><input id="q-qty" type="number" min="1" value="10" /></div>
         <div class="field"><label>Custom Unit Price (₹, optional)</label><input id="q-price" type="number" step="0.01" placeholder="Uses catalog price if blank" /></div>
       </div>
       <div class="form-grid">
         <div class="field"><label>Delivery Cost (₹)</label><input id="q-deliv" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>One-Time Label Printing Cost (₹)</label><input id="q-label" type="number" step="0.01" value="0" /></div>
       </div>
       <div class="field"><label>Notes</label><input id="q-notes" placeholder="Payment terms, delivery schedule, etc." /></div>
       <button class="btn btn-primary" type="submit">Create &amp; Share Quotation</button>
     </form>`
  );
}

export async function submitQuote(e) {
  e.preventDefault();
  try {
    const pid = document.getElementById("q-prod").value;
    const p = state.products.find((x) => String(x.id) === String(pid));
    if (!p) throw new Error("Add at least one SKU to Inventory before creating a quotation.");
    const customPrice = document.getElementById("q-price").value;
    const gstin = document.getElementById("q-gstin").value.trim();
    const uPrice = customPrice ? parseFloat(customPrice) : Number(gstin ? (p.b2b_price || p.b2c_price) : (p.b2c_price || p.b2b_price));
    const res = await api("/api/quotations", {
      method: "POST",
      body: JSON.stringify({
        customer_name: document.getElementById("q-cname").value,
        customer_company: document.getElementById("q-comp").value,
        customer_phone: document.getElementById("q-phone").value,
        customer_gstin: gstin,
        quote_type: gstin ? "B2B" : "B2C",
        valid_until: document.getElementById("q-valid").value,
        delivery_cost: parseFloat(document.getElementById("q-deliv").value || 0),
        label_printing_cost: parseFloat(document.getElementById("q-label").value || 0),
        notes: document.getElementById("q-notes").value,
        items: [{ product_id: p.id, sku: p.sku, item_name: p.name, unit: p.unit, qty: parseInt(document.getElementById("q-qty").value || 1, 10), unit_price: uPrice, gst_rate: p.gst_rate }],
      }),
    });
    closeModal();
    toast(`Quotation ${res.quote_number} created!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function convertQuote(qid) {
  try {
    const res = await api(`/api/quotations/${qid}/convert`, { method: "POST" });
    toast(`Converted to Invoice ${res.bill_number}!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
