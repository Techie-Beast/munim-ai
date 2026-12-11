/* Phase 3A Sales Suite: Payment In (FIFO multi-invoice settlement), Sales Return, Credit Note, Delivery Challan, and Proforma Invoice */
import { api, closeModal, copyLink, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, resetDraftObject, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate } from "../print.js";

const VOUCHER_CFG = {
  SALES_RETURN: {
    title: "Sales Returns",
    singular: "Sales Return",
    endpoint: "/api/sales-returns",
    supportsLink: true,
    supportsConvert: false,
    supportsValidity: false,
    supportsRefund: true,
    emptyHint: "Record physical goods returned by customers to restore stock and adjust sales/GST.",
  },
  CREDIT_NOTE: {
    title: "Credit Notes",
    singular: "Credit Note",
    endpoint: "/api/credit-notes",
    supportsLink: true,
    supportsConvert: false,
    supportsValidity: false,
    supportsRefund: true,
    emptyHint: "Issue financial credit notes against invoices or standalone.",
  },
  DELIVERY_CHALLAN: {
    title: "Delivery Challans",
    singular: "Delivery Challan",
    endpoint: "/api/delivery-challans",
    supportsLink: false,
    supportsConvert: true,
    supportsValidity: false,
    supportsRefund: false,
    emptyHint: "Create non-financial dispatch challans and convert them to Sales Invoices later.",
  },
  PROFORMA: {
    title: "Proforma Invoices",
    singular: "Proforma Invoice",
    endpoint: "/api/proforma-invoices",
    supportsLink: false,
    supportsConvert: true,
    supportsValidity: true,
    supportsRefund: false,
    emptyHint: "Send non-accounting Proforma Invoices with validity dates and convert when confirmed.",
  },
};

/* ---------------- PAYMENT IN (MULTI-BILL FIFO SETTLEMENT) ---------------- */
export const payInDraft = { customer_id: "", customer_name: "", customer_phone: "", payment_date: "", amount_received: 0, discount_amount: 0, payment_mode: "Cash", reference_no: "", notes: "", rows: [] };

