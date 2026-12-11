/* Sales invoices, invoice composer/editor, delivery confirmation, and quotations */
import { api, closeModal, copyLink, dateMatchesPeriod, esc, fmtINR, hasPerm, isAiScanEnabled, openModal, renderPeriodSelectHTML, resetDraftObject, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate, renderImportedInvoiceDocument, renderPrintableBillHTML } from "../print.js";
import { matchCatalogProduct, matchPartyByNameOrGstin, runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

let showBillBulkMenu = false;
export const draftBillItems = [];
export const draftBillForm = {};
let createBillPreview = false;
let editingBillId = null;
let pendingSalesScanFile = null;
let billPrintCopyLabel = "Original for Recipient";
let draftQuoteItems = [];

function addDaysToIso(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return "";
  dt.setDate(dt.getDate() + Number(days || 0));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

function getDefaultDueDays() {
  const raw = parseInt(state.settings?.default_due_days || "7", 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : 7;
}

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
    const isCancelled = (bill.status || "ACTIVE") === "CANCELLED";
    let payMatches = false;
    if (state.billPaymentFilter === "CANCELLED") payMatches = isCancelled;
    else if (state.billPaymentFilter === "TOTAL") payMatches = !isCancelled;
    else if (state.billPaymentFilter === "UNPAID") payMatches = !isCancelled && !["PAID", "CANCELLED"].includes(bill.payment_status);
    else payMatches = !isCancelled && bill.payment_status === state.billPaymentFilter;
    const text = [bill.bill_number, bill.customer_name, bill.customer_phone, bill.customer_gstin, bill.bill_type, bill.payment_status, bill.status, bill.delivery_status].join(" ").toLocaleLowerCase();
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

export function setBillPrintCopy(label) {
  billPrintCopyLabel = label || "Original for Recipient";
  const el = document.getElementById("bill-copy-badge");
  if (el) el.textContent = billPrintCopyLabel.toUpperCase();
}

export async function openProfitDetailsModal(id) {
  try {
    const res = await api(`/api/bills/${id}/profit`);
    openModal(`Profit Details — ${res.bill_number}`, `
      <div class="profit-formula-box">
        <div class="pf-row"><span>Sales Amount (Net of Discounts)</span><strong>${fmtINR(res.sales_amount)}</strong></div>
        <div class="pf-row"><span>(-) Cost of Goods Sold (COGS)</span><strong>${fmtINR(res.cogs_amount)}</strong></div>
        <div class="pf-row"><span>(-) Operating Costs (Delivery + Label)</span><strong>${fmtINR(res.operating_costs)}</strong></div>
        <div class="pf-row pf-net"><span>Net Invoice Profit (${Number(res.margin_pct || 0).toFixed(1)}%)</span><strong style="color:${res.net_profit >= 0 ? "#15803d" : "#dc2626"};">${fmtINR(res.net_profit)}</strong></div>
      </div>
      <div class="table-wrap" style="margin-top:12px;">
        <table>
          <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Sell Total</th><th class="num">Purchase Cost</th><th class="num">Line Profit</th></tr></thead>
          <tbody>${(res.items || []).map((it) => `<tr><td><strong>${esc(it.item_name)}</strong></td><td class="num">${it.qty}</td><td class="num">${fmtINR(it.line_sales)}</td><td class="num">${fmtINR(it.line_cogs)}</td><td class="num" style="color:${it.line_profit >= 0 ? "#15803d" : "#dc2626"};"><strong>${fmtINR(it.line_profit)}</strong></td></tr>`).join("")}</tbody>
        </table>
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:14px;"><button class="btn btn-primary" onclick="closeModal()">Close</button></div>
    `);
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderBillDetail() {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(state.billViewId));
  if (!bill) return `<div class="topbar"><h2>Invoice not found</h2><button class="btn btn-outline" onclick="backToBills()">Back to Sales Invoices</button></div>`;
  const isCancelled = (bill.status || "ACTIVE") === "CANCELLED";
  const isPaid = String(bill.payment_status || "").toUpperCase() === "PAID";
  const isDelivered = String(bill.delivery_status || "").toUpperCase() === "DELIVERED";
  const canEdit = hasPerm("sales") && !bill.is_imported_summary;
  const statusLabel = isCancelled ? "Cancelled" : bill.payment_status === "PARTIAL" ? "Partially Paid" : isPaid ? "Paid" : "Unpaid";
  const statusClass = isCancelled ? "badge-unpaid" : isPaid ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid";
  const docHTML = bill.is_imported_summary && bill.invoice_details
    ? renderImportedInvoiceDocument(bill)
    : renderPrintableBillHTML(bill, state.settings, true);
  const matchedPayments = (state.paymentsIn || []).filter((p) =>
    (p.allocations || []).some((a) => Number(a.bill_id) === Number(bill.id)) ||
    (p.reference_no && p.reference_no === bill.bill_number)
  );
  const payListHtml = matchedPayments.length
    ? matchedPayments.map((p) => {
        const alloc = (p.allocations || []).find((a) => Number(a.bill_id) === Number(bill.id));
        const recAmt = alloc ? Number(alloc.amount_applied || 0) : Number(p.amount_received || 0);
        const recDisc = alloc ? Number(alloc.discount_applied || 0) : Number(p.discount_amount || 0);
        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-top:1px solid #f1f5f9;font-size:12px;">
          <div>
            <button class="party-invoice-link" onclick="openPaymentInDetailModal(${p.id})"><strong>${esc(p.payment_number)}</strong></button>
            <div class="muted">${esc(formatBillDate(p.payment_date))} · ${esc(p.payment_mode || "Cash")}</div>
          </div>
          <div style="text-align:right;">
            <strong>${fmtINR(recAmt)}</strong>
            ${recDisc > 0 ? `<div class="muted">Disc ${fmtINR(recDisc)}</div>` : ""}
          </div>
        </div>`;
      }).join("")
    : Number(bill.amount_received || 0) > 0
      ? `<div style="padding:6px 0;border-top:1px solid #f1f5f9;font-size:12px;color:#475569;">Recorded directly on invoice (${esc(bill.payment_mode || "Cash")}) — ${fmtINR(bill.amount_received)}</div>`
      : `<div style="padding:6px 0;border-top:1px solid #f1f5f9;font-size:12px;color:#64748b;">No payments recorded yet.</div>`;

  return `<div class="bill-detail-page">
    <div class="bill-detail-header no-print">
      <button class="btn btn-outline" onclick="backToBills()">← Sales Invoices</button>
      <div class="bill-detail-heading"><div><small>SALES INVOICE${bill.is_historical ? " • ARCHIVE" : ""}</small><h2>${esc(bill.bill_number)}</h2></div><span class="badge ${statusClass}">${statusLabel}</span></div>
      <div class="bill-detail-actions">
        <select class="invoice-filter" aria-label="Print copy type" onchange="setBillPrintCopy(this.value)">
          <option ${billPrintCopyLabel === "Original for Recipient" ? "selected" : ""}>Original for Recipient</option>
          <option ${billPrintCopyLabel === "Duplicate for Transporter" ? "selected" : ""}>Duplicate for Transporter</option>
          <option ${billPrintCopyLabel === "Triplicate for Supplier" ? "selected" : ""}>Triplicate for Supplier</option>
        </select>
        <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view')&&(document.getElementById('tax-inv-view').style.display='block',document.getElementById('paper-slip-view').style.display='none')">Invoice</button>
        ${!bill.is_imported_summary ? `<button class="btn btn-outline" onclick="document.getElementById('tax-inv-view')&&(document.getElementById('tax-inv-view').style.display='none',document.getElementById('paper-slip-view').style.display='block')">Paper Slip</button>` : ""}
        <button class="btn btn-outline" onclick="window.print()">Print / Save PDF</button>
        ${bill.public_token ? `<button class="btn btn-outline" onclick="copyLink('bill','${esc(bill.public_token)}')">Copy public link</button>` : ""}
        ${(hasPerm("reports") || hasPerm("sales")) && !bill.is_imported_summary ? `<button class="btn btn-outline" onclick="openProfitDetailsModal(${bill.id})">Profit Details</button>` : ""}
        ${canEdit && !isCancelled ? `<button class="btn btn-outline" onclick="openCreditNoteForBill(${bill.id})">Issue Credit Note</button>` : ""}
        ${canEdit && !isCancelled && !isDelivered ? `<button class="btn btn-outline" onclick="openDeliveryModal(${bill.id}, '${esc(bill.bill_number)}')">Confirm delivery</button>` : isDelivered ? `<span class="badge badge-delivered">Delivered</span>` : ""}
        ${canEdit && !isCancelled && !isPaid ? `<button class="btn btn-outline" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
        ${canEdit ? `<button class="btn btn-outline" onclick="duplicateBill(${bill.id})">Duplicate</button>` : ""}
        ${canEdit && !isCancelled ? `<button class="btn btn-outline" style="color:#dc2626;" onclick="cancelBill(${bill.id})">Cancel Invoice</button>` : ""}
        ${canEdit && !isCancelled ? `<button class="btn btn-primary" onclick="openEditBillModal(${bill.id})">Edit Invoice</button>` : ""}
      </div>
    </div>
    <div style="text-align:right;margin-bottom:6px;"><span id="bill-copy-badge" class="badge" style="background:#eef2ff;color:#4338ca;font-size:11px;">${esc(billPrintCopyLabel.toUpperCase())}</span></div>
    <div class="bill-detail-layout">
      <div class="bill-detail-document">${docHTML}</div>
      <aside class="bill-payment-history no-print"><div class="bill-payment-history-head"><div><small>PAYMENT HISTORY</small><h3>${esc(bill.bill_number)}</h3></div><span class="badge ${isCancelled ? "badge-unpaid" : isDelivered ? "badge-delivered" : "badge-pending"}">${isCancelled ? "Cancelled" : isDelivered ? "Delivered" : "Pending delivery"}</span></div>
        <div class="bill-history-stat"><span>Invoice amount</span><strong>${fmtINR(bill.grand_total)}</strong></div>
        <div class="bill-history-stat"><span>Amount received</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div>
        ${Number(bill.settlement_discount || 0) > 0 ? `<div class="bill-history-stat"><span>Settlement discount</span><strong>${fmtINR(bill.settlement_discount)}</strong></div>` : ""}
        <div class="bill-history-total"><span>Balance amount</span><strong>${fmtINR(isCancelled ? 0 : billOutstandingAmount(bill))}</strong></div>
        <div class="bill-history-meta"><span>Invoice date</span><strong>${esc(formatBillDate(bill.bill_date))}</strong><span>Due date</span><strong>${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</strong><span>Payment mode</span><strong>${esc(bill.payment_mode || "—")}</strong><span>Public view</span><strong>${bill.public_token ? `<a href="#/view/bill/${esc(bill.public_token)}">Open customer view</a>` : "—"}</strong></div>
        <div style="margin-top:12px;"><small style="font-size:10.5px;font-weight:700;color:#64748b;letter-spacing:.04em;">RECEIPTS (${matchedPayments.length})</small>${payListHtml}</div>
        ${canEdit && !isCancelled && !isPaid ? `<button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px;" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
      </aside>
    </div>
  </div>`;
}

export async function duplicateBill(id) {
  try {
    const res = await api(`/api/bills/${id}/duplicate`, { method: "POST", body: JSON.stringify({}) });
    await triggerLoadAll();
    state.billViewId = Number(res.id);
    state.tab = "bill_view";
    triggerRender();
    toast(`Duplicated as ${res.bill_number}. You can edit items or due date now.`);
  } catch (err) {
    toast(err.message, true);
  }
}

export async function cancelBill(id) {
  const bill = state.bills.find((b) => Number(b.id) === Number(id));
  if (!window.confirm(`Cancel invoice ${bill?.bill_number || id}? Stock for active items will be restored.`)) return;
  try {
    await api(`/api/bills/${id}/cancel`, { method: "POST", body: JSON.stringify({}) });
    await triggerLoadAll();
    triggerRender();
    toast(`Invoice ${bill?.bill_number || ""} cancelled.`);
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderBills(renderCreateDropdownFn) {
  const base = getBillListBase();
  const activeBase = base.filter((b) => (b.status || "ACTIVE") !== "CANCELLED");
  const filtered = getVisibleBills();
  const paid = activeBase.filter((b) => b.payment_status === "PAID");
  const unpaid = activeBase.filter((b) => b.payment_status !== "PAID");
  const cancelled = base.filter((b) => (b.status || "ACTIVE") === "CANCELLED");
  const totalActiveCount = state.bills.filter((b) => (b.status || "ACTIVE") !== "CANCELLED").length;
  const canEdit = hasPerm("sales");
  const rows = filtered
    .map((b) => {
      const isCancelled = (b.status || "ACTIVE") === "CANCELLED";
      const paymentLabel = isCancelled ? "Cancelled" : b.payment_status === "PARTIAL" ? "Partially Paid" : b.payment_status === "PAID" ? "Paid" : "Unpaid";
      const statusClass = isCancelled ? "badge-unpaid" : b.payment_status === "PAID" ? "badge-paid" : b.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid";
      const searchText = [b.bill_number, b.customer_name, b.customer_phone, b.customer_gstin, b.bill_type, b.payment_status, b.status, b.delivery_status].join(" ").toLocaleLowerCase();
      return `
      <tr class="invoice-row-clickable ${isCancelled ? "row-cancelled" : ""}" data-bill-row data-bill-id="${b.id}" data-search="${esc(searchText)}" onclick="handleBillRowClick(event, ${b.id})">
        <td class="select-cell">${b.is_imported_summary ? "—" : `<input type="checkbox" aria-label="Select invoice ${esc(b.bill_number)}" value="${b.id}" onchange="updateBillSelectionBar()" />`}</td>
        <td class="invoice-date-cell">${esc(formatBillDate(b.bill_date))}</td>
        <td><strong>${esc(b.bill_number)}</strong></td>
        <td><strong>${esc(b.customer_name)}</strong>${b.customer_gstin ? `<br><small class="muted">GSTIN: ${esc(b.customer_gstin)}</small>` : ""}</td>
        <td class="due-cell">${isCancelled ? "Cancelled" : esc(formatBillDueIn(b))}</td>
        <td class="invoice-amount"><strong>${fmtINR(b.grand_total)}</strong>${!isCancelled && b.payment_status !== "PAID" ? `<small>${fmtINR(billOutstandingAmount(b))} due</small>` : ""}</td>
        <td><span class="badge ${statusClass}">${paymentLabel}</span><small class="invoice-delivery ${b.delivery_status === "DELIVERED" ? "text-success" : ""}">${isCancelled ? "Void" : b.delivery_status === "DELIVERED" ? "Delivered" : "Delivery pending"}</small></td>
        <td class="invoice-actions-cell">
          <div class="bill-actions-wrap">
            <button class="icon-action" aria-label="Actions for ${esc(b.bill_number)}" onclick="event.stopPropagation();toggleBillActions(${b.id})">⋮</button>
            <div class="bill-actions-menu" id="bill-actions-${b.id}">
              <button onclick="event.stopPropagation();openBillDetail(${b.id})">View Invoice</button>
              ${canEdit && !b.is_imported_summary ? `
                ${!isCancelled ? `<button onclick="event.stopPropagation();openEditBillModal(${b.id})">Edit Invoice</button>` : ""}
                <button onclick="event.stopPropagation();duplicateBill(${b.id})">Duplicate</button>
                <button onclick="event.stopPropagation();copyLink('bill','${esc(b.public_token)}')">Copy public link</button>
                ${!isCancelled && b.delivery_status !== "DELIVERED" ? `<button onclick="event.stopPropagation();openDeliveryModal(${b.id}, '${esc(b.bill_number)}')">Confirm delivery</button>` : ""}
                ${!isCancelled && b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();openBillPaymentModal(${b.id})">Record payment</button>` : ""}
                ${!isCancelled && b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();markBillPaid(${b.id})">Mark as paid</button>` : ""}
                ${!isCancelled ? `<button style="color:#dc2626;" onclick="event.stopPropagation();cancelBill(${b.id})">Cancel Invoice</button>` : ""}` : ""}
            </div>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  const statCard = (key, label, amount, subLabel, tone) => `<button class="invoice-stat ${tone} ${state.billPaymentFilter === key ? "selected" : ""}" onclick="state.billPaymentFilter='${key}';renderApp()"><span>${label}</span><strong>${fmtINR(amount)}</strong><small class="stat-count">${subLabel}</small></button>`;
  const emptyText = state.bills.length ? "No invoices match these filters." : "No invoices created yet.";

  return `
    <div class="topbar">
      <h2>Sales Invoices (${totalActiveCount})</h2>
      <div class="invoice-top-actions">
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid">
      ${statCard("TOTAL", "Total Sales", moneyTotal(activeBase), `${activeBase.length} invoices`, "stat-total")}
      ${statCard("PAID", "Paid", paid.reduce((s, b) => s + Number(b.amount_received || b.grand_total || 0), 0), `${paid.length} invoices`, "stat-paid")}
      ${statCard("UNPAID", "Unpaid / Partial", unpaid.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0), `${unpaid.length} invoices`, "stat-unpaid")}
      ${statCard("CANCELLED", "Cancelled", moneyTotal(cancelled), `${cancelled.length} invoices`, "stat-cancelled")}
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
      <span class="list-count-pill">Showing ${filtered.length} of ${base.length}</span>
      <div class="bill-bulk-wrap">
        <button class="btn btn-outline" onclick="toggleBillBulkMenu()">▤ Bulk Actions ▾</button>
        <div class="bill-bulk-menu ${showBillBulkMenu ? "open" : ""}">
          <button onclick="selectVisibleBills(true)">Select visible invoices</button>
          <button onclick="selectVisibleBills(false)">Clear selection</button>
          <button onclick="downloadSelectedBillsCsv()">Export selected as CSV</button>
        </div>
      </div>
      ${canEdit ? `<div class="invoice-create-split">
        <button class="btn btn-primary invoice-create-main" onclick="createInvoiceDirect()">Create Sales Invoice</button>
        <button class="invoice-create-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-top')">▾</button>
        ${renderCreateDropdownFn("create-dd-top")}
      </div>` : ""}
    </div>
    <div id="bill-selection-bar" class="bulk-sel-bar" style="display:none;">
      <strong id="bill-sel-count">0 invoices selected</strong>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-outline" onclick="bulkPrintSelectedBills()">Bulk Print Selected</button>
        <button class="btn btn-sm btn-outline" onclick="downloadSelectedBillsCsv()">Download CSV</button>
        <button class="btn btn-sm btn-outline" onclick="selectVisibleBills(false)">Clear Selection</button>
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

export function updateBillSelectionBar() {
  const checked = [...document.querySelectorAll("[data-bill-row] input[type=checkbox]:checked")];
  const bar = document.getElementById("bill-selection-bar");
  const count = document.getElementById("bill-sel-count");
  if (!bar) return;
  bar.style.display = checked.length ? "flex" : "none";
  if (count) count.textContent = `${checked.length} invoice${checked.length === 1 ? "" : "s"} selected`;
}

export function selectVisibleBills(checked) {
  document.querySelectorAll("[data-bill-row]:not([hidden]) input[type=checkbox]").forEach((el) => { el.checked = checked; });
  showBillBulkMenu = false;
  document.querySelector(".bill-bulk-menu")?.classList.remove("open");
  updateBillSelectionBar();
}

export function bulkPrintSelectedBills() {
  const ids = [...document.querySelectorAll("[data-bill-row] input[type=checkbox]:checked")].map((el) => Number(el.value));
  const selected = state.bills.filter((b) => ids.includes(Number(b.id)));
  if (!selected.length) { toast("Select one or more invoices first", true); return; }
  const html = selected.map((b) => `<div style="page-break-after:always;margin-bottom:24px;">${renderPrintableBillHTML(b, state.settings, false)}</div>`).join("");
  const win = window.open("", "_blank");
  if (!win) { toast("Allow popups to print multiple invoices.", true); return; }
  win.document.write(`<!doctype html><html><head><title>Bulk Print Invoices</title><link rel="stylesheet" href="/static/styles.css" /></head><body style="background:#fff;padding:16px;">${html}<script>setTimeout(()=>window.print(),350);</script></body></html>`);
  win.document.close();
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
  link.download = "billeez_invoices.csv";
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
    <div class="form-grid">
      <div class="field"><label>Amount received now (₹)</label><input id="bill-payment-amount" type="number" min="0" max="${outstanding.toFixed(2)}" step="0.01" required value="${outstanding.toFixed(2)}" /></div>
      <div class="field"><label>Discount during Payment In (₹)</label><input id="bill-payment-discount" type="number" min="0" max="${outstanding.toFixed(2)}" step="0.01" value="0" /></div>
    </div>
    <div class="field"><label>Payment mode</label><select id="bill-payment-mode"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Cheque</option></select></div>
    <div class="bill-payment-preview"><span>Invoice amount <strong>${fmtINR(bill.grand_total)}</strong></span><span>Prev. received + disc <strong>${fmtINR(Number(bill.amount_received || 0) + Number(bill.settlement_discount || 0))}</strong></span><span>Balance after payment <strong id="bill-payment-balance">${fmtINR(0)}</strong></span></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;"><button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button><button class="btn btn-primary" type="submit">Save Payment</button></div>
  </form>`);
  const amountInput = document.getElementById("bill-payment-amount");
  const discInput = document.getElementById("bill-payment-discount");
  const updatePreview = (changedField) => {
    let amt = Math.max(0, Number(amountInput?.value || 0));
    let disc = Math.max(0, Number(discInput?.value || 0));
    if (changedField === "discount" && discInput) {
      disc = Math.min(outstanding, disc);
      amt = Math.max(0, Number((outstanding - disc).toFixed(2)));
      if (amountInput) amountInput.value = amt.toFixed(2);
    } else if (amt + disc > outstanding) {
      disc = Math.max(0, Number((outstanding - amt).toFixed(2)));
      if (discInput) discInput.value = disc.toFixed(2);
    }
    const bal = Math.max(0, outstanding - amt - disc);
    const balance = document.getElementById("bill-payment-balance");
    if (balance) balance.textContent = fmtINR(bal);
  };
  amountInput?.addEventListener("input", () => updatePreview("amount"));
  discInput?.addEventListener("input", () => updatePreview("discount"));
}

export async function submitBillPayment(event, id) {
  event.preventDefault();
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  const outstanding = billOutstandingAmount(bill);
  const payment = Math.max(0, Number(document.getElementById("bill-payment-amount").value || 0));
  const discountNow = Math.max(0, Number(document.getElementById("bill-payment-discount")?.value || 0));
  if (payment + discountNow <= 0 || payment + discountNow > outstanding + 0.01) {
    toast("Enter an amount + discount within the outstanding balance.", true);
    return;
  }
  const amountReceived = Math.min(Number(bill.grand_total || 0), Number(bill.amount_received || 0) + payment);
  const totalDiscount = Number(bill.settlement_discount || 0) + discountNow;
  const remaining = Math.max(0, Number(bill.grand_total || 0) - amountReceived - totalDiscount);
  const paymentStatus = remaining <= 0.01 ? "PAID" : amountReceived > 0 || totalDiscount > 0 ? "PARTIAL" : "UNPAID";
  try {
    await api(`/api/bills/${id}/payment`, { method: "PUT", body: JSON.stringify({ payment_status: paymentStatus, amount_received: amountReceived, discount_amount: totalDiscount, payment_mode: document.getElementById("bill-payment-mode").value }) });
    closeModal();
    await triggerLoadAll();
    if (state.tab === "bill_view") state.billViewId = Number(id);
    triggerRender();
    toast(discountNow > 0 ? "Payment & settlement discount recorded." : "Payment recorded.");
  } catch (err) {
    if (isNetworkError(err) && Number(id) > 0) {
      const mode = document.getElementById("bill-payment-mode").value;
      await queueOfflineMutation("RECORD_BILL_PAYMENT", "", { bill_id: Number(id), amount_received: amountReceived, discount_amount: totalDiscount, payment_mode: mode });
      bill.amount_received = amountReceived;
      bill.settlement_discount = totalDiscount;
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
  draftBillItems.length = 0;
  createBillPreview = false;
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const defaultDays = getDefaultDueDays();
  resetDraftObject(draftBillForm, {
    bill_type: billType || "B2C",
    manual_bill_type: false,
    customer_id: "",
    customer_name: "",
    customer_phone: "",
    customer_gstin: "",
    customer_state: state.settings.business_state || "Haryana",
    customer_address: "",
    party_query: "",
    bill_date: date,
    payment_terms_days: String(defaultDays),
    due_date: addDaysToIso(date, defaultDays),
    delivery_cost: 0,
    label_printing_cost: 0,
    additional_charges: 0,
    additional_charge_label: "Additional Charges",
    additional_charge_gst_rate: 0,
    discount_amount: 0,
    discount_mode: "AFTER_TAX",
    round_off: 0,
    round_off_dir: "ADD",
    auto_round_off: false,
    amount_received: 0,
    payment_mode: "Cash",
    use_split_payments: false,
    split_payments: [],
    repeat_enabled: false,
    repeat_every_n: 1,
    repeat_unit: "Months",
    repeat_end_date: "",
    notes: "",
    mark_fully_paid: false,
  });
  renderCreateBillModal();
}

export function openEditBillModal(id) {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  editingBillId = Number(id);
  createBillPreview = false;
  const defaultDays = getDefaultDueDays();
  const billDate = bill.bill_date || "";
  const dueDate = bill.due_date || addDaysToIso(billDate, defaultDays);
  let breakdown = [];
  try { breakdown = bill.payment_breakdown_json ? JSON.parse(bill.payment_breakdown_json) : []; } catch { breakdown = []; }
  let repeatCfg = null;
  try { repeatCfg = bill.repeat_config_json ? JSON.parse(bill.repeat_config_json) : null; } catch { repeatCfg = null; }
  const roVal = Number(bill.round_off || 0);
  resetDraftObject(draftBillForm, {
    bill_type: bill.bill_type || (bill.customer_gstin ? "B2B" : "B2C"),
    manual_bill_type: true,
    customer_id: bill.customer_id ? String(bill.customer_id) : "",
    customer_name: bill.customer_name || "",
    customer_phone: bill.customer_phone || "",
    customer_gstin: bill.customer_gstin || "",
    customer_state: bill.customer_state || state.settings.business_state || "Haryana",
    customer_address: bill.customer_address || "",
    party_query: "",
    bill_date: billDate,
    payment_terms_days: bill.payment_terms_days != null ? String(bill.payment_terms_days) : "custom",
    due_date: dueDate,
    delivery_cost: Number(bill.delivery_cost || 0),
    label_printing_cost: Number(bill.label_printing_cost || 0),
    additional_charges: Number(bill.additional_charges || 0),
    additional_charge_label: bill.additional_charge_label || "Additional Charges",
    additional_charge_gst_rate: Number(bill.additional_charge_gst_rate || 0),
    discount_amount: Number(bill.discount_amount || 0),
    discount_mode: bill.discount_mode || "AFTER_TAX",
    round_off: Math.abs(roVal),
    round_off_dir: roVal < 0 ? "REDUCE" : "ADD",
    auto_round_off: false,
    amount_received: Number(bill.amount_received || (bill.payment_status === "PAID" ? bill.grand_total : 0)),
    payment_mode: bill.payment_mode || "Cash",
    use_split_payments: Array.isArray(breakdown) && breakdown.length > 1,
    split_payments: Array.isArray(breakdown) && breakdown.length ? breakdown : [],
    repeat_enabled: Boolean(repeatCfg?.enabled),
    repeat_every_n: Number(repeatCfg?.every_n || 1),
    repeat_unit: repeatCfg?.unit || "Months",
    repeat_end_date: repeatCfg?.end_date || "",
    notes: bill.notes || "",
    mark_fully_paid: bill.payment_status === "PAID",
  });
  draftBillItems.length = 0;
  draftBillItems.push(...(bill.items || []).map((item) => ({
    product_id: item.product_id || "",
    sku: item.sku || "",
    item_name: item.item_name || "",
    hsn_code: item.hsn_code || "",
    unit: item.unit || "Unit",
    qty: Number(item.qty || 1),
    unit_price: Number(item.unit_price || 0),
    discount_pct: Number(item.discount_pct || 0),
    gst_rate: Number(item.gst_rate || 0),
  })));
  renderCreateBillModal();
}

export function setBillPaymentTerms(termVal) {
  draftBillForm.payment_terms_days = termVal;
  if (termVal !== "custom" && draftBillForm.bill_date) {
    draftBillForm.due_date = addDaysToIso(draftBillForm.bill_date, parseInt(termVal, 10));
    const dueEl = document.getElementById("b-due");
    if (dueEl) dueEl.value = draftBillForm.due_date;
  }
}

export function renderBillPartyComboResults(queryText = "") {
  const drop = document.getElementById("b-party-combo-list");
  if (!drop) return;
  const q = String(queryText || "").trim().toLocaleLowerCase();
  const customers = (state.customers || []).slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name));
  const matches = customers.filter((c) => !q || [c.name, c.company_name, c.phone, c.gstin].join(" ").toLocaleLowerCase().includes(q)).slice(0, 25);
  const outstandingByParty = new Map();
  (state.bills || []).filter((b) => (b.status || "ACTIVE") !== "CANCELLED").forEach((b) => {
    const key = String(b.customer_name || "").trim().toLocaleLowerCase();
    outstandingByParty.set(key, (outstandingByParty.get(key) || 0) + billOutstandingAmount(b));
  });
  drop.innerHTML = matches.map((c) => {
    const label = c.company_name || c.name;
    const bal = outstandingByParty.get(String(label).trim().toLocaleLowerCase()) || 0;
    return `<button type="button" class="party-combo-item" onmousedown="event.preventDefault();selectBillCustomer(${c.id});togglePartyCombo(false)">
      <span><strong>${esc(label)}</strong><small>${esc(c.phone || "No phone")}${c.gstin ? ` · ${esc(c.gstin)}` : ""}</small></span>
      <strong style="color:${bal > 0 ? "#dc2626" : "#15803d"};">${bal > 0 ? `Due ${fmtINR(bal)}` : esc(c.customer_type || "B2C")}</strong>
    </button>`;
  }).join("") + `<button type="button" class="party-combo-create" onmousedown="event.preventDefault();togglePartyCombo(false);openAddCustomerModal()">+ Create New Party</button>`;
}

export function togglePartyCombo(open) {
  const drop = document.getElementById("b-party-combo-list");
  if (!drop) return;
  if (open) {
    renderBillPartyComboResults(document.getElementById("b-cname")?.value || "");
    drop.classList.add("open");
  } else {
    drop.classList.remove("open");
  }
}

export function updateBillDraft(key, value) {
  draftBillForm[key] = value;
  if (key === "bill_date" && draftBillForm.payment_terms_days !== "custom") {
    draftBillForm.due_date = addDaysToIso(value, parseInt(draftBillForm.payment_terms_days || getDefaultDueDays(), 10));
    const dueEl = document.getElementById("b-due");
    if (dueEl) dueEl.value = draftBillForm.due_date;
  }
  if (key === "due_date") {
    draftBillForm.payment_terms_days = "custom";
    const termEl = document.getElementById("b-payment-terms");
    if (termEl) termEl.value = "custom";
  }
  if (key === "customer_gstin") {
    const hasG = Boolean(String(value || "").trim());
    if (!draftBillForm.manual_bill_type) {
      const nextType = hasG ? "B2B" : "B2C";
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
    const gstHint = document.getElementById("bill-gstin-req-hint");
    if (gstHint) gstHint.style.display = draftBillForm.bill_type === "B2B" && !hasG ? "block" : "none";
  }
  if (key === "customer_name") {
    draftBillForm.customer_id = "";
    const canSave = Boolean(String(value || "").trim());
    ["btn-save-bill", "btn-save-new-bill"].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn) btn.disabled = !canSave;
    });
    const guardHint = document.getElementById("bill-party-guard-hint");
    if (guardHint) guardHint.style.display = canSave ? "none" : "block";
  }
  if (key === "amount_received") {
    draftBillForm.mark_fully_paid = false;
    const paidChk = document.getElementById("b-mark-fully-paid");
    if (paidChk) paidChk.checked = false;
  }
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
  else if (key === "discount_pct") item.discount_pct = Math.min(100, Math.max(0, Number(value || 0)));
  else item[key] = Number(value || 0);
  refreshBillSummary();
  const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
  const rate = Number(item.gst_rate ?? product?.gst_rate ?? 0);
  const net = Number(item.qty || 0) * Number(item.unit_price || 0) * (1 - Number(item.discount_pct || 0) / 100);
  const lineTotal = document.getElementById(`invoice-line-total-${index}`);
  if (lineTotal) lineTotal.textContent = fmtINR(net * (1 + rate / 100));
  const lineStock = document.getElementById(`invoice-line-stock-${index}`);
  if (lineStock) lineStock.innerHTML = renderBillLineStockCellHTML(product, item, index);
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
      discount_pct: 0,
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
    const isService = product.item_type === "SERVICE";
    const avail = Number(product.available_qty ?? 0);
    const stockStyle = !isService && avail <= 0 ? `style="color:#dc2626;font-weight:600;"` : "";
    const stockText = isService ? "Service" : `${avail} ${esc(product.unit || "units")}${avail <= 0 ? " (neg ok)" : ""}`;
    return `<div class="invoice-picker-row"><div><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · HSN ${esc(product.hsn_code || "—")}</small></div><span ${stockStyle}>${stockText}</span><strong>${fmtINR(price)}</strong><div class="invoice-picker-actions">${!isService ? `<button type="button" class="btn btn-sm btn-outline" onclick="openInlineQuickStock(${product.id})">+ Stock</button>` : ""}<button type="button" class="btn btn-sm btn-outline" onclick="addBillDraftItem(${product.id})">+ Add</button></div></div>`;
  }).join("") || `<div class="invoice-picker-empty">No matching items.</div>`;
}

export function getDraftBillTotals() {
  const lines = draftBillItems.map((item) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    const gross = Number(item.qty || 0) * Number(item.unit_price || 0);
    const discPct = Math.min(100, Math.max(0, Number(item.discount_pct || 0)));
    const net = gross * (1 - discPct / 100);
    const gstRate = Number(item.gst_rate ?? product?.gst_rate ?? 0);
    return { net, gstRate };
  });
  const subtotal = lines.reduce((sum, l) => sum + l.net, 0);
  const discountMode = draftBillForm.discount_mode || "AFTER_TAX";
  const rawDiscount = Math.max(0, Number(draftBillForm.discount_amount || 0));
  const effDiscount = discountMode === "BEFORE_TAX" ? Math.min(subtotal, rawDiscount) : rawDiscount;
  let tax = lines.reduce((sum, l) => {
    let taxable = l.net;
    if (discountMode === "BEFORE_TAX" && subtotal > 0 && effDiscount > 0) {
      taxable = Math.max(0, l.net - effDiscount * (l.net / subtotal));
    }
    return sum + taxable * l.gstRate / 100;
  }, 0);
  const delivery = Math.max(0, Number(draftBillForm.delivery_cost || 0));
  const labelCost = Math.max(0, Number(draftBillForm.label_printing_cost || 0));
  const additional = Math.max(0, Number(draftBillForm.additional_charges || 0));
  const addGstRate = Math.max(0, Number(draftBillForm.additional_charge_gst_rate || 0));
  tax += additional * addGstRate / 100;
  const rawTotal = discountMode === "BEFORE_TAX"
    ? Math.max(0, (subtotal - effDiscount) + tax + delivery + labelCost + additional)
    : Math.max(0, subtotal + tax + delivery + labelCost + additional - effDiscount);
  const manualSign = draftBillForm.round_off_dir === "REDUCE" ? -1 : 1;
  const roundOff = draftBillForm.auto_round_off
    ? Number((Math.round(rawTotal) - rawTotal).toFixed(2))
    : Number((manualSign * Math.abs(Number(draftBillForm.round_off || 0))).toFixed(2));
  return { subtotal, tax, discount: effDiscount, discountMode, delivery, labelCost, additional, roundOff, total: Math.max(0, Number((rawTotal + roundOff).toFixed(2))) };
}

export function refreshBillSummary() {
  const totals = getDraftBillTotals();
  const total = document.getElementById("invoice-grand-total");
  const tax = document.getElementById("invoice-tax-total");
  const subtotal = document.getElementById("invoice-subtotal");
  const roundOffEl = document.getElementById("invoice-round-off");
  const balance = document.getElementById("invoice-balance");
  const received = document.getElementById("b-amount-received");
  const receivedTotal = document.getElementById("invoice-received-total");
  if (total) total.textContent = fmtINR(totals.total);
  if (tax) tax.textContent = fmtINR(totals.tax);
  if (subtotal) subtotal.textContent = fmtINR(totals.subtotal);
  if (roundOffEl) roundOffEl.textContent = `${totals.roundOff >= 0 ? "+" : ""}${fmtINR(totals.roundOff)}`;
  if (draftBillForm.use_split_payments) {
    const splitSum = (draftBillForm.split_payments || []).reduce((s, r) => s + Math.max(0, Number(r.amount || 0)), 0);
    draftBillForm.amount_received = Number(splitSum.toFixed(2));
    if (received) received.value = draftBillForm.amount_received.toFixed(2);
  } else if (draftBillForm.mark_fully_paid && received) {
    received.value = totals.total.toFixed(2);
    draftBillForm.amount_received = totals.total;
  }
  const receivedAmount = Number(received?.value ?? draftBillForm.amount_received ?? 0);
  if (receivedTotal) receivedTotal.textContent = fmtINR(receivedAmount);
  if (balance) balance.textContent = fmtINR(Math.max(0, totals.total - receivedAmount));
}

function renderBillLineStockCellHTML(product, item, index) {
  if (!product) return `<span>—</span>`;
  if (product.item_type === "SERVICE") return `<span class="badge badge-paid">Service</span>`;
  const avail = Number(product.available_qty ?? 0);
  const qty = Math.max(1, Number(item?.qty || 1));
  const unitLabel = esc(product.unit || item?.unit || "");
  const color = avail <= 0 ? "#dc2626" : avail < qty ? "#b45309" : "inherit";
  const warn = avail < qty ? `<small style="display:block;color:#b45309;font-size:10px;">After bill: ${avail - qty}</small>` : "";
  return `<span style="color:${color};font-weight:${avail < qty ? "600" : "400"};">${avail} ${unitLabel}</span>${warn}<button type="button" class="btn btn-sm btn-outline" style="padding:2px 6px;font-size:10.5px;margin-top:3px;" onclick="openInlineQuickStock(${product.id}, ${index})">+ Stock</button>`;
}

export function renderBillItemRows() {
  const body = document.getElementById("invoice-item-rows");
  if (!body) return;
  body.innerHTML = draftBillItems.map((item, index) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    const tax = Number(item.gst_rate ?? product?.gst_rate ?? 0);
    const discPct = Number(item.discount_pct || 0);
    const lineNet = Number(item.qty || 0) * Number(item.unit_price || 0) * (1 - discPct / 100);
    const lineTotal = lineNet * (1 + tax / 100);
    return `<tr class="invoice-item-row-card">
      <td data-label="No.">${index + 1}</td>
      <td data-label="Item"><strong>${esc(product?.name || item.item_name || "Item")}</strong><small>${esc(product?.sku || item.sku || "")}</small></td>
      <td data-label="HSN">${esc(product?.hsn_code || item.hsn_code || "—")}</td>
      <td data-label="Stock" id="invoice-line-stock-${index}">${renderBillLineStockCellHTML(product, item, index)}</td>
      <td data-label="Qty"><input aria-label="Quantity for item ${index + 1}" type="number" min="1" value="${Number(item.qty || 1)}" oninput="updateDraftBillItem(${index}, 'qty', this.value)" /></td>
      <td data-label="Rate"><input aria-label="Price for item ${index + 1}" type="number" min="0" step="0.01" value="${Number(item.unit_price || 0)}" oninput="updateDraftBillItem(${index}, 'unit_price', this.value)" /></td>
      <td data-label="Disc %"><input aria-label="Discount percent for item ${index + 1}" type="number" min="0" max="100" step="0.5" style="width:62px;" value="${discPct}" oninput="updateDraftBillItem(${index}, 'discount_pct', this.value)" /></td>
      <td data-label="Tax %"><input aria-label="GST rate for item ${index + 1}" type="number" min="0" max="28" step="0.5" style="width:58px;" value="${tax}" oninput="updateDraftBillItem(${index}, 'gst_rate', this.value)" /></td>
      <td data-label="Amount" class="num" id="invoice-line-total-${index}">${fmtINR(lineTotal)}</td>
      <td data-label=""><button class="icon-action" type="button" aria-label="Remove ${esc(product?.name || item.item_name || "item")}" onclick="draftBillItems.splice(${index},1);renderCreateBillModal()">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="10" class="invoice-empty">Add an item to start this invoice.</td></tr>`;
  const subtotal = document.getElementById("invoice-subtotal");
  if (subtotal) subtotal.textContent = fmtINR(getDraftBillTotals().subtotal);
}

export function renderBillPreview() {
  const totals = getDraftBillTotals();
  const existing = editingBillId ? state.bills.find((b) => Number(b.id) === Number(editingBillId)) : null;
  const bizState = String(state.settings?.business_state || "Haryana").trim().toLocaleLowerCase();
  const custState = String(draftBillForm.customer_state || bizState).trim().toLocaleLowerCase();
  const interstate = custState !== bizState;
  const previewItems = draftBillItems.map((it) => {
    const prod = state.products.find((p) => String(p.id) === String(it.product_id));
    const qty = Number(it.qty || 1);
    const uPrice = Number(it.unit_price || 0);
    const discPct = Math.min(100, Math.max(0, Number(it.discount_pct || 0)));
    const net = qty * uPrice * (1 - discPct / 100);
    const gstR = Number(it.gst_rate ?? prod?.gst_rate ?? 0);
    const gstAmt = Number((net * gstR / 100).toFixed(2));
    return {
      ...it,
      item_name: prod?.name || it.item_name || "Item",
      hsn_code: prod?.hsn_code || it.hsn_code || "",
      unit: prod?.unit || it.unit || "Unit",
      qty,
      unit_price: uPrice,
      gst_rate: gstR,
      gst_amount: gstAmt,
      line_total: Number((net + gstAmt).toFixed(2)),
    };
  });
  const rec = Number(draftBillForm.amount_received || 0);
  const previewBill = {
    bill_number: existing?.bill_number || `${state.settings?.invoice_prefix || "VT/IN/26-27/"}PREVIEW`,
    bill_type: draftBillForm.bill_type || (draftBillForm.customer_gstin ? "B2B" : "B2C"),
    bill_date: draftBillForm.bill_date,
    due_date: draftBillForm.due_date,
    customer_name: draftBillForm.customer_name || "Customer name",
    customer_phone: draftBillForm.customer_phone || "",
    customer_address: draftBillForm.customer_address || "",
    customer_gstin: draftBillForm.customer_gstin || "",
    customer_state: draftBillForm.customer_state || state.settings?.business_state || "Haryana",
    subtotal: Number(totals.subtotal.toFixed(2)),
    gst_total: Number(totals.tax.toFixed(2)),
    cgst_total: interstate ? 0 : Number((totals.tax / 2).toFixed(2)),
    sgst_total: interstate ? 0 : Number((totals.tax / 2).toFixed(2)),
    igst_total: interstate ? Number(totals.tax.toFixed(2)) : 0,
    delivery_cost: totals.delivery,
    label_printing_cost: totals.labelCost,
    additional_charges: totals.additional,
    additional_charge_label: draftBillForm.additional_charge_label || "Additional Charges",
    discount_amount: totals.discount,
    round_off: totals.roundOff,
    grand_total: totals.total,
    amount_received: rec,
    payment_status: rec >= totals.total && totals.total > 0 ? "PAID" : rec > 0 ? "PARTIAL" : "UNPAID",
    payment_mode: draftBillForm.payment_mode || "Cash",
    notes: draftBillForm.notes || "",
    items: previewItems,
  };
  return `<div class="invoice-preview-wrap">${renderPrintableBillHTML(previewBill, state.settings, false)}</div>`;
}

export function renderCreateBillModal() {
  const prevScroll = document.querySelector(".invoice-editor-screen")?.scrollTop || 0;
  const billType = draftBillForm.bill_type || (draftBillForm.customer_gstin ? "B2B" : "B2C");
  const isB2B = billType === "B2B";
  const hasGstin = Boolean(String(draftBillForm.customer_gstin || "").trim());
  const customers = state.customers.slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name));
  const previewClass = createBillPreview ? "preview-mode" : "";
  const itemTotal = draftBillItems.length;
  const editing = Boolean(editingBillId);
  const invoiceHeading = editing ? "Edit Sales Invoice" : "Create Sales Invoice";
  const aiEnabled = isAiScanEnabled();
  const defDays = getDefaultDueDays();
  const canSaveBill = Boolean(String(draftBillForm.customer_name || "").trim());
  const splitRows = (draftBillForm.split_payments || []).map((row, idx) => `
    <div class="split-pay-row">
      <select onchange="updateBillSplitPayment(${idx}, 'mode', this.value)">
        ${["Cash", "UPI", "Bank Transfer", "Card", "Cheque"].map((m) => `<option ${row.mode === m ? "selected" : ""}>${m}</option>`).join("")}
      </select>
      <input type="number" min="0" step="0.01" value="${Number(row.amount || 0)}" oninput="updateBillSplitPayment(${idx}, 'amount', this.value)" placeholder="Amount ₹" />
      <button type="button" class="icon-action" aria-label="Remove payment row" onclick="removeBillSplitPayment(${idx})">×</button>
    </div>
  `).join("");
  document.getElementById("modal-root").innerHTML = `
    <div class="invoice-editor-screen ${previewClass}">
      <form id="invoice-edit-form" onsubmit="submitBill(event)">
        <header class="invoice-editor-header">
          <button type="button" class="btn btn-outline" onclick="closeModal()">← Exit</button>
          <div class="invoice-editor-title">
            <strong>${invoiceHeading}</strong>
            <span id="invoice-type-badge" class="badge ${isB2B ? "badge-b2b" : "badge-b2c"}">${billType}</span>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;margin-left:8px;cursor:pointer;">
              <input id="b-is-b2b" type="checkbox" ${isB2B ? "checked" : ""} onchange="toggleBillB2B(this.checked)" /> Mark as B2B
            </label>
          </div>
          <div class="invoice-editor-mode"><button type="button" class="${!createBillPreview ? "active" : ""}" onclick="setCreateBillPreview(false)">Edit Mode</button><button type="button" class="${createBillPreview ? "active" : ""}" onclick="setCreateBillPreview(true)">Preview Mode</button></div>
          <div class="invoice-editor-actions">${editing ? "" : `<button id="btn-save-new-bill" type="button" class="btn btn-outline" ${!canSaveBill ? "disabled" : ""} onclick="submitBill(null, true)">Save &amp; New</button>`}<button id="btn-save-bill" type="submit" class="btn btn-primary" ${!canSaveBill ? "disabled" : ""}>${editing ? "Update Invoice" : "Save Invoice"}</button></div>
        </header>
        <div class="invoice-editor-body">
          <aside class="invoice-editor-rail">
            <section class="invoice-scan-panel ${!aiEnabled ? "scan-disabled" : ""}">
              <div class="invoice-scan-title"><span class="invoice-scan-icon">✦</span><div><strong>Autofill this bill</strong><small>${aiEnabled ? "Gemini AI Scan" : "Add-On Disabled"}</small></div></div>
              <label class="invoice-scan-drop" style="${aiEnabled ? "cursor:pointer;" : "opacity:.55;cursor:not-allowed;"}">
                <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" hidden ${!aiEnabled ? "disabled" : ""} onchange="handleSalesScanFile(this)" />
                <strong>▤</strong><span>${aiEnabled ? "Choose PDF or bill photo" : "Gemini Key Required"}</span><small id="sales-scan-file-name">${esc(pendingSalesScanFile?.name || "PDF, JPG, JPEG & PNG · max 5 MB")}</small>
              </label>
              <button id="sales-scan-btn" class="btn btn-primary invoice-scan-proceed" type="button" ${!aiEnabled ? "disabled" : ""} onclick="runSalesScan()">${aiEnabled ? "Scan & Autofill" : "Scan Disabled"}</button>
              <p id="invoice-scan-status" class="invoice-scan-status">${aiEnabled ? "Gemini AI key active for photos & PDFs." : "AI Smart Bill Scan is disabled until a Gemini API key is configured in Settings."}</p>
            </section>
            <div class="invoice-rail-tip"><strong>Quick tips</strong><span>Unified numbering (${esc(state.settings.invoice_prefix || "VT/IN/26-27/")}).</span><span>Default due date is bill date + ${defDays} days.</span><span>Low/0 stock items can still be billed (stock goes negative) or topped up inline via <strong>+ Stock</strong>.</span></div>
          </aside>
          <main class="invoice-editor-main">
            ${createBillPreview ? renderBillPreview() : `
              <div class="invoice-editor-overview">
                <section class="invoice-editor-card invoice-party-details">
                  <div class="invoice-section-heading"><div><small>Bill To</small><h2>Party details</h2></div><button type="button" class="btn btn-sm btn-outline" onclick="openAddCustomerModal()">+ Add Party</button></div>
                  <div class="invoice-party-grid">
                    <div class="field invoice-customer-pick">
                      <label>Customer / Business Name * <span class="muted">(${customers.length} saved parties)</span></label>
                      <div class="party-combo-wrap">
                        <input id="b-cname" required autocomplete="off" placeholder="Search saved party or type new customer name..." value="${esc(draftBillForm.customer_name)}" onfocus="togglePartyCombo(true)" oninput="updateBillDraft('customer_name', this.value);renderBillPartyComboResults(this.value)" onblur="setTimeout(()=>togglePartyCombo(false), 180)" />
                        <div id="b-party-combo-list" class="party-combo-dropdown"></div>
                      </div>
                      <small id="bill-party-guard-hint" style="color:#dc2626;font-size:11px;display:${canSaveBill ? "none" : "block"};margin-top:4px;">Select or enter a party name to enable Save.</small>
                    </div>
                    <div class="field"><label>Phone</label><input id="b-cphone" value="${esc(draftBillForm.customer_phone)}" oninput="updateBillDraft('customer_phone', this.value)" /></div>
                    <div class="field"><label>GSTIN ${isB2B ? "<span style=\"color:#dc2626;\">* (Required for B2B)</span>" : "(auto-marks B2B)"}</label><input id="b-cgstin" ${isB2B ? "required" : ""} value="${esc(draftBillForm.customer_gstin)}" placeholder="${isB2B ? "Enter 15-digit GSTIN *" : "Optional unless B2B"}" oninput="updateBillDraft('customer_gstin', this.value)" /><small id="bill-gstin-req-hint" style="color:#dc2626;font-size:11px;display:${isB2B && !hasGstin ? "block" : "none"};margin-top:4px;">GSTIN is mandatory for B2B invoices.</small></div>
                    <div class="field"><label>State</label><input id="b-cstate" value="${esc(draftBillForm.customer_state)}" oninput="updateBillDraft('customer_state', this.value)" /></div>
                    <div class="field"><label>Billing address</label><input id="b-caddr" value="${esc(draftBillForm.customer_address)}" oninput="updateBillDraft('customer_address', this.value)" /></div>
                  </div>
                </section>
                <section class="invoice-editor-card invoice-details-card">
                  <div class="invoice-section-heading"><div><small>Invoice details</small><h2>Document &amp; Terms</h2></div><span class="invoice-number-note">${editing ? "Editing existing invoice" : `${esc(state.settings.invoice_prefix || "VT/IN/26-27/")} assigned on save`}</span></div>
                  <div class="invoice-details-grid">
                    <div class="field"><label>Invoice date</label><input id="b-date" type="date" value="${esc(draftBillForm.bill_date)}" onchange="updateBillDraft('bill_date', this.value)" /></div>
                    <div class="field"><label>Payment Terms</label>
                      <select id="b-payment-terms" onchange="setBillPaymentTerms(this.value)">
                        <option value="${defDays}" ${String(draftBillForm.payment_terms_days) === String(defDays) ? "selected" : ""}>${defDays} Days (Default)</option>
                        <option value="15" ${draftBillForm.payment_terms_days === "15" ? "selected" : ""}>15 Days</option>
                        <option value="30" ${draftBillForm.payment_terms_days === "30" ? "selected" : ""}>30 Days</option>
                        <option value="0" ${draftBillForm.payment_terms_days === "0" ? "selected" : ""}>Due on Receipt</option>
                        <option value="custom" ${draftBillForm.payment_terms_days === "custom" ? "selected" : ""}>Custom Date</option>
                      </select>
                    </div>
                    <div class="field" style="grid-column:1 / -1;"><label>Due date</label><input id="b-due" type="date" value="${esc(draftBillForm.due_date)}" onchange="updateBillDraft('due_date', this.value)" /></div>
                    <div class="field" style="grid-column:1 / -1;">
                      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" ${draftBillForm.repeat_enabled ? "checked" : ""} onchange="draftBillForm.repeat_enabled=this.checked;renderCreateBillModal()" /> Repeat this Invoice automatically</label>
                      ${draftBillForm.repeat_enabled ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                        <input type="number" min="1" style="width:70px;" value="${Number(draftBillForm.repeat_every_n || 1)}" oninput="draftBillForm.repeat_every_n=Math.max(1,parseInt(this.value||1,10))" />
                        <select onchange="draftBillForm.repeat_unit=this.value">
                          ${["Days", "Weeks", "Months"].map((u) => `<option ${draftBillForm.repeat_unit === u ? "selected" : ""}>${u}</option>`).join("")}
                        </select>
                        <input type="date" title="Repeat ends on" value="${esc(draftBillForm.repeat_end_date || "")}" onchange="draftBillForm.repeat_end_date=this.value" />
                      </div>` : ""}
                    </div>
                  </div>
                </section>
              </div>
              <section class="invoice-editor-card invoice-items-card">
                <div class="invoice-section-heading"><div><small>Items</small><h2>Invoice items</h2></div><div class="invoice-item-actions"><button type="button" class="btn btn-outline" onclick="openAddSkuModal(true, '${billType}')">+ New SKU</button><button type="button" class="btn btn-primary" onclick="openBillItemPicker()">+ Add Item</button></div></div>
                <div class="table-wrap"><table class="invoice-editor-items"><thead><tr><th>No.</th><th>Item</th><th>HSN</th><th>Available</th><th>Qty</th><th>Price / Item</th><th>Disc %</th><th>Tax %</th><th class="num">Amount</th><th></th></tr></thead><tbody id="invoice-item-rows"></tbody></table></div>
                <div class="invoice-item-footer"><button type="button" class="btn btn-sm btn-outline" onclick="openBillItemPicker()">+ Add another item</button><span>${itemTotal} item${itemTotal === 1 ? "" : "s"}</span></div>
              </section>
              <section class="invoice-editor-lower">
                <div class="invoice-editor-card invoice-notes-card"><div class="invoice-section-heading"><div><small>Optional</small><h2>Notes &amp; terms</h2></div></div><textarea id="b-notes" rows="4" placeholder="Add a note for this customer" oninput="updateBillDraft('notes', this.value)">${esc(draftBillForm.notes)}</textarea><div class="invoice-support-links"><span>Customers get a public Billeez link upon save (shareable without login).</span></div></div>
                <aside class="invoice-editor-card invoice-summary-card">
                  <div class="invoice-section-heading"><div><small>Totals</small><h2>Payment summary</h2></div></div>
                  <div class="invoice-cost-fields">
                    <label><span>Delivery cost</span><span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.delivery_cost || 0)}" oninput="updateBillDraft('delivery_cost', this.value)" /></label>
                    <label><span>Label printing cost</span><span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.label_printing_cost || 0)}" oninput="updateBillDraft('label_printing_cost', this.value)" /></label>
                    <div class="invoice-cost-block">
                      <div class="invoice-cost-sub">
                        <input style="flex:1;min-width:0;" placeholder="Additional charges label" value="${esc(draftBillForm.additional_charge_label || "Additional Charges")}" oninput="draftBillForm.additional_charge_label=this.value" />
                        <select aria-label="Additional charge GST" style="width:auto;padding:2px 6px;font-size:11.5px;" onchange="draftBillForm.additional_charge_gst_rate=Number(this.value||0);refreshBillSummary()">${[0, 5, 12, 18, 28].map((r) => `<option value="${r}" ${Number(draftBillForm.additional_charge_gst_rate || 0) === r ? "selected" : ""}>GST ${r}%</option>`).join("")}</select>
                      </div>
                      <label><span>Additional charges</span><span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.additional_charges || 0)}" oninput="updateBillDraft('additional_charges', this.value)" /></label>
                    </div>
                    <div class="invoice-cost-block">
                      <div class="invoice-cost-sub">
                        <span class="tax-mode-pill">
                          <button type="button" class="${draftBillForm.discount_mode === "BEFORE_TAX" ? "active" : ""}" onclick="draftBillForm.discount_mode='BEFORE_TAX';renderCreateBillModal()">Before Tax</button>
                          <button type="button" class="${draftBillForm.discount_mode !== "BEFORE_TAX" ? "active" : ""}" onclick="draftBillForm.discount_mode='AFTER_TAX';renderCreateBillModal()">After Tax</button>
                        </span>
                      </div>
                      <label><span>Invoice Discount</span><span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.discount_amount || 0)}" oninput="updateBillDraft('discount_amount', this.value)" /></label>
                    </div>
                  </div>
                  <div class="invoice-payment-tools" style="margin:6px 0 8px;flex-wrap:wrap;gap:6px;justify-content:space-between;">
                    <label style="cursor:pointer;"><input id="b-auto-round" type="checkbox" ${draftBillForm.auto_round_off ? "checked" : ""} onchange="draftBillForm.auto_round_off=this.checked;renderCreateBillModal()" /> Auto Round Off</label>
                    ${!draftBillForm.auto_round_off ? `<span style="display:inline-flex;gap:4px;align-items:center;">
                      <select style="width:auto;padding:2px 6px;font-size:11.5px;" onchange="draftBillForm.round_off_dir=this.value;refreshBillSummary()">
                        <option value="ADD" ${draftBillForm.round_off_dir !== "REDUCE" ? "selected" : ""}>+ Add</option>
                        <option value="REDUCE" ${draftBillForm.round_off_dir === "REDUCE" ? "selected" : ""}>− Reduce</option>
                      </select>
                      <input type="number" min="0" step="0.01" style="width:74px;padding:3px 6px;text-align:right;" value="${Math.abs(Number(draftBillForm.round_off || 0))}" oninput="draftBillForm.round_off=this.value;refreshBillSummary()" />
                    </span>` : `<strong id="invoice-round-off" style="font-size:12.5px;">₹0.00</strong>`}
                  </div>
                  <div class="invoice-total-row"><span>Subtotal</span><strong id="invoice-subtotal">₹0.00</strong></div><div class="invoice-total-row"><span>Tax</span><strong id="invoice-tax-total">₹0.00</strong></div><div class="invoice-total-row invoice-grand-row"><span>Total Amount</span><strong id="invoice-grand-total">₹0.00</strong></div>
                  <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
                    <label class="invoice-payment-label" style="margin:0;">Amount received</label>
                    <button type="button" class="btn btn-sm btn-outline" onclick="toggleSplitPayment()">${draftBillForm.use_split_payments ? "Single Mode" : "+ Split Payment"}</button>
                  </div>
                  ${draftBillForm.use_split_payments ? `<div class="split-pay-rows">${splitRows}<button type="button" class="btn btn-sm btn-outline" onclick="addBillSplitPayment()">+ Add Payment Mode</button></div>` : ""}
                  <div class="invoice-payment-row" style="${draftBillForm.use_split_payments ? "margin-top:6px;opacity:.75;" : ""}"><span>₹</span><input id="b-amount-received" type="number" min="0" step="0.01" ${draftBillForm.use_split_payments ? "readonly" : ""} value="${Number(draftBillForm.amount_received || 0)}" oninput="updateBillDraft('amount_received', this.value)" /><select id="b-payment-mode" ${draftBillForm.use_split_payments ? "disabled" : ""} onchange="updateBillDraft('payment_mode', this.value)"><option ${draftBillForm.payment_mode === "Cash" ? "selected" : ""}>Cash</option><option ${draftBillForm.payment_mode === "UPI" ? "selected" : ""}>UPI</option><option ${draftBillForm.payment_mode === "Bank Transfer" ? "selected" : ""}>Bank Transfer</option><option ${draftBillForm.payment_mode === "Card" ? "selected" : ""}>Card</option><option ${draftBillForm.payment_mode === "Cheque" ? "selected" : ""}>Cheque</option></select></div>
                  ${!draftBillForm.use_split_payments ? `<div class="invoice-payment-tools"><label><input id="b-mark-fully-paid" type="checkbox" ${draftBillForm.mark_fully_paid ? "checked" : ""} onchange="draftBillForm.mark_fully_paid=this.checked;if(this.checked)document.getElementById('b-amount-received').value=getDraftBillTotals().total.toFixed(2);else document.getElementById('b-amount-received').value='0';draftBillForm.amount_received=document.getElementById('b-amount-received').value;refreshBillSummary()" /> Mark as fully paid</label></div>` : ""}
                  <div class="invoice-total-row invoice-balance-row"><span>Balance Amount</span><strong id="invoice-balance">₹0.00</strong></div>
                </aside>
              </section>`}
          </main>
        </div>
      </form>
      <div class="invoice-item-picker" id="bill-item-picker"><div class="invoice-item-picker-dialog"><div class="invoice-picker-header"><div><small>PRODUCT CATALOG</small><h2>Add Items to Invoice</h2></div><button type="button" class="icon-action" aria-label="Close item picker" onclick="closeBillItemPicker()">×</button></div><div class="invoice-picker-tools"><input id="bill-item-search" type="search" placeholder="Search item, SKU, HSN or category" oninput="renderBillItemPickerRows()" /><button type="button" class="btn btn-outline" onclick="closeBillItemPicker()">Done</button></div><div class="invoice-picker-list" id="bill-item-list"></div></div></div>
      <div class="invoice-item-picker" id="bill-quick-stock-dialog" style="z-index:40;">
        <div class="invoice-item-picker-dialog" style="width:min(440px,100%);">
          <div class="invoice-picker-header">
            <div><small>ADD STOCK ON THE FLY</small><h2 id="qs-item-title">Add Stock</h2></div>
            <button type="button" class="icon-action" aria-label="Close quick add stock" onclick="closeInlineQuickStock()">×</button>
          </div>
          <div style="padding:0 18px 18px;display:grid;gap:10px;">
            <input type="hidden" id="qs-pid" />
            <div style="display:flex;justify-content:space-between;background:#f8fafc;border:1px solid #e2e8f0;border-radius:7px;padding:9px 12px;font-size:12.5px;">
              <div><small class="muted" style="display:block;">Current Stock</small><strong id="qs-curr-stock">0</strong></div>
              <div style="text-align:right;"><small class="muted" style="display:block;">Updated Stock</small><strong id="qs-new-stock" style="color:#15803d;">0</strong></div>
            </div>
            <div class="field" style="margin:0;">
              <label>Quantity to Add (+)</label>
              <input id="qs-qty" type="number" min="1" step="1" value="10" oninput="updateInlineQuickStockPreview()" onkeydown="if(event.key==='Enter'){event.preventDefault();submitInlineQuickStock();}" />
            </div>
            <div class="field" style="margin:0;">
              <label>Remarks / Procurement Note</label>
              <input id="qs-note" value="Procured / added while billing" onkeydown="if(event.key==='Enter'){event.preventDefault();submitInlineQuickStock();}" />
            </div>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px;">
              <button type="button" class="btn btn-outline" onclick="closeInlineQuickStock()">Cancel</button>
              <button type="button" class="btn btn-primary" onclick="submitInlineQuickStock()">Add Stock</button>
            </div>
          </div>
        </div>
      </div>
    </div>`;
  const scroller = document.querySelector(".invoice-editor-screen");
  if (scroller && prevScroll > 0) scroller.scrollTop = prevScroll;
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
  if (!isAiScanEnabled()) { toast("AI Smart Bill Scan is disabled until a Gemini API key is configured in Settings.", true); return; }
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
      draftBillItems.length = 0;
      draftBillItems.push(...ex.items.map((it) => {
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
      }));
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

export function toggleSplitPayment() {
  draftBillForm.use_split_payments = !draftBillForm.use_split_payments;
  if (draftBillForm.use_split_payments && !(draftBillForm.split_payments || []).length) {
    const firstAmt = Number(draftBillForm.amount_received || 0) || getDraftBillTotals().total;
    draftBillForm.split_payments = [{ mode: draftBillForm.payment_mode || "Cash", amount: Number(firstAmt.toFixed(2)) }];
  }
  renderCreateBillModal();
}

export function addBillSplitPayment() {
  draftBillForm.split_payments = draftBillForm.split_payments || [];
  draftBillForm.split_payments.push({ mode: "UPI", amount: 0 });
  renderCreateBillModal();
}

export function removeBillSplitPayment(idx) {
  (draftBillForm.split_payments || []).splice(idx, 1);
  if (!draftBillForm.split_payments.length) draftBillForm.use_split_payments = false;
  renderCreateBillModal();
}

export function updateBillSplitPayment(idx, key, val) {
  const row = (draftBillForm.split_payments || [])[idx];
  if (!row) return;
  row[key] = key === "amount" ? Number(val || 0) : val;
  refreshBillSummary();
}

export function setCreateBillPreview(val) {
  createBillPreview = Boolean(val);
  renderCreateBillModal();
}

export function openInlineQuickStock(productId, rowIdx = null) {
  const pid = productId || draftBillItems[rowIdx]?.product_id;
  if (!pid) return;
  const prod = state.products.find((p) => String(p.id) === String(pid));
  if (!prod) return;
  const dialog = document.getElementById("bill-quick-stock-dialog");
  if (!dialog) return;
  const curQty = Number(prod.stock_qty || 0);
  const rowNeeded = rowIdx !== null ? Math.max(0, Number(draftBillItems[rowIdx]?.qty || 1) - Number(prod.available_qty || 0)) : 0;
  const suggested = rowNeeded > 0 ? rowNeeded : 10;
  document.getElementById("qs-pid").value = String(prod.id);
  document.getElementById("qs-item-title").textContent = `${prod.name} (${prod.sku})`;
  document.getElementById("qs-curr-stock").textContent = `${curQty} ${prod.unit || ""}`;
  document.getElementById("qs-curr-stock").dataset.base = String(curQty);
  document.getElementById("qs-curr-stock").dataset.unit = prod.unit || "";
  const qtyEl = document.getElementById("qs-qty");
  qtyEl.value = String(suggested);
  document.getElementById("qs-note").value = "Procured / added while billing";
  updateInlineQuickStockPreview();
  dialog.classList.add("open");
  qtyEl.focus();
  qtyEl.select();
}

export function updateInlineQuickStockPreview() {
  const base = Number(document.getElementById("qs-curr-stock")?.dataset.base || 0);
  const unit = document.getElementById("qs-curr-stock")?.dataset.unit || "";
  const delta = Math.max(0, parseInt(document.getElementById("qs-qty")?.value || 0, 10) || 0);
  const preview = document.getElementById("qs-new-stock");
  if (preview) preview.textContent = `${base + delta} ${unit}`;
}

export function closeInlineQuickStock() {
  document.getElementById("bill-quick-stock-dialog")?.classList.remove("open");
}

export async function submitInlineQuickStock() {
  const pid = document.getElementById("qs-pid")?.value;
  const delta = parseInt(document.getElementById("qs-qty")?.value || 0, 10);
  const note = (document.getElementById("qs-note")?.value || "Added on the fly during invoicing").trim();
  if (!pid || !delta || delta <= 0) {
    toast("Enter a positive quantity to add.", true);
    return;
  }
  try {
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ mode: "ADD", qty: delta, note }) });
    const prod = state.products.find((p) => String(p.id) === String(pid));
    const pRes = await api("/api/products");
    state.products = pRes.products || [];
    closeInlineQuickStock();
    toast(`Added +${delta} units to ${prod?.sku || "item"}`);
    if (document.getElementById("invoice-item-rows")) renderBillItemRows();
    if (document.getElementById("bill-item-list")) renderBillItemPickerRows();
  } catch (err) {
    toast(err.message, true);
  }
}