export function renderPaymentsIn() {
  const list = state.paymentsIn || [];
  const q = (state.payInSearch || "").trim().toLowerCase();
  const piPeriod = state.payInPeriod || "ALL";
  const filtered = list.filter((p) =>
    dateMatchesPeriod(p.payment_date, piPeriod) &&
    (!q || [p.payment_number, p.customer_name, p.payment_mode, p.reference_no].join(" ").toLowerCase().includes(q))
  );
  const totalAmt = list.reduce((s, p) => s + Number(p.amount_received || 0), 0);
  const canEdit = hasPerm("sales");

  const rows = filtered.map((p) => {
    const invTags = (p.allocations || []).map((a) => `${a.bill_number}`).join(", ") || "On account";
    return `<tr class="invoice-row-clickable" onclick="openPaymentInDetailModal(${p.id})">
      <td>${esc(formatBillDate(p.payment_date))}</td>
      <td><strong>${esc(p.payment_number)}</strong></td>
      <td><strong>${esc(p.customer_name)}</strong></td>
      <td><small class="muted">${esc(invTags)}</small></td>
      <td>${esc(p.payment_mode || "Cash")}${p.discount_amount > 0 ? `<br><small class="muted">Disc: ${fmtINR(p.discount_amount)}</small>` : ""}</td>
      <td class="num"><strong>${fmtINR(p.amount_received)}</strong></td>
      <td onclick="event.stopPropagation()">${canEdit ? `<button class="btn btn-sm btn-outline" style="color:#dc2626;" onclick="deletePaymentIn(${p.id})">Delete</button>` : ""}</td>
    </tr>`;
  }).join("");

  return `
    <div class="topbar">
      <h2>Payment In (${list.length} Receipts)</h2>
      <div class="invoice-top-actions">
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
      <div class="kpi-card"><div class="label">Total Receipts</div><div class="value">${list.length}</div></div>
      <div class="kpi-card"><div class="label">Total Amount Received</div><div class="value">${fmtINR(totalAmt)}</div></div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search receipt #, party, mode..." value="${esc(state.payInSearch)}" oninput="state.payInSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(piPeriod, "state.payInPeriod=this.value;renderApp()", "Payment In date range")}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${list.length}</span>
      ${canEdit ? `<button class="btn btn-primary" onclick="openCreatePaymentInModal()">+ Create Payment In</button>` : ""}
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Payment Number</th><th>Party Name</th><th>Settled Invoices</th><th>Payment Mode</th><th class="num">Amount Received</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="invoice-empty">No Payment In receipts recorded yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openPaymentInDetailModal(id) {
  const p = (state.paymentsIn || []).find((x) => Number(x.id) === Number(id));
  if (!p) return;
  const allocRows = (p.allocations || []).map((a) => `
    <tr>
      <td><strong>${esc(a.bill_number)}</strong></td>
      <td class="num">${fmtINR(a.discount_applied || 0)}</td>
      <td class="num"><strong>${fmtINR(a.amount_applied)}</strong></td>
    </tr>`).join("");
  openModal(`Payment Receipt — ${p.payment_number}`, `
    <div class="party-profile-grid" style="margin-bottom:14px;">
      <div><small>PARTY</small><strong>${esc(p.customer_name)}</strong></div>
      <div><small>DATE</small><strong>${esc(formatBillDate(p.payment_date))}</strong></div>
      <div><small>PAYMENT MODE</small><strong>${esc(p.payment_mode || "Cash")}</strong></div>
      <div><small>AMOUNT RECEIVED</small><strong>${fmtINR(p.amount_received)}</strong></div>
      <div><small>DISCOUNT ALLOWED</small><strong>${fmtINR(p.discount_amount || 0)}</strong></div>
      <div><small>TOTAL SETTLED</small><strong>${fmtINR(p.total_settled)}</strong></div>
    </div>
    <h4 style="margin:8px 0;">Invoices Settled With This Payment</h4>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Invoice Number</th><th class="num">Discount</th><th class="num">Amount Applied</th></tr></thead>
        <tbody>${allocRows || `<tr><td colspan="3" class="muted">Recorded on account (no linked invoices).</td></tr>`}</tbody>
      </table>
    </div>`);
}

function loadPartyUnpaidRows(partyName) {
  const target = String(partyName || "").trim().toLowerCase();
  return (state.bills || [])
    .filter((b) => (b.status || "ACTIVE") !== "CANCELLED" && String(b.customer_name || "").trim().toLowerCase() === target && billOutstandingAmount(b) > 0.01)
    .sort((a, b) => String(a.bill_date).localeCompare(String(b.bill_date)) || Number(a.id) - Number(b.id))
    .map((b) => ({
      bill_id: b.id,
      bill_number: b.bill_number,
      bill_date: b.bill_date,
      grand_total: Number(b.grand_total || 0),
      pending: billOutstandingAmount(b),
      selected: false,
      amount_applied: 0,
      discount_applied: 0,
    }));
}

export function openCreatePaymentInModal(preselectedName = "") {
  const today = new Date().toISOString().slice(0, 10);
  const cust = preselectedName ? state.customers.find((c) => (c.company_name || c.name).toLowerCase() === preselectedName.toLowerCase()) : null;
  resetDraftObject(payInDraft, {
    customer_id: cust ? String(cust.id) : "",
    customer_name: cust ? (cust.company_name || cust.name) : preselectedName,
    customer_phone: cust?.phone || "",
    payment_date: today,
    amount_received: 0,
    discount_amount: 0,
    payment_mode: "Cash",
    reference_no: "",
    notes: "",
    rows: preselectedName ? loadPartyUnpaidRows(cust ? (cust.company_name || cust.name) : preselectedName) : [],
  });
  renderPaymentInModal();
}

export function selectPayInParty(val) {
  const cust = state.customers.find((c) => String(c.id) === String(val));
  const partyName = cust ? (cust.company_name || cust.name) : val;
  payInDraft.customer_id = cust ? String(cust.id) : "";
  payInDraft.customer_name = partyName;
  payInDraft.customer_phone = cust?.phone || "";
  payInDraft.amount_received = 0;
  payInDraft.discount_amount = 0;
  payInDraft.rows = partyName ? loadPartyUnpaidRows(partyName) : [];
  renderPaymentInModal();
}

export function applyPayInFifo(lumpSum) {
  const target = Math.max(0, Number(lumpSum || 0));
  payInDraft.amount_received = target;
  let rem = target;
  payInDraft.rows.forEach((r) => {
    if (rem > 0) {
      const applyAmt = Math.min(Math.max(0, r.pending - Number(r.discount_applied || 0)), rem);
      r.amount_applied = Number(applyAmt.toFixed(2));
      r.selected = r.amount_applied > 0 || r.discount_applied > 0;
      rem = Number((rem - r.amount_applied).toFixed(2));
    } else {
      r.amount_applied = 0;
      r.selected = r.discount_applied > 0;
    }
  });
  renderPaymentInModal();
}

export function togglePayInRow(idx, checked) {
  const r = payInDraft.rows[idx];
  if (!r) return;
  r.selected = Boolean(checked);
  r.amount_applied = checked ? Math.max(0, Number((r.pending - Number(r.discount_applied || 0)).toFixed(2))) : 0;
  if (!checked) r.discount_applied = 0;
  payInDraft.amount_received = Number(payInDraft.rows.reduce((s, x) => s + Number(x.amount_applied || 0), 0).toFixed(2));
  renderPaymentInModal();
}

export function updatePayInRowField(idx, field, val) {
  const r = payInDraft.rows[idx];
  if (!r) return;
  r[field] = Math.max(0, Number(val || 0));
  r.selected = r.amount_applied > 0 || r.discount_applied > 0;
  payInDraft.amount_received = Number(payInDraft.rows.reduce((s, x) => s + Number(x.amount_applied || 0), 0).toFixed(2));
  payInDraft.discount_amount = Number(payInDraft.rows.reduce((s, x) => s + Number(x.discount_applied || 0), 0).toFixed(2));
  renderPaymentInModal();
}

export function renderPaymentInModal() {
  const partyNames = new Map();
  state.customers.forEach((c) => partyNames.set(String(c.id), c.company_name || c.name));
  const partyOptions = state.customers.slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name))
    .map((c) => `<option value="${c.id}" ${String(payInDraft.customer_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`).join("");
  const hasParty = Boolean((payInDraft.customer_name || "").trim());
  const hasOverAlloc = payInDraft.rows.some((r) => Number(r.amount_applied || 0) + Number(r.discount_applied || 0) > r.pending + 0.05);
  const sumApplied = payInDraft.rows.reduce((s, r) => s + Number(r.amount_applied || 0), 0);
  const sumDisc = payInDraft.rows.reduce((s, r) => s + Number(r.discount_applied || 0), 0);
  const sumPending = payInDraft.rows.reduce((s, r) => s + Number(r.pending || 0), 0);

  const settleRows = payInDraft.rows.map((r, i) => {
    const over = Number(r.amount_applied || 0) + Number(r.discount_applied || 0) > r.pending + 0.05;
    return `<tr>
      <td><input type="checkbox" ${r.selected ? "checked" : ""} onchange="togglePayInRow(${i}, this.checked)" /></td>
      <td>${esc(formatBillDate(r.bill_date))}</td>
      <td><strong>${esc(r.bill_number)}</strong></td>
      <td class="num" style="color:#dc2626;font-weight:600;">${fmtINR(r.pending)}</td>
      <td class="num"><input type="number" step="0.01" min="0" style="width:90px;" class="${over ? "settle-over" : ""}" value="${r.discount_applied || ""}" placeholder="0" onchange="updatePayInRowField(${i}, 'discount_applied', this.value)" /></td>
      <td class="num"><input type="number" step="0.01" min="0" style="width:110px;" class="${over ? "settle-over" : ""}" value="${r.amount_applied || ""}" placeholder="0" onchange="updatePayInRowField(${i}, 'amount_applied', this.value)" /></td>
    </tr>`;
  }).join("");

  openModal("Record Payment In", `
    <form onsubmit="submitPaymentIn(event)">
      <div class="form-grid">
        <div class="field"><label>Select Party *</label>
          <select onchange="selectPayInParty(this.value)">
            <option value="">-- Choose Party --</option>
            ${partyOptions}
          </select>
        </div>
        <div class="field"><label>Or Type Party Name</label>
          <input value="${esc(payInDraft.customer_name)}" placeholder="Walk-in / exact party name" onchange="selectPayInParty(this.value)" />
        </div>
        <div class="field"><label>Amount Received (FIFO Auto-Settle) ₹</label>
          <input type="number" step="0.01" min="0" ${!hasParty ? "disabled" : ""} value="${payInDraft.amount_received || ""}" onchange="applyPayInFifo(this.value)" placeholder="0.00" />
        </div>
        <div class="field"><label>Payment Date</label>
          <input type="date" ${!hasParty ? "disabled" : ""} value="${esc(payInDraft.payment_date)}" onchange="payInDraft.payment_date=this.value" />
        </div>
        <div class="field"><label>Payment Mode</label>
          <select ${!hasParty ? "disabled" : ""} onchange="payInDraft.payment_mode=this.value">
            ${["Cash", "UPI", "Card", "Netbanking", "Bank Transfer", "Cheque"].map((m) => `<option ${payInDraft.payment_mode === m ? "selected" : ""}>${m}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Reference # / Notes</label>
          <input ${!hasParty ? "disabled" : ""} value="${esc(payInDraft.notes)}" oninput="payInDraft.notes=this.value" placeholder="UTR / receipt note" />
        </div>
      </div>
      <div class="card" style="padding:10px;margin-top:8px;">
        <div class="card-header" style="margin-bottom:6px;">
          <h3 style="font-size:13px;">Settle Unpaid Invoices (${payInDraft.rows.filter((x) => x.selected).length} Selected)</h3>
          <span style="font-size:12px;color:#64748b;">Pending Total: <strong>${fmtINR(sumPending)}</strong></span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th></th><th>Date</th><th>Invoice #</th><th class="num">Pending</th><th class="num">Discount ₹</th><th class="num">Amount Settled ₹</th></tr></thead>
            <tbody>${settleRows || `<tr><td colspan="6" class="invoice-empty">${hasParty ? "No unpaid invoices for this party — will save on account." : "Select a party above to load unpaid invoices."}</td></tr>`}</tbody>
            ${payInDraft.rows.length ? `<tfoot><tr><th colspan="3">Totals</th><th class="num">${fmtINR(sumPending)}</th><th class="num">${fmtINR(sumDisc)}</th><th class="num">${fmtINR(sumApplied)}</th></tr></tfoot>` : ""}
          </table>
        </div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary" ${!hasParty || hasOverAlloc || Number(payInDraft.amount_received || 0) <= 0 ? "disabled" : ""}>Save Payment In</button>
      </div>
    </form>`);
}

export async function submitPaymentIn(e) {
  e.preventDefault();
  try {
    const allocations = payInDraft.rows.filter((r) => r.amount_applied > 0 || r.discount_applied > 0)
      .map((r) => ({ bill_id: r.bill_id, amount_applied: r.amount_applied, discount_applied: r.discount_applied }));
    const res = await api("/api/payments-in", {
      method: "POST",
      body: JSON.stringify({
        customer_id: payInDraft.customer_id || null,
        customer_name: payInDraft.customer_name,
        customer_phone: payInDraft.customer_phone,
        payment_date: payInDraft.payment_date,
        amount_received: payInDraft.amount_received,
        discount_amount: payInDraft.discount_amount || allocations.reduce((s, a) => s + a.discount_applied, 0),
        payment_mode: payInDraft.payment_mode,
        notes: payInDraft.notes,
        allocations,
      }),
    });
    closeModal();
    toast(`Payment In ${res.payment_number} recorded!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deletePaymentIn(id) {
  if (!window.confirm("Delete this Payment In receipt and restore invoice pending balances?")) return;
  try {
    await api(`/api/payments-in/${id}`, { method: "DELETE" });
    toast("Payment In deleted and invoice balances restored.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- SALES RETURN, CREDIT NOTE, DELIVERY CHALLAN & PROFORMA ---------------- */
export const vDraft = {};
let vItems = [];

export function renderVoucherRegister(vtype) {
  const cfg = VOUCHER_CFG[vtype];
  const all = (state.salesVouchers || []).filter((v) => v.voucher_type === vtype);
  const q = (state.voucherSearch || "").trim().toLowerCase();
  const vPeriod = state.voucherPeriod || "ALL";
  const filtered = all.filter((v) => {
    const dtOk = dateMatchesPeriod(v.voucher_date, vPeriod);
    const statOk = state.voucherFilter === "ALL" || v.status === state.voucherFilter;
    const txt = [v.voucher_number, v.customer_name, v.linked_bill_number, v.status].join(" ").toLowerCase();
    return dtOk && statOk && (!q || txt.includes(q));
  });
  const canEdit = hasPerm("sales");

  const rows = filtered.map((v) => `
    <tr>
      <td>${esc(formatBillDate(v.voucher_date))}</td>
      <td><strong>${esc(v.voucher_number)}</strong></td>
      <td><strong>${esc(v.customer_name)}</strong>${v.customer_gstin ? `<br><small class="muted">${esc(v.customer_gstin)}</small>` : ""}</td>
      ${cfg.supportsLink ? `<td>${esc(v.linked_bill_number || "Standalone")}</td>` : ""}
      ${cfg.supportsValidity ? `<td>${esc(v.due_date ? formatBillDate(v.due_date) : "—")}</td>` : ""}
      <td class="num"><strong>${fmtINR(v.grand_total)}</strong></td>
      <td><span class="badge ${v.status === "CONVERTED" ? "badge-paid" : v.status === "CLOSED" ? "badge-pending" : "badge-b2b"}">${esc(v.status)}</span></td>
      <td>
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/voucher/${esc(v.public_token)}'">View/Print</button>
          <button class="btn btn-sm btn-outline" onclick="copyLink('voucher','${esc(v.public_token)}')">Copy Link</button>
          ${canEdit && cfg.supportsConvert && v.status === "OPEN" ? `<button class="btn btn-sm btn-primary" onclick="convertVoucherToBill('${vtype}', ${v.id})">Convert to Invoice</button>` : ""}
          ${canEdit && v.status === "OPEN" ? `<button class="btn btn-sm btn-outline" onclick="openEditVoucherModal('${vtype}', ${v.id})">Edit</button>` : ""}
          ${canEdit ? `<button class="btn btn-sm btn-outline" style="color:#dc2626;" onclick="deleteVoucher('${vtype}', ${v.id})">Delete</button>` : ""}
        </div>
      </td>
    </tr>`).join("");

  return `
    <div class="topbar">
      <h2>${esc(cfg.title)} (${all.length})</h2>
      <div class="invoice-top-actions">
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search ${esc(cfg.singular)} #, party..." value="${esc(state.voucherSearch)}" oninput="state.voucherSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(vPeriod, "state.voucherPeriod=this.value;renderApp()", `${cfg.singular} date range`)}
      <select class="invoice-filter" onchange="state.voucherFilter=this.value;renderApp()">
        <option value="OPEN" ${state.voucherFilter === "OPEN" ? "selected" : ""}>Show Open</option>
        <option value="CONVERTED" ${state.voucherFilter === "CONVERTED" ? "selected" : ""}>Converted</option>
        <option value="CLOSED" ${state.voucherFilter === "CLOSED" ? "selected" : ""}>Closed</option>
        <option value="ALL" ${state.voucherFilter === "ALL" ? "selected" : ""}>Show All</option>
      </select>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${all.length}</span>
      ${canEdit ? `<button class="btn btn-primary" onclick="openCreateVoucherModal('${vtype}')">+ Create ${esc(cfg.singular)}</button>` : ""}
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>${esc(cfg.singular)} #</th><th>Party Name</th>${cfg.supportsLink ? "<th>Linked Invoice</th>" : ""}${cfg.supportsValidity ? "<th>Expiry Date</th>" : ""}<th class="num">Amount</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="invoice-empty">${esc(cfg.emptyHint)}</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openCreditNoteForBill(billId) {
  const bill = state.bills.find((b) => Number(b.id) === Number(billId));
  if (!bill) return;
  openCreateVoucherModal("CREDIT_NOTE", { linkedBill: bill });
}

export function openCreateVoucherModal(vtype, opts = {}) {
  const cfg = VOUCHER_CFG[vtype];
  const today = new Date().toISOString().slice(0, 10);
  const lb = opts.linkedBill || null;
  resetDraftObject(vDraft, {
    id: null,
    voucher_type: vtype,
    voucher_date: today,
    validity_days: cfg.supportsValidity ? 30 : 0,
    due_date: "",
    customer_id: lb?.customer_id ? String(lb.customer_id) : "",
    customer_name: lb?.customer_name || "",
    customer_phone: lb?.customer_phone || "",
    customer_gstin: lb?.customer_gstin || "",
    customer_state: lb?.customer_state || state.settings.business_state || "Haryana",
    customer_address: lb?.customer_address || "",
    linked_bill_id: lb ? String(lb.id) : "",
    linked_bill_number: lb?.bill_number || "",
    discount_mode: "AFTER_TAX",
    discount_amount: 0,
    additional_charges: 0,
    additional_charge_label: "Extra Charge",
    additional_charge_gst_rate: 0,
    auto_round_off: false,
    round_off: 0,
    notes: lb ? `Against Invoice ${lb.bill_number}` : "",
  });
  vItems = lb
    ? (lb.items || []).map((it) => ({
        product_id: it.product_id || null,
        sku: it.sku || "",
        item_name: it.item_name || it.name || "Item",
        hsn_code: it.hsn_code || "",
        unit: it.unit || "Unit",
        qty: Number(it.qty || 1),
        unit_price: Number(it.unit_price || 0),
        discount_pct: Number(it.discount_pct || 0),
        gst_rate: Number(it.gst_rate || 0),
      }))
    : [];
  renderVoucherComposerModal();
}

export function openEditVoucherModal(vtype, vid) {
  const v = (state.salesVouchers || []).find((x) => Number(x.id) === Number(vid));
  if (!v) return;
  resetDraftObject(vDraft, {
    id: v.id,
    voucher_type: vtype,
    voucher_date: v.voucher_date,
    validity_days: Number(v.validity_days || 30),
    due_date: v.due_date || "",
    customer_id: v.customer_id ? String(v.customer_id) : "",
    customer_name: v.customer_name || "",
    customer_phone: v.customer_phone || "",
    customer_gstin: v.customer_gstin || "",
    customer_state: v.customer_state || state.settings.business_state || "Haryana",
    customer_address: v.customer_address || "",
    linked_bill_id: v.linked_bill_id ? String(v.linked_bill_id) : "",
    linked_bill_number: v.linked_bill_number || "",
    discount_mode: v.discount_mode || "AFTER_TAX",
    discount_amount: Number(v.discount_amount || 0),
    additional_charges: Number(v.additional_charges || 0),
    additional_charge_label: v.additional_charge_label || "Extra Charge",
    additional_charge_gst_rate: Number(v.additional_charge_gst_rate || 0),
    auto_round_off: false,
    round_off: Number(v.round_off || 0),
    notes: v.notes || "",
  });
  vItems = (v.items || []).map((it) => ({ ...it }));
  renderVoucherComposerModal();
}

export function selectVoucherCustomer(custId) {
  const cust = state.customers.find((c) => String(c.id) === String(custId));
  if (!cust) return;
  Object.assign(vDraft, {
    customer_id: String(cust.id),
    customer_name: cust.company_name || cust.name,
    customer_phone: cust.phone || "",
    customer_gstin: cust.gstin || "",
    customer_state: cust.state || state.settings.business_state || "Haryana",
    customer_address: cust.address || "",
  });
  renderVoucherComposerModal();
}

export function linkVoucherToBill(billId) {
  const b = state.bills.find((x) => String(x.id) === String(billId));
  if (!b) return;
  vDraft.linked_bill_id = String(b.id);
  vDraft.linked_bill_number = b.bill_number;
  vDraft.customer_state = b.customer_state || vDraft.customer_state;
  vItems = (b.items || []).map((it) => ({
    product_id: it.product_id || null,
    sku: it.sku || "",
    item_name: it.item_name || it.name || "Item",
    hsn_code: it.hsn_code || "",
    unit: it.unit || "Unit",
    qty: Number(it.qty || 1),
    unit_price: Number(it.unit_price || 0),
    discount_pct: Number(it.discount_pct || 0),
    gst_rate: Number(it.gst_rate || 0),
  }));
  renderVoucherComposerModal();
}

export function unlinkVoucherBill() {
  if (!window.confirm("Are you sure to unlink invoice? Unlinking will remove all items and invoice details linked to this invoice.")) return;
  vDraft.linked_bill_id = "";
  vDraft.linked_bill_number = "";
  vItems = [];
  renderVoucherComposerModal();
}

export function addVoucherCatalogItem(prodId) {
  const p = state.products.find((x) => String(x.id) === String(prodId));
  if (!p) return;
  const price = vDraft.customer_gstin && Number(p.b2b_price || 0) > 0 ? Number(p.b2b_price) : Number(p.b2c_price || p.b2b_price || 0);
  vItems.push({ product_id: p.id, sku: p.sku, item_name: p.name, hsn_code: p.hsn_code || "", unit: p.unit || "Unit", qty: 1, unit_price: price, discount_pct: 0, gst_rate: Number(p.gst_rate || 0) });
  renderVoucherComposerModal();
}

function calcVoucherPreviewTotals() {
  const isBefore = vDraft.discount_mode === "BEFORE_TAX";
  const invDisc = Math.max(0, Number(vDraft.discount_amount || 0));
  const rawSubs = vItems.map((it) => Number(it.qty || 0) * Number(it.unit_price || 0));
  const totalRaw = rawSubs.reduce((a, b) => a + b, 0);
  let subtotal = 0;
  let itemGst = 0;
  vItems.forEach((it, idx) => {
    const raw = rawSubs[idx];
    const disc = isBefore && totalRaw > 0 ? (invDisc * (raw / totalRaw)) : (raw * Number(it.discount_pct || 0) / 100);
    const taxable = Math.max(0, raw - disc);
    subtotal += taxable;
    itemGst += taxable * (Number(it.gst_rate || 0) / 100);
  });
  const addl = Math.max(0, Number(vDraft.additional_charges || 0));
  const addlGstRate = Math.max(0, Number(vDraft.additional_charge_gst_rate || 0));
  const addlGst = addl * (addlGstRate / 100);
  if (addlGstRate > 0) subtotal += addl;
  const gstTotal = itemGst + addlGst;
  const rawGrand = subtotal + gstTotal + (addlGstRate > 0 ? 0 : addl) - (isBefore ? 0 : invDisc);
  const roundOff = vDraft.auto_round_off ? Number((Math.round(rawGrand) - rawGrand).toFixed(2)) : Number(vDraft.round_off || 0);
  return { subtotal, gstTotal, roundOff, total: Math.max(0, Number((rawGrand + roundOff).toFixed(2))) };
}

export function renderVoucherComposerModal() {
  const cfg = VOUCHER_CFG[vDraft.voucher_type];
  const isLocked = Boolean(vDraft.linked_bill_id);
  const partyOpts = state.customers.slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name))
    .map((c) => `<option value="${c.id}" ${String(vDraft.customer_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`).join("");
  const partyBills = (vDraft.customer_name || "").trim()
    ? state.bills.filter((b) => (b.status || "ACTIVE") !== "CANCELLED" && String(b.customer_name || "").toLowerCase() === vDraft.customer_name.trim().toLowerCase())
    : [];
  const prodOpts = state.products.map((p) => `<option value="${p.id}">${esc(p.sku)} — ${esc(p.name)} (${fmtINR(p.b2c_price || p.b2b_price)})</option>`).join("");
  const totals = calcVoucherPreviewTotals();
  const hasParty = Boolean((vDraft.customer_name || "").trim());

  const itemRows = vItems.map((it, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><strong>${esc(it.item_name)}</strong><br><small class="muted">${esc(it.sku || it.hsn_code || "")}</small></td>
      <td><input type="number" min="1" style="width:70px;" value="${it.qty}" onchange="updateVoucherItem(${idx},'qty',this.value)" /></td>
      <td><input type="number" step="0.01" min="0" style="width:92px;" ${isLocked ? "disabled" : ""} value="${it.unit_price}" onchange="updateVoucherItem(${idx},'unit_price',this.value)" /></td>
      <td><input type="number" step="0.01" min="0" max="100" style="width:68px;" ${isLocked || vDraft.discount_mode === "BEFORE_TAX" ? "disabled" : ""} value="${it.discount_pct || 0}" onchange="updateVoucherItem(${idx},'discount_pct',this.value)" /></td>
      <td>${Number(it.gst_rate || 0)}%</td>
      <td class="num"><strong>${fmtINR(Number(it.qty) * Number(it.unit_price) * (1 - Number(it.discount_pct || 0) / 100) * (1 + Number(it.gst_rate || 0) / 100))}</strong></td>
      <td><button type="button" class="icon-action" onclick="vItems.splice(${idx},1);renderVoucherComposerModal()">×</button></td>
    </tr>`).join("");

  openModal(`${vDraft.id ? "Edit" : "Create"} ${cfg.singular}`, `
    <form onsubmit="submitVoucher(event)">
      <div class="form-grid">
        <div class="field"><label>Saved Party</label><select onchange="selectVoucherCustomer(this.value)"><option value="">-- Choose Party --</option>${partyOpts}</select></div>
        <div class="field"><label>Party Name *</label><input required value="${esc(vDraft.customer_name)}" onchange="vDraft.customer_name=this.value;renderVoucherComposerModal()" /></div>
        <div class="field"><label>Date</label><input type="date" value="${esc(vDraft.voucher_date)}" onchange="vDraft.voucher_date=this.value" /></div>
        ${cfg.supportsValidity ? `<div class="field"><label>Valid For (Days)</label><input type="number" min="1" value="${vDraft.validity_days}" onchange="vDraft.validity_days=Number(this.value||30)" /></div>` : ""}
      </div>
      ${cfg.supportsLink ? `
        <div class="link-inv-box">
          <div style="flex:1;min-width:220px;">
            <label style="font-size:11.5px;font-weight:700;display:block;margin-bottom:4px;">Link to Sales Invoice ${isLocked ? "(Locked to invoice pricing)" : "(Optional)"}</label>
            <select ${!hasParty || isLocked ? "disabled" : ""} onchange="linkVoucherToBill(this.value)" style="width:100%;">
              <option value="">${hasParty ? (partyBills.length ? "-- Select invoice to link --" : "No invoices for this party") : "Select a party first to link invoice"}</option>
              ${partyBills.map((b) => `<option value="${b.id}" ${String(vDraft.linked_bill_id) === String(b.id) ? "selected" : ""}>${esc(b.bill_number)} · ${esc(b.bill_date)} · ${fmtINR(b.grand_total)}</option>`).join("")}
            </select>
          </div>
          ${isLocked ? `<button type="button" class="btn btn-sm btn-outline" style="color:#dc2626;" onclick="unlinkVoucherBill()">Unlink (${esc(vDraft.linked_bill_number)})</button>` : ""}
        </div>` : ""}
      ${!isLocked ? `
        <div style="display:flex;gap:8px;align-items:flex-end;margin-bottom:10px;flex-wrap:wrap;">
          <div class="field" style="flex:1;min-width:200px;margin:0;"><label>Add Catalog Item</label><select id="v-prod-pick">${prodOpts}</select></div>
          <button type="button" class="btn btn-outline" onclick="addVoucherCatalogItem(document.getElementById('v-prod-pick').value)">+ Add Item</button>
        </div>` : `<p style="font-size:12px;color:#64748b;margin:4px 0 8px;">Linked invoice items: adjust return Qty or remove untouched items.</p>`}
      <div class="table-wrap">
        <table>
          <thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Rate ₹</th><th>Disc %</th><th>GST</th><th class="num">Total</th><th></th></tr></thead>
          <tbody>${itemRows || `<tr><td colspan="8" class="invoice-empty">Add at least one item.</td></tr>`}</tbody>
        </table>
      </div>
      <div class="form-grid" style="margin-top:12px;align-items:end;">
        <div class="field"><label>Discount (${vDraft.discount_mode === "BEFORE_TAX" ? "Before Tax" : "After Tax"}) ₹</label>
          <div style="display:flex;gap:6px;align-items:center;">
            <input type="number" step="0.01" min="0" ${isLocked ? "disabled" : ""} value="${vDraft.discount_amount || 0}" onchange="vDraft.discount_amount=Number(this.value||0);renderVoucherComposerModal()" style="flex:1;" />
            <div class="tax-mode-pill">
              <button type="button" class="${vDraft.discount_mode === "BEFORE_TAX" ? "active" : ""}" ${isLocked ? "disabled" : ""} onclick="vDraft.discount_mode='BEFORE_TAX';renderVoucherComposerModal()">Before Tax</button>
              <button type="button" class="${vDraft.discount_mode !== "BEFORE_TAX" ? "active" : ""}" ${isLocked ? "disabled" : ""} onclick="vDraft.discount_mode='AFTER_TAX';renderVoucherComposerModal()">After Tax</button>
            </div>
          </div>
        </div>
        <div class="field"><label>Additional Charges ₹</label>
          <div style="display:flex;gap:6px;">
            <input type="number" step="0.01" min="0" ${isLocked ? "disabled" : ""} value="${vDraft.additional_charges || 0}" onchange="vDraft.additional_charges=Number(this.value||0);renderVoucherComposerModal()" />
            <select ${isLocked ? "disabled" : ""} onchange="vDraft.additional_charge_gst_rate=Number(this.value||0);renderVoucherComposerModal()">
              <option value="0" ${Number(vDraft.additional_charge_gst_rate) === 0 ? "selected" : ""}>No Tax</option>
              <option value="5" ${Number(vDraft.additional_charge_gst_rate) === 5 ? "selected" : ""}>GST 5%</option>
              <option value="12" ${Number(vDraft.additional_charge_gst_rate) === 12 ? "selected" : ""}>GST 12%</option>
              <option value="18" ${Number(vDraft.additional_charge_gst_rate) === 18 ? "selected" : ""}>GST 18%</option>
            </select>
          </div>
        </div>
        <div class="field"><label>Notes</label><input value="${esc(vDraft.notes)}" oninput="vDraft.notes=this.value" /></div>
      </div>
      <div class="bill-payment-preview">
        <span>Subtotal <strong>${fmtINR(totals.subtotal)}</strong></span>
        <span>GST <strong>${fmtINR(totals.gstTotal)}</strong></span>
        <span><label style="cursor:pointer;"><input type="checkbox" ${isLocked ? "disabled" : ""} ${vDraft.auto_round_off ? "checked" : ""} onchange="vDraft.auto_round_off=this.checked;renderVoucherComposerModal()" /> Auto Round Off</label> <strong>${fmtINR(totals.roundOff)}</strong></span>
        <span>Total Amount <strong>${fmtINR(totals.total)}</strong></span>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary" ${!hasParty ? "disabled" : ""}>Save ${esc(cfg.singular)}</button>
      </div>
    </form>`);
}

export function updateVoucherItem(idx, key, val) {
  if (!vItems[idx]) return;
  vItems[idx][key] = key === "qty" ? Math.max(1, parseInt(val || 1, 10)) : Number(val || 0);
  if (key === "discount_pct" && Number(val || 0) > 0 && vDraft.discount_mode === "BEFORE_TAX") {
    vDraft.discount_mode = "AFTER_TAX";
    toast("Discount mode switched to After Tax as items have discounts applied.");
  }
  renderVoucherComposerModal();
}

export async function submitVoucher(e) {
  e.preventDefault();
  if (!vItems.length) { toast("Please add at least one item", true); return; }
  const cfg = VOUCHER_CFG[vDraft.voucher_type];
  const isEdit = Boolean(vDraft.id);
  try {
    const res = await api(isEdit ? `${cfg.endpoint}/${vDraft.id}` : cfg.endpoint, {
      method: isEdit ? "PUT" : "POST",
      body: JSON.stringify({ ...vDraft, items: vItems }),
    });
    closeModal();
    toast(`${cfg.singular} ${res.voucher_number} ${isEdit ? "updated" : "created"}!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function convertVoucherToBill(vtype, vid) {
  const cfg = VOUCHER_CFG[vtype];
  try {
    const res = await api(`${cfg.endpoint}/${vid}/convert`, { method: "POST", body: JSON.stringify({}) });
    toast(`Converted to Sales Invoice ${res.bill_number}!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deleteVoucher(vtype, vid) {
  const cfg = VOUCHER_CFG[vtype];
  if (!window.confirm(`Delete this ${cfg.singular}?`)) return;
  try {
    await api(`${cfg.endpoint}/${vid}`, { method: "DELETE" });
    toast(`${cfg.singular} deleted.`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

Object.assign(window, { vItems, vDraft });