export function quickAddStockOnFly(rowIdx) {
  openInlineQuickStock(draftBillItems[rowIdx]?.product_id, rowIdx);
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
        discount_pct: Number(it.discount_pct || 0),
        gst_rate: Number(it.gst_rate ?? p?.gst_rate ?? 0),
      };
    });
    if (!items.length) throw new Error("Add at least one item before saving the invoice.");
    if (!String(draftBillForm.customer_name || "").trim()) throw new Error("Enter a customer name before saving the invoice.");
    if (billType === "B2B" && !String(draftBillForm.customer_gstin || "").trim()) {
      document.getElementById("b-cgstin")?.focus();
      throw new Error("Customer GSTIN is required when marking a bill as B2B.");
    }
    const totals = getDraftBillTotals();
    const total = totals.total;
    const rawSplit = draftBillForm.use_split_payments ? (draftBillForm.split_payments || []).filter((r) => Number(r.amount || 0) > 0) : [];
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
      payment_terms_days: draftBillForm.payment_terms_days === "custom" ? null : parseInt(draftBillForm.payment_terms_days || getDefaultDueDays(), 10),
      delivery_cost: parseFloat(draftBillForm.delivery_cost || 0),
      label_printing_cost: parseFloat(draftBillForm.label_printing_cost || 0),
      additional_charges: parseFloat(draftBillForm.additional_charges || 0),
      additional_charge_label: draftBillForm.additional_charge_label || "Additional Charges",
      additional_charge_gst_rate: Number(draftBillForm.additional_charge_gst_rate || 0),
      discount_amount: parseFloat(draftBillForm.discount_amount || 0),
      discount_mode: draftBillForm.discount_mode || "AFTER_TAX",
      round_off: totals.roundOff,
      auto_round_off: Boolean(draftBillForm.auto_round_off),
      amount_received: amountReceived,
      payment_status: paymentStatus,
      payment_mode: rawSplit.length > 1 ? "Split" : rawSplit.length === 1 ? rawSplit[0].mode : (draftBillForm.payment_mode || "Cash"),
      payment_breakdown: rawSplit.length ? rawSplit : null,
      repeat_config: draftBillForm.repeat_enabled ? { enabled: true, every_n: Number(draftBillForm.repeat_every_n || 1), unit: draftBillForm.repeat_unit || "Months", end_date: draftBillForm.repeat_end_date || "" } : null,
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
  const filter = state.quoteFilter || "ALL";
  const allQuotes = state.quotations || [];
  const filtered = allQuotes.filter((q) => filter === "ALL" || String(q.status || "OPEN").toUpperCase() === filter);
  const rows = filtered
    .map(
      (q) => {
        const st = String(q.status || "OPEN").toUpperCase();
        const badgeCls = st === "CONVERTED" ? "badge-paid" : st === "CLOSED" ? "badge-unpaid" : "badge-sent";
        return `
      <tr>
        <td><strong>${esc(q.quote_number)}</strong><br><small>${esc(q.quote_date)}${q.valid_until ? ` · Valid ${esc(q.valid_until)}` : ""}</small></td>
        <td>${esc(q.customer_company || q.customer_name)}<br><small>${esc(q.customer_phone)}</small></td>
        <td><span class="badge ${q.quote_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(q.quote_type)}</span></td>
        <td class="num"><strong>${fmtINR(q.grand_total)}</strong></td>
        <td><span class="badge ${badgeCls}">${esc(st)}</span></td>
        <td style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/quote/${esc(q.public_token)}'">View/Print</button>
          <button class="btn btn-sm btn-outline" onclick="copyLink('quote','${esc(q.public_token)}')">Copy Link</button>
          ${st === "OPEN" ? `<button class="btn btn-sm btn-primary" onclick="convertQuote(${q.id})">Convert to Bill</button><button class="btn btn-sm btn-outline" onclick="updateQuoteStatus(${q.id}, 'CLOSED')">Close</button>` : ""}
        </td>
      </tr>`;
      }
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Quotation / Estimate (${allQuotes.length})</h2>
      <div class="invoice-top-actions">
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-toolbar">
      <select class="invoice-filter" onchange="state.quoteFilter=this.value;triggerRender()">
        <option value="ALL" ${filter === "ALL" ? "selected" : ""}>Show All (${allQuotes.length})</option>
        <option value="OPEN" ${filter === "OPEN" ? "selected" : ""}>Show Open</option>
        <option value="CONVERTED" ${filter === "CONVERTED" ? "selected" : ""}>Converted</option>
        <option value="CLOSED" ${filter === "CLOSED" ? "selected" : ""}>Closed</option>
      </select>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${allQuotes.length}</span>
      <button class="btn btn-primary" onclick="openCreateQuoteModal()">+ Create Quotation</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Quote #</th><th>Party Name</th><th>Type</th><th class="num">Total</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No quotations match this filter.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

function renderQuoteItemRows() {
  const host = document.getElementById("q-items-rows");
  if (!host) return;
  const prodOpts = (state.products || []).map((p) => `<option value="${p.id}">${esc(p.sku)} — ${esc(p.name)} (₹${p.b2c_price || p.b2b_price})</option>`).join("");
  host.innerHTML = draftQuoteItems.map((it, idx) => `
    <tr>
      <td><select onchange="updateQuoteItemRow(${idx}, 'product_id', this.value)">${prodOpts.replace(`value="${it.product_id}"`, `value="${it.product_id}" selected`)}</select></td>
      <td><input type="number" min="1" value="${Number(it.qty || 1)}" style="width:70px;" oninput="updateQuoteItemRow(${idx}, 'qty', this.value)" /></td>
      <td><input type="number" min="0" step="0.01" value="${Number(it.unit_price || 0)}" style="width:95px;" oninput="updateQuoteItemRow(${idx}, 'unit_price', this.value)" /></td>
      <td><button type="button" class="icon-action" onclick="removeQuoteItemRow(${idx})">×</button></td>
    </tr>`).join("");
}

export function addQuoteItemRow() {
  const first = (state.products || [])[0];
  if (!first) { toast("Add at least one SKU to Inventory first.", true); return; }
  draftQuoteItems.push({ product_id: first.id, qty: 1, unit_price: Number(first.b2c_price || first.b2b_price || 0) });
  renderQuoteItemRows();
}

export function updateQuoteItemRow(idx, key, val) {
  const row = draftQuoteItems[idx];
  if (!row) return;
  if (key === "product_id") {
    const p = (state.products || []).find((x) => String(x.id) === String(val));
    row.product_id = val;
    if (p) row.unit_price = Number(p.b2c_price || p.b2b_price || 0);
    renderQuoteItemRows();
  } else {
    row[key] = Number(val || 0);
  }
}

export function removeQuoteItemRow(idx) {
  if (draftQuoteItems.length <= 1) return;
  draftQuoteItems.splice(idx, 1);
  renderQuoteItemRows();
}

export function setQuoteValidityDays(days) {
  const el = document.getElementById("q-valid");
  if (!el) return;
  const dt = new Date();
  dt.setDate(dt.getDate() + Math.max(0, parseInt(days || 30, 10)));
  el.value = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function openCreateQuoteModal() {
  const first = (state.products || [])[0];
  draftQuoteItems = first ? [{ product_id: first.id, qty: 1, unit_price: Number(first.b2c_price || first.b2b_price || 0) }] : [];
  const defaultValid = addDaysToIso(`${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}-${String(new Date().getDate()).padStart(2, "0")}`, 30);
  openModal(
    "Create Quotation / Estimate",
    `<form onsubmit="submitQuote(event)">
       <div class="form-grid">
         <div class="field"><label>Party / Customer Name *</label><input id="q-cname" required /></div>
         <div class="field"><label>Company (Optional)</label><input id="q-comp" /></div>
         <div class="field"><label>Phone</label><input id="q-phone" /></div>
         <div class="field"><label>GSTIN (Optional — auto-marks B2B)</label><input id="q-gstin" /></div>
         <div class="field"><label>Validity Days</label><input id="q-valid-days" type="number" min="1" value="30" oninput="setQuoteValidityDays(this.value)" /></div>
         <div class="field"><label>Valid Until</label><input id="q-valid" type="date" value="${defaultValid}" /></div>
       </div>
       <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 6px;">
         <strong>Line Items</strong>
         <button type="button" class="btn btn-sm btn-outline" onclick="addQuoteItemRow()">+ Add Item</button>
       </div>
       <div class="table-wrap"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit Price (₹)</th><th></th></tr></thead><tbody id="q-items-rows"></tbody></table></div>
       <div class="form-grid" style="margin-top:10px;">
         <div class="field"><label>Delivery Cost (₹)</label><input id="q-deliv" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>Label Printing Cost (₹)</label><input id="q-label" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>Additional Charges (₹)</label><input id="q-extra" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>Discount (₹)</label><input id="q-disc" type="number" step="0.01" value="0" /></div>
       </div>
       <div class="field"><label>Notes</label><input id="q-notes" placeholder="Payment terms, delivery schedule, etc." /></div>
       <button class="btn btn-primary" type="submit">Create &amp; Share Quotation</button>
     </form>`
  );
  renderQuoteItemRows();
}

export async function submitQuote(e) {
  e.preventDefault();
  try {
    if (!draftQuoteItems.length) throw new Error("Add at least one SKU to Inventory before creating a quotation.");
    const gstin = document.getElementById("q-gstin").value.trim();
    const items = draftQuoteItems.map((row) => {
      const p = state.products.find((x) => String(x.id) === String(row.product_id));
      if (!p) throw new Error("Select a valid product for every row.");
      return { product_id: p.id, sku: p.sku, item_name: p.name, unit: p.unit, qty: Math.max(1, parseInt(row.qty || 1, 10)), unit_price: Number(row.unit_price || 0), gst_rate: p.gst_rate };
    });
    const res = await api("/api/quotations", {
      method: "POST",
      body: JSON.stringify({
        customer_name: document.getElementById("q-cname").value,
        customer_company: document.getElementById("q-comp").value,
        customer_phone: document.getElementById("q-phone").value,
        customer_gstin: gstin,
        quote_type: gstin ? "B2B" : "B2C",
        validity_days: parseInt(document.getElementById("q-valid-days")?.value || 30, 10),
        valid_until: document.getElementById("q-valid").value,
        delivery_cost: parseFloat(document.getElementById("q-deliv").value || 0),
        label_printing_cost: parseFloat(document.getElementById("q-label").value || 0),
        additional_charges: parseFloat(document.getElementById("q-extra")?.value || 0),
        discount_amount: parseFloat(document.getElementById("q-disc")?.value || 0),
        notes: document.getElementById("q-notes").value,
        items,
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

export async function updateQuoteStatus(qid, status) {
  try {
    await api(`/api/quotations/${qid}/status`, { method: "POST", body: JSON.stringify({ status }) });
    toast(`Quotation marked ${status}`);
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
