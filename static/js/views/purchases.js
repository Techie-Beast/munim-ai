/* Purchase invoices (stock-in + input GST) and Payment Out register */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, isAiScanEnabled, openModal, renderPeriodSelectHTML, resetDraftObject, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";
import { matchCatalogProduct, matchPartyByNameOrGstin, runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

export const draftPurchaseItems = [];
export const draftPurchaseForm = {};
let editingPurchaseId = null;
let pendingPurchaseFile = null;

export function purchaseOutstanding(p) {
  return Math.max(0, Number(p.grand_total || 0) - Number(p.amount_paid || 0) - Number(p.settlement_discount || 0));
}

function addDaysIso(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return "";
  dt.setDate(dt.getDate() + Number(days || 0));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function renderPurchases() {
  const query = (state.purchaseSearch || "").trim().toLowerCase();
  const pPeriod = state.purchasePeriod || "ALL";
  const base = state.purchases || [];
  const filtered = base.filter((p) => {
    const dtOk = dateMatchesPeriod(p.purchase_date, pPeriod);
    const statusOk = state.purchaseFilter === "ALL" ||
      (state.purchaseFilter === "UNPAID" ? p.payment_status !== "PAID" : p.payment_status === state.purchaseFilter);
    const txt = [p.purchase_number, p.supplier_invoice_no, p.supplier_name, p.supplier_gstin].join(" ").toLowerCase();
    return dtOk && statusOk && (!query || txt.includes(query));
  });

  const totalAmt = base.reduce((s, p) => s + Number(p.grand_total || 0), 0);
  const paidAmt = base.reduce((s, p) => s + Number(p.amount_paid || 0), 0);
  const unpaidAmt = base.reduce((s, p) => s + purchaseOutstanding(p), 0);

  const rows = filtered.map((p) => {
    const badge = p.payment_status === "PAID" ? "badge-paid" : p.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid";
    const statusLabel = p.payment_status === "PARTIAL" ? "Partially Paid" : p.payment_status === "PAID" ? "Paid" : "Unpaid";
    const due = purchaseOutstanding(p);
    return `<tr>
      <td>${esc(formatBillDate(p.purchase_date))}</td>
      <td><strong>${esc(p.purchase_number)}</strong>${p.supplier_invoice_no ? `<br><small class="muted">Bill # ${esc(p.supplier_invoice_no)}</small>` : ""}</td>
      <td><strong>${esc(p.supplier_name)}</strong>${p.supplier_gstin ? `<br><small class="muted">GSTIN: ${esc(p.supplier_gstin)}</small>` : ""}</td>
      <td class="num">${fmtINR(p.gst_total)}</td>
      <td class="num"><strong>${fmtINR(p.grand_total)}</strong>${due > 0 ? `<br><small class="muted">${fmtINR(due)} due</small>` : ""}</td>
      <td><span class="badge ${badge}">${statusLabel}</span></td>
      <td>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" onclick="openEditPurchaseModal(${p.id})">Edit</button>
          <button class="btn btn-sm btn-outline" onclick="openDebitNoteForPurchase(${p.id})">Debit Note</button>
          ${due > 0 ? `<button class="btn btn-sm btn-primary" onclick="openRecordPaymentOutModal(${p.id})">Pay</button>` : ""}
        </div>
      </td>
    </tr>`;
  }).join("");

  return `
    <div class="topbar">
      <h2>Purchase Invoices (${base.length})</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('payments_out')">Payment Out</button>
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid three-col">
      <button class="invoice-stat stat-total ${state.purchaseFilter === "ALL" ? "selected" : ""}" onclick="state.purchaseFilter='ALL';renderApp()"><span>Total Purchases</span><strong>${fmtINR(totalAmt)}</strong></button>
      <button class="invoice-stat stat-paid ${state.purchaseFilter === "PAID" ? "selected" : ""}" onclick="state.purchaseFilter='PAID';renderApp()"><span>Paid</span><strong>${fmtINR(paidAmt)}</strong></button>
      <button class="invoice-stat stat-unpaid ${state.purchaseFilter === "UNPAID" ? "selected" : ""}" onclick="state.purchaseFilter='UNPAID';renderApp()"><span>To Pay (Unpaid)</span><strong>${fmtINR(unpaidAmt)}</strong></button>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search purchase #, supplier, bill #" value="${esc(state.purchaseSearch)}" oninput="state.purchaseSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(pPeriod, "state.purchasePeriod=this.value;renderApp()", "Purchase date range")}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${base.length}</span>
      <button class="btn btn-primary" onclick="openCreatePurchaseModal()">+ Create Purchase Invoice</button>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Purchase #</th><th>Supplier</th><th class="num">Input GST</th><th class="num">Amount</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="invoice-empty">No purchase invoices recorded yet. Click "+ Create Purchase Invoice" or scan a supplier bill.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openCreatePurchaseModal() {
  editingPurchaseId = null;
  pendingPurchaseFile = null;
  draftPurchaseItems.length = 0;
  const today = new Date().toISOString().slice(0, 10);
  resetDraftObject(draftPurchaseForm, {
    supplier_id: "",
    supplier_name: "",
    supplier_phone: "",
    supplier_gstin: "",
    supplier_state: state.settings.business_state || "Haryana",
    supplier_address: "",
    supplier_invoice_no: "",
    purchase_date: today,
    payment_terms_days: 30,
    due_date: addDaysIso(today, 30),
    delivery_cost: 0,
    other_charges: 0,
    additional_charges: 0,
    additional_charge_gst_rate: 0,
    discount_amount: 0,
    discount_mode: "AFTER_TAX",
    auto_round_off: false,
    round_off: 0,
    round_off_dir: "ADD",
    amount_paid: 0,
    payment_mode: "Bank Transfer",
    notes: "",
    mark_fully_paid: false,
  });
  renderPurchaseEditor();
}

export function openEditPurchaseModal(id) {
  const p = (state.purchases || []).find((x) => Number(x.id) === Number(id));
  if (!p) { toast("Purchase invoice not found", true); return; }
  editingPurchaseId = Number(id);
  pendingPurchaseFile = null;
  const ro = Number(p.round_off || 0);
  resetDraftObject(draftPurchaseForm, {
    supplier_id: p.supplier_id ? String(p.supplier_id) : "",
    supplier_name: p.supplier_name || "",
    supplier_phone: p.supplier_phone || "",
    supplier_gstin: p.supplier_gstin || "",
    supplier_state: p.supplier_state || state.settings.business_state || "Haryana",
    supplier_address: p.supplier_address || "",
    supplier_invoice_no: p.supplier_invoice_no || "",
    purchase_date: p.purchase_date || "",
    payment_terms_days: Number(p.payment_terms_days ?? 30),
    due_date: p.due_date || "",
    delivery_cost: Number(p.delivery_cost || 0),
    other_charges: Number(p.other_charges || 0),
    additional_charges: Number(p.additional_charges ?? p.other_charges ?? 0),
    additional_charge_gst_rate: Number(p.additional_charge_gst_rate || 0),
    discount_amount: Number(p.discount_amount || 0),
    discount_mode: p.discount_mode || "AFTER_TAX",
    auto_round_off: false,
    round_off: Math.abs(ro),
    round_off_dir: ro < 0 ? "REDUCE" : "ADD",
    amount_paid: Number(p.amount_paid || 0),
    payment_mode: p.payment_mode || "Bank Transfer",
    notes: p.notes || "",
    mark_fully_paid: p.payment_status === "PAID",
  });
  draftPurchaseItems.length = 0;
  draftPurchaseItems.push(...(p.items || []).map((it) => ({
    product_id: it.product_id || "",
    sku: it.sku || "",
    item_name: it.item_name || "",
    hsn_code: it.hsn_code || "",
    unit: it.unit || "CASE",
    qty: Number(it.qty || 1),
    unit_price: Number(it.unit_price || 0),
    discount_pct: Number(it.discount_pct || 0),
    gst_rate: Number(it.gst_rate || 0),
    batch_no: it.batch_no || "",
    expiry_date: it.expiry_date || "",
    mfg_date: it.mfg_date || "",
  })));
  renderPurchaseEditor();
}

export function selectPurchaseSupplier(supplierId) {
  const s = state.customers.find((c) => String(c.id) === String(supplierId));
  if (!s) {
    draftPurchaseForm.supplier_id = "";
    return;
  }
  Object.assign(draftPurchaseForm, {
    supplier_id: String(s.id),
    supplier_name: s.company_name || s.name,
    supplier_phone: s.phone || "",
    supplier_gstin: s.gstin || "",
    supplier_state: s.state || state.settings.business_state || "Haryana",
    supplier_address: s.address || "",
    payment_terms_days: Number(s.credit_period_days ?? 30),
    due_date: addDaysIso(draftPurchaseForm.purchase_date, Number(s.credit_period_days ?? 30)),
  });
  renderPurchaseEditor();
}

export function addPurchaseBlankRow(productId = "") {
  const prod = productId ? state.products.find((p) => String(p.id) === String(productId)) : null;
  draftPurchaseItems.push({
    product_id: prod ? prod.id : "",
    sku: prod ? prod.sku : "",
    item_name: prod ? prod.name : "",
    hsn_code: prod ? prod.hsn_code : "",
    unit: prod ? prod.unit : "CASE",
    qty: 1,
    unit_price: prod ? Number(prod.purchase_price || prod.b2b_price || prod.b2c_price || 0) : 0,
    discount_pct: 0,
    gst_rate: prod ? Number(prod.gst_rate || 18) : 18,
    batch_no: prod?.batch_no || "",
    expiry_date: prod?.expiry_date || "",
    mfg_date: prod?.mfg_date || "",
  });
  renderPurchaseEditor();
}

export function updatePurchaseItemField(idx, key, value) {
  const item = draftPurchaseItems[idx];
  if (!item) return;
  if (key === "product_id") {
    const prod = state.products.find((p) => String(p.id) === String(value));
    item.product_id = value;
    if (prod) {
      item.sku = prod.sku;
      item.item_name = prod.name;
      item.hsn_code = prod.hsn_code || "";
      item.unit = prod.unit || "CASE";
      item.gst_rate = Number(prod.gst_rate || 0);
      if (!item.unit_price) item.unit_price = Number(prod.purchase_price || prod.b2b_price || prod.b2c_price || 0);
      renderPurchaseEditor();
      return;
    }
  } else if (["qty", "unit_price", "gst_rate", "discount_pct"].includes(key)) {
    item[key] = key === "qty" ? Math.max(1, parseInt(value || 1, 10)) : key === "discount_pct" ? Math.min(100, Math.max(0, Number(value || 0))) : Number(value || 0);
  } else {
    item[key] = value;
  }
  refreshPurchaseTotals();
  const net = Number(item.qty || 0) * Number(item.unit_price || 0) * (1 - Number(item.discount_pct || 0) / 100);
  const lt = document.getElementById(`purchase-line-total-${idx}`);
  if (lt) lt.textContent = fmtINR(net * (1 + Number(item.gst_rate || 0) / 100));
}

function getPurchaseTotals() {
  const lines = draftPurchaseItems.map((it) => {
    const net = Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Math.min(100, Math.max(0, Number(it.discount_pct || 0))) / 100);
    return { net, gstRate: Number(it.gst_rate || 0) };
  });
  const subtotal = lines.reduce((s, l) => s + l.net, 0);
  const discMode = draftPurchaseForm.discount_mode || "AFTER_TAX";
  const disc = Math.max(0, Number(draftPurchaseForm.discount_amount || 0));
  const effDisc = discMode === "BEFORE_TAX" ? Math.min(subtotal, disc) : disc;
  let tax = lines.reduce((s, l) => {
    const taxable = discMode === "BEFORE_TAX" && subtotal > 0 ? Math.max(0, l.net - effDisc * (l.net / subtotal)) : l.net;
    return s + taxable * l.gstRate / 100;
  }, 0);
  const deliv = Math.max(0, Number(draftPurchaseForm.delivery_cost || 0));
  const addl = Math.max(0, Number(draftPurchaseForm.additional_charges ?? draftPurchaseForm.other_charges ?? 0));
  const addlGst = addl * Math.max(0, Number(draftPurchaseForm.additional_charge_gst_rate || 0)) / 100;
  tax += addlGst;
  const rawTotal = Math.max(0, subtotal + tax + deliv + addl - effDisc);
  const sign = draftPurchaseForm.round_off_dir === "REDUCE" ? -1 : 1;
  const roundOff = draftPurchaseForm.auto_round_off ? Number((Math.round(rawTotal) - rawTotal).toFixed(2)) : Number((sign * Math.abs(Number(draftPurchaseForm.round_off || 0))).toFixed(2));
  return { subtotal, tax, roundOff, total: Math.max(0, Number((rawTotal + roundOff).toFixed(2))) };
}

export function refreshPurchaseTotals() {
  const t = getPurchaseTotals();
  const subEl = document.getElementById("p-subtotal");
  const taxEl = document.getElementById("p-tax-total");
  const grandEl = document.getElementById("p-grand-total");
  const paidEl = document.getElementById("p-amount-paid");
  const balEl = document.getElementById("p-balance");
  if (subEl) subEl.textContent = fmtINR(t.subtotal);
  if (taxEl) taxEl.textContent = fmtINR(t.tax);
  if (grandEl) grandEl.textContent = fmtINR(t.total);
  if (draftPurchaseForm.mark_fully_paid && paidEl) paidEl.value = t.total.toFixed(2);
  const paid = Number(paidEl?.value ?? draftPurchaseForm.amount_paid ?? 0);
  if (balEl) balEl.textContent = fmtINR(Math.max(0, t.total - paid));
}

export function handlePurchaseScanFile(input) {
  pendingPurchaseFile = input.files?.[0] || null;
  const label = document.getElementById("purchase-scan-file-name");
  if (label) label.textContent = pendingPurchaseFile ? pendingPurchaseFile.name : "No file selected";
}

export async function runPurchaseScan() {
  if (!isAiScanEnabled()) {
    toast("AI Bill Scan is disabled until a Gemini API key is configured in Settings.", true);
    return;
  }
  if (!pendingPurchaseFile) {
    toast("Select a purchase bill PDF or photo first.", true);
    return;
  }
  const statusEl = document.getElementById("purchase-scan-status");
  const btn = document.getElementById("purchase-scan-btn");
  if (statusEl) statusEl.textContent = "Scanning bill with AI...";
  if (btn) btn.disabled = true;
  try {
    const res = await runBillScan(pendingPurchaseFile, "purchase");
    const ex = res.extracted || {};
    const matchedSupplier = matchPartyByNameOrGstin(ex.party_name, ex.party_gstin);
    Object.assign(draftPurchaseForm, {
      supplier_id: matchedSupplier ? String(matchedSupplier.id) : "",
      supplier_name: matchedSupplier ? (matchedSupplier.company_name || matchedSupplier.name) : (ex.party_name || draftPurchaseForm.supplier_name),
      supplier_gstin: ex.party_gstin || matchedSupplier?.gstin || draftPurchaseForm.supplier_gstin,
      supplier_phone: ex.party_phone || matchedSupplier?.phone || draftPurchaseForm.supplier_phone,
      supplier_address: ex.party_address || matchedSupplier?.address || draftPurchaseForm.supplier_address,
      supplier_state: ex.party_state || matchedSupplier?.state || draftPurchaseForm.supplier_state,
      supplier_invoice_no: ex.invoice_number || draftPurchaseForm.supplier_invoice_no,
      purchase_date: ex.invoice_date || draftPurchaseForm.purchase_date,
      due_date: ex.due_date || draftPurchaseForm.due_date,
      delivery_cost: Number(ex.delivery_cost || 0),
      discount_amount: Number(ex.discount_amount || 0),
      notes: ex.notes || draftPurchaseForm.notes,
    });
    if (Array.isArray(ex.items) && ex.items.length) {
      draftPurchaseItems = ex.items.map((it) => {
        const prod = matchCatalogProduct(it);
        return {
          product_id: prod ? prod.id : "",
          sku: prod ? prod.sku : "",
          item_name: prod ? prod.name : (it.item_name || "Scanned Item"),
          hsn_code: it.hsn_code || prod?.hsn_code || "",
          unit: it.unit || prod?.unit || "CASE",
          qty: Math.max(1, Math.round(Number(it.qty || 1))),
          unit_price: Number(it.unit_price || 0),
          gst_rate: Number(it.gst_rate ?? prod?.gst_rate ?? 0),
        };
      });
    }
    renderPurchaseEditor();
    toast(res.warning || `Extracted bill via ${res.source === "gemini" ? "Gemini AI" : "Local PDF"}. Please review before saving.`);
  } catch (err) {
    if (statusEl) statusEl.textContent = err.message;
    toast(err.message, true);
  } finally {
    if (btn) btn.disabled = false;
  }
}

export function renderPurchaseEditor() {
  const suppliers = state.customers.slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name));
  const supplierOpts = suppliers.map((s) => `<option value="${s.id}" ${String(draftPurchaseForm.supplier_id) === String(s.id) ? "selected" : ""}>${esc(s.company_name || s.name)}${s.party_role !== "CUSTOMER" ? " (Supplier)" : ""}</option>`).join("");
  const prodOpts = (selectedId) => [`<option value="">— Custom / Unlinked —</option>`, ...state.products.map((p) => `<option value="${p.id}" ${String(selectedId) === String(p.id) ? "selected" : ""}>${esc(p.sku)} — ${esc(p.name)}</option>`)].join("");
  const itemRows = draftPurchaseItems.map((it, idx) => {
    const net = Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_pct || 0) / 100);
    const lineTotal = net * (1 + Number(it.gst_rate || 0) / 100);
    return `<tr class="invoice-item-row-card">
      <td data-label="No.">${idx + 1}</td>
      <td data-label="Item">
        <select onchange="updatePurchaseItemField(${idx}, 'product_id', this.value)" style="margin-bottom:4px;">${prodOpts(it.product_id)}</select>
        <input placeholder="Item name *" value="${esc(it.item_name)}" oninput="updatePurchaseItemField(${idx}, 'item_name', this.value)" />
      </td>
      <td data-label="HSN"><input value="${esc(it.hsn_code || "")}" placeholder="HSN" style="width:82px;" oninput="updatePurchaseItemField(${idx}, 'hsn_code', this.value)" /></td>
      <td data-label="Batch"><input value="${esc(it.batch_no || "")}" placeholder="Batch" style="width:76px;" oninput="updatePurchaseItemField(${idx}, 'batch_no', this.value)" /></td>
      <td data-label="Qty"><input type="number" min="1" value="${Number(it.qty || 1)}" style="width:66px;" oninput="updatePurchaseItemField(${idx}, 'qty', this.value)" /></td>
      <td data-label="Rate ₹"><input type="number" min="0" step="0.01" value="${Number(it.unit_price || 0)}" style="width:88px;" oninput="updatePurchaseItemField(${idx}, 'unit_price', this.value)" /></td>
      <td data-label="Disc %"><input type="number" min="0" max="100" step="0.5" value="${Number(it.discount_pct || 0)}" style="width:58px;" oninput="updatePurchaseItemField(${idx}, 'discount_pct', this.value)" /></td>
      <td data-label="GST %"><input type="number" min="0" step="0.01" value="${Number(it.gst_rate || 0)}" style="width:58px;" oninput="updatePurchaseItemField(${idx}, 'gst_rate', this.value)" /></td>
      <td data-label="Total" class="num" id="purchase-line-total-${idx}">${fmtINR(lineTotal)}</td>
      <td data-label=""><button type="button" class="icon-action" onclick="draftPurchaseItems.splice(${idx},1);renderPurchaseEditor()">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="10" class="invoice-empty">Add an item or scan a supplier bill to populate rows.</td></tr>`;

  const canSavePur = Boolean(String(draftPurchaseForm.supplier_name || "").trim());
  document.getElementById("modal-root").innerHTML = `
    <div class="invoice-editor-screen">
      <form onsubmit="submitPurchase(event)">
        <header class="invoice-editor-header">
          <button type="button" class="btn btn-outline" onclick="closeModal()">← Exit</button>
          <div class="invoice-editor-title"><strong>${editingPurchaseId ? "Edit Purchase Invoice" : "Create Purchase Invoice"}</strong><span class="badge badge-b2b">Stock In + ITC</span></div>
          <div></div>
          <div class="invoice-editor-actions"><button id="btn-save-purchase" type="submit" class="btn btn-primary" ${!canSavePur ? "disabled" : ""}>${editingPurchaseId ? "Update Purchase" : "Save Purchase"}</button></div>
        </header>
        <div class="invoice-editor-body">
          <aside class="invoice-editor-rail">
            <section class="invoice-scan-panel ${!isAiScanEnabled() ? "scan-disabled" : ""}">
              <div class="invoice-scan-title"><span class="invoice-scan-icon">✦</span><div><strong>Scan Supplier Bill</strong><small>${isAiScanEnabled() ? "Gemini AI Scan" : "Add-On Disabled"}</small></div></div>
              <label class="invoice-scan-drop" style="${isAiScanEnabled() ? "cursor:pointer;" : "opacity:.55;cursor:not-allowed;"}">
                <input type="file" accept=".pdf,image/jpeg,image/png,image/webp" hidden ${!isAiScanEnabled() ? "disabled" : ""} onchange="handlePurchaseScanFile(this)" />
                <strong>▤</strong><span>${isAiScanEnabled() ? "Choose PDF or bill photo" : "Gemini Key Required"}</span><small id="purchase-scan-file-name">${esc(pendingPurchaseFile?.name || "PDF, JPG, PNG · max 5 MB")}</small>
              </label>
              <button id="purchase-scan-btn" class="btn btn-primary invoice-scan-proceed" type="button" ${!isAiScanEnabled() ? "disabled" : ""} onclick="runPurchaseScan()">${isAiScanEnabled() ? "Scan & Autofill" : "Scan Disabled"}</button>
              <p id="purchase-scan-status" class="invoice-scan-status">${isAiScanEnabled() ? "Gemini AI key active for photos & PDFs." : "AI Bill Scan is disabled until a Gemini API key is configured in Settings."}</p>
            </section>
            <div class="invoice-rail-tip"><strong>Stock &amp; ITC</strong><span>Linked catalog items automatically add quantity to Inventory on save.</span><span>Review all scanned values before saving.</span></div>
          </aside>
          <main class="invoice-editor-main">
            <div class="invoice-editor-overview">
              <section class="invoice-editor-card invoice-party-details">
                <div class="invoice-section-heading"><div><small>Supplier</small><h2>Vendor details</h2></div><button type="button" class="btn btn-sm btn-outline" onclick="openAddCustomerModal()">+ Add Supplier</button></div>
                <div class="invoice-party-grid">
                  <div class="field invoice-customer-pick"><label>Saved party</label><select onchange="selectPurchaseSupplier(this.value)"><option value="">Custom / new supplier</option>${supplierOpts}</select></div>
                  <div class="field"><label>Supplier Name *</label><input required value="${esc(draftPurchaseForm.supplier_name)}" oninput="draftPurchaseForm.supplier_name=this.value;const b=document.getElementById('btn-save-purchase');if(b)b.disabled=!this.value.trim();" /></div>
                  <div class="field"><label>Original Invoice No.</label><input value="${esc(draftPurchaseForm.supplier_invoice_no)}" oninput="draftPurchaseForm.supplier_invoice_no=this.value" /></div>
                  <div class="field"><label>Supplier GSTIN</label><input value="${esc(draftPurchaseForm.supplier_gstin)}" oninput="draftPurchaseForm.supplier_gstin=this.value" /></div>
                  <div class="field"><label>Place of Supply (State)</label><input value="${esc(draftPurchaseForm.supplier_state)}" oninput="draftPurchaseForm.supplier_state=this.value" /></div>
                  <div class="field"><label>Phone</label><input value="${esc(draftPurchaseForm.supplier_phone)}" oninput="draftPurchaseForm.supplier_phone=this.value" /></div>
                </div>
              </section>
              <section class="invoice-editor-card invoice-details-card">
                <div class="invoice-section-heading"><div><small>Dates</small><h2>Purchase Voucher</h2></div><span class="invoice-number-note">PI/YY-YY/####</span></div>
                <div class="invoice-details-grid">
                  <div class="field"><label>Purchase Date</label><input type="date" value="${esc(draftPurchaseForm.purchase_date)}" onchange="draftPurchaseForm.purchase_date=this.value;draftPurchaseForm.due_date=addDaysIso(this.value, draftPurchaseForm.payment_terms_days||30);renderPurchaseEditor()" /></div>
                  <div class="field"><label>Payment Terms (Days)</label><input type="number" min="0" value="${Number(draftPurchaseForm.payment_terms_days ?? 30)}" onchange="draftPurchaseForm.payment_terms_days=Number(this.value||0);draftPurchaseForm.due_date=addDaysIso(draftPurchaseForm.purchase_date, this.value);renderPurchaseEditor()" /></div>
                  <div class="field" style="grid-column:1 / -1;"><label>Due Date</label><input type="date" value="${esc(draftPurchaseForm.due_date)}" onchange="draftPurchaseForm.due_date=this.value" /></div>
                </div>
              </section>
            </div>
            <section class="invoice-editor-card invoice-items-card">
              <div class="invoice-section-heading"><div><small>Purchased Goods</small><h2>Items (auto-adds to stock when linked)</h2></div><button type="button" class="btn btn-primary" onclick="addPurchaseBlankRow()">+ Add Row</button></div>
              <div class="table-wrap"><table class="invoice-editor-items"><thead><tr><th>#</th><th>Catalog SKU / Item Name</th><th>HSN</th><th>Batch</th><th>Qty</th><th>Rate ₹</th><th>Disc %</th><th>GST %</th><th class="num">Total</th><th></th></tr></thead><tbody>${itemRows}</tbody></table></div>
            </section>
            <section class="invoice-editor-lower">
              <div class="invoice-editor-card invoice-notes-card"><div class="invoice-section-heading"><div><small>Notes</small><h2>Remarks</h2></div></div><textarea rows="4" oninput="draftPurchaseForm.notes=this.value">${esc(draftPurchaseForm.notes)}</textarea></div>
              <aside class="invoice-editor-card invoice-summary-card">
                <div class="invoice-section-heading"><div><small>Totals</small><h2>Payment summary</h2></div></div>
                <div class="invoice-cost-fields">
                  <label>Freight / Delivery <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.delivery_cost || 0)}" oninput="draftPurchaseForm.delivery_cost=this.value;refreshPurchaseTotals()" /></label>
                  <label style="grid-column:1 / -1;">
                    <span style="display:flex;justify-content:space-between;align-items:center;width:100%;margin-bottom:4px;"><span>Additional Charges ₹</span><select style="width:auto;padding:2px 6px;font-size:11.5px;" onchange="draftPurchaseForm.additional_charge_gst_rate=Number(this.value||0);refreshPurchaseTotals()">${[0, 5, 12, 18, 28].map((r) => `<option value="${r}" ${Number(draftPurchaseForm.additional_charge_gst_rate || 0) === r ? "selected" : ""}>GST ${r}%</option>`).join("")}</select></span>
                    <input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.additional_charges ?? draftPurchaseForm.other_charges ?? 0)}" oninput="draftPurchaseForm.additional_charges=this.value;draftPurchaseForm.other_charges=this.value;refreshPurchaseTotals()" />
                  </label>
                  <label style="grid-column:1 / -1;">
                    <span style="display:flex;justify-content:space-between;align-items:center;width:100%;margin-bottom:4px;"><span>Discount ₹</span><span class="tax-mode-pill"><button type="button" class="${draftPurchaseForm.discount_mode === "BEFORE_TAX" ? "active" : ""}" onclick="draftPurchaseForm.discount_mode='BEFORE_TAX';renderPurchaseEditor()">Before Tax</button><button type="button" class="${draftPurchaseForm.discount_mode !== "BEFORE_TAX" ? "active" : ""}" onclick="draftPurchaseForm.discount_mode='AFTER_TAX';renderPurchaseEditor()">After Tax</button></span></span>
                    <input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.discount_amount || 0)}" oninput="draftPurchaseForm.discount_amount=this.value;refreshPurchaseTotals()" />
                  </label>
                </div>
                <div class="invoice-payment-tools" style="margin:6px 0 8px;gap:6px;flex-wrap:wrap;">
                  <label><input type="checkbox" ${draftPurchaseForm.auto_round_off ? "checked" : ""} onchange="draftPurchaseForm.auto_round_off=this.checked;renderPurchaseEditor()" /> Auto Round Off</label>
                  ${!draftPurchaseForm.auto_round_off ? `<span style="display:inline-flex;gap:4px;"><select style="padding:2px 6px;font-size:11.5px;" onchange="draftPurchaseForm.round_off_dir=this.value;refreshPurchaseTotals()"><option value="ADD" ${draftPurchaseForm.round_off_dir !== "REDUCE" ? "selected" : ""}>+ Add</option><option value="REDUCE" ${draftPurchaseForm.round_off_dir === "REDUCE" ? "selected" : ""}>− Reduce</option></select><input type="number" min="0" step="0.01" style="width:70px;padding:3px 6px;" value="${Math.abs(Number(draftPurchaseForm.round_off || 0))}" oninput="draftPurchaseForm.round_off=this.value;refreshPurchaseTotals()" /></span>` : ""}
                </div>
                <div class="invoice-total-row"><span>Subtotal</span><strong id="p-subtotal">₹0.00</strong></div>
                <div class="invoice-total-row"><span>Input GST</span><strong id="p-tax-total">₹0.00</strong></div>
                <div class="invoice-total-row invoice-grand-row"><span>Total Purchase</span><strong id="p-grand-total">₹0.00</strong></div>
                <label class="invoice-payment-label">Amount paid</label>
                <div class="invoice-payment-row"><span>₹</span><input id="p-amount-paid" type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.amount_paid || 0)}" oninput="draftPurchaseForm.amount_paid=this.value;draftPurchaseForm.mark_fully_paid=false;refreshPurchaseTotals()" /><select onchange="draftPurchaseForm.payment_mode=this.value"><option ${draftPurchaseForm.payment_mode === "Bank Transfer" ? "selected" : ""}>Bank Transfer</option><option ${draftPurchaseForm.payment_mode === "UPI" ? "selected" : ""}>UPI</option><option ${draftPurchaseForm.payment_mode === "Cash" ? "selected" : ""}>Cash</option><option ${draftPurchaseForm.payment_mode === "Cheque" ? "selected" : ""}>Cheque</option></select></div>
                <div class="invoice-payment-tools"><label><input type="checkbox" ${draftPurchaseForm.mark_fully_paid ? "checked" : ""} onchange="draftPurchaseForm.mark_fully_paid=this.checked;refreshPurchaseTotals();draftPurchaseForm.amount_paid=document.getElementById('p-amount-paid').value;" /> Mark as fully paid</label></div>
                <div class="invoice-total-row invoice-balance-row"><span>Balance Payable</span><strong id="p-balance">₹0.00</strong></div>
              </aside>
            </section>
          </main>
        </div>
      </form>
    </div>`;
  refreshPurchaseTotals();
}

export async function submitPurchase(e) {
  e.preventDefault();
  try {
    if (!draftPurchaseItems.length) throw new Error("Add at least one purchased item.");
    const totals = getPurchaseTotals();
    const paid = Math.min(totals.total, Math.max(0, Number(document.getElementById("p-amount-paid")?.value || draftPurchaseForm.amount_paid || 0)));
    const payload = {
      ...draftPurchaseForm,
      round_off: totals.roundOff,
      amount_paid: paid,
      items: draftPurchaseItems.map((it) => ({
        product_id: it.product_id || null,
        sku: it.sku || "",
        item_name: it.item_name,
        hsn_code: it.hsn_code || "",
        unit: it.unit || "CASE",
        qty: Number(it.qty || 1),
        unit_price: Number(it.unit_price || 0),
        discount_pct: Number(it.discount_pct || 0),
        gst_rate: Number(it.gst_rate || 0),
        batch_no: it.batch_no || "",
        expiry_date: it.expiry_date || "",
      })),
    };
    let res;
    try {
      res = await api(editingPurchaseId ? `/api/purchases/${editingPurchaseId}` : "/api/purchases", {
        method: editingPurchaseId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
    } catch (netErr) {
      if (!editingPurchaseId && isNetworkError(netErr)) {
        const op = await queueOfflineMutation("CREATE_PURCHASE", "MOB-PI", payload);
        closeModal();
        toast(`Purchase saved offline as ${op.temp_number} — will sync to Mac.`);
        triggerRender();
        return;
      }
      throw netErr;
    }
    closeModal();
    toast(editingPurchaseId ? `Purchase ${res.purchase_number} updated & stock reconciled.` : `Purchase ${res.purchase_number} saved & stock added.`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export const payOutDraft = { supplier_id: "", supplier_name: "", payment_date: "", payment_mode: "Bank Transfer", reference_no: "", notes: "", amount: 0, rows: [] };

export function renderPaymentsOut() {
  const rows = (state.paymentsOut || []).map((po) => `<tr>
    <td>${esc(formatBillDate(po.payment_date))}</td>
    <td><strong>${esc(po.payment_number)}</strong></td>
    <td>${esc(po.supplier_name)}</td>
    <td>${esc(po.allocations?.length ? po.allocations.map((a) => a.purchase_number).join(", ") : (po.purchase_number || "On account"))}</td>
    <td>${esc(po.payment_mode)}${po.reference_no ? ` · <small class="muted">${esc(po.reference_no)}</small>` : ""}</td>
    <td class="num"><strong>${fmtINR(po.amount)}</strong>${po.discount_amount > 0 ? `<br><small class="muted">Disc ${fmtINR(po.discount_amount)}</small>` : ""}</td>
    <td><button class="btn btn-sm btn-danger" onclick="deletePaymentOut(${po.id})">Delete</button></td>
  </tr>`).join("");
  const q = (state.payOutSearch || "").trim().toLowerCase();
  const poPeriod = state.payOutPeriod || "ALL";
  const list = (state.paymentsOut || []).filter((po) =>
    dateMatchesPeriod(po.payment_date, poPeriod) &&
    (!q || [po.payment_number, po.supplier_name, po.purchase_number, po.payment_mode].join(" ").toLowerCase().includes(q))
  );
  const filteredRows = list.map((po) => `<tr>
    <td>${esc(formatBillDate(po.payment_date))}</td>
    <td><strong>${esc(po.payment_number)}</strong></td>
    <td>${esc(po.supplier_name)}</td>
    <td>${esc(po.allocations?.length ? po.allocations.map((a) => a.purchase_number).join(", ") : (po.purchase_number || "On account"))}</td>
    <td>${esc(po.payment_mode)}${po.reference_no ? ` · <small class="muted">${esc(po.reference_no)}</small>` : ""}</td>
    <td class="num"><strong>${fmtINR(po.amount)}</strong>${po.discount_amount > 0 ? `<br><small class="muted">Disc ${fmtINR(po.discount_amount)}</small>` : ""}</td>
    <td><button class="btn btn-sm btn-danger" onclick="deletePaymentOut(${po.id})">Delete</button></td>
  </tr>`).join("");
  const totalOut = (state.paymentsOut || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return `
    <div class="topbar">
      <h2>Payment Out (${(state.paymentsOut || []).length} Supplier Payments)</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('purchases')">Purchase Invoices</button>
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
      <div class="kpi-card"><div class="label">Total Payments Recorded</div><div class="value">${(state.paymentsOut || []).length}</div></div>
      <div class="kpi-card"><div class="label">Total Paid Out</div><div class="value">${fmtINR(totalOut)}</div></div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search payment #, supplier, purchase #" value="${esc(state.payOutSearch || "")}" oninput="state.payOutSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(poPeriod, "state.payOutPeriod=this.value;renderApp()", "Payment Out date range")}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${list.length} of ${(state.paymentsOut || []).length}</span>
      <button class="btn btn-primary" onclick="openRecordPaymentOutModal()">+ Record Payment Out</button>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Payment #</th><th>Supplier</th><th>Settled Purchases</th><th>Mode</th><th class="num">Amount</th><th></th></tr></thead>
          <tbody>${filteredRows || `<tr><td colspan="7" class="invoice-empty">No supplier payments recorded yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

function loadSupplierUnpaidPurchases(supplierName) {
  const norm = String(supplierName || "").trim().toLocaleLowerCase();
  return (state.purchases || [])
    .filter((p) => purchaseOutstanding(p) > 0 && (!norm || String(p.supplier_name || "").trim().toLocaleLowerCase() === norm))
    .sort((a, b) => String(a.purchase_date).localeCompare(String(b.purchase_date)) || Number(a.id) - Number(b.id))
    .map((p) => ({
      purchase_id: p.id,
      purchase_number: p.purchase_number,
      purchase_date: p.purchase_date,
      pending: Number(purchaseOutstanding(p).toFixed(2)),
      amount_applied: 0,
      discount_applied: 0,
      selected: false,
    }));
}

export function openRecordPaymentOutModal(purchaseId = null) {
  const today = new Date().toISOString().slice(0, 10);
  const linked = purchaseId ? (state.purchases || []).find((p) => Number(p.id) === Number(purchaseId)) : null;
  const rows = linked ? loadSupplierUnpaidPurchases(linked.supplier_name) : [];
  let preAmt = 0;
  if (linked) {
    const match = rows.find((r) => Number(r.purchase_id) === Number(linked.id));
    if (match) {
      match.selected = true;
      match.amount_applied = match.pending;
      preAmt = match.pending;
    }
  }
  resetDraftObject(payOutDraft, {
    supplier_id: linked?.supplier_id ? String(linked.supplier_id) : "",
    supplier_name: linked?.supplier_name || "",
    payment_date: today,
    payment_mode: "Bank Transfer",
    reference_no: "",
    notes: "",
    amount: preAmt,
    rows,
  });
  renderPaymentOutModal();
}

export function selectPayOutSupplier(val) {
  const cust = (state.customers || []).find((c) => String(c.id) === String(val));
  const name = cust ? (cust.company_name || cust.name) : val;
  payOutDraft.supplier_id = cust ? String(cust.id) : "";
  payOutDraft.supplier_name = name;
  payOutDraft.amount = 0;
  payOutDraft.rows = name ? loadSupplierUnpaidPurchases(name) : [];
  renderPaymentOutModal();
}

export function applyPayOutFifo(val) {
  const target = Math.max(0, Number(val || 0));
  payOutDraft.amount = target;
  let rem = target;
  payOutDraft.rows.forEach((r) => {
    if (rem > 0) {
      const app = Math.min(Math.max(0, r.pending - Number(r.discount_applied || 0)), rem);
      r.amount_applied = Number(app.toFixed(2));
      r.selected = r.amount_applied > 0 || r.discount_applied > 0;
      rem = Number((rem - r.amount_applied).toFixed(2));
    } else {
      r.amount_applied = 0;
      r.selected = r.discount_applied > 0;
    }
  });
  renderPaymentOutModal();
}

export function togglePayOutRow(idx, checked) {
  const r = payOutDraft.rows[idx];
  if (!r) return;
  r.selected = Boolean(checked);
  r.amount_applied = checked ? Math.max(0, Number((r.pending - Number(r.discount_applied || 0)).toFixed(2))) : 0;
  if (!checked) r.discount_applied = 0;
  payOutDraft.amount = Number(payOutDraft.rows.reduce((s, x) => s + Number(x.amount_applied || 0), 0).toFixed(2));
  renderPaymentOutModal();
}

export function updatePayOutRowField(idx, field, val) {
  const r = payOutDraft.rows[idx];
  if (!r) return;
  r[field] = Math.max(0, Number(val || 0));
  r.selected = r.amount_applied > 0 || r.discount_applied > 0;
  payOutDraft.amount = Number(payOutDraft.rows.reduce((s, x) => s + Number(x.amount_applied || 0), 0).toFixed(2));
  renderPaymentOutModal();
}

export function renderPaymentOutModal() {
  const supOpts = (state.customers || [])
    .slice()
    .sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name))
    .map((c) => `<option value="${c.id}" ${String(payOutDraft.supplier_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`)
    .join("");
  const hasSup = Boolean((payOutDraft.supplier_name || "").trim());
  const overAlloc = payOutDraft.rows.some((r) => Number(r.amount_applied || 0) + Number(r.discount_applied || 0) > r.pending + 0.05);
  const sumPending = payOutDraft.rows.reduce((s, r) => s + Number(r.pending || 0), 0);
  const sumApplied = payOutDraft.rows.reduce((s, r) => s + Number(r.amount_applied || 0), 0);
  const modeDisabled = Number(payOutDraft.amount || 0) <= 0;

  const rowHtml = payOutDraft.rows.map((r, i) => {
    const over = Number(r.amount_applied || 0) + Number(r.discount_applied || 0) > r.pending + 0.05;
    return `<tr>
      <td><input type="checkbox" ${r.selected ? "checked" : ""} onchange="togglePayOutRow(${i}, this.checked)" /></td>
      <td>${esc(formatBillDate(r.purchase_date))}</td>
      <td><strong>${esc(r.purchase_number)}</strong></td>
      <td class="num" style="color:#dc2626;font-weight:600;">${fmtINR(r.pending)}</td>
      <td class="num"><input type="number" step="0.01" min="0" style="width:90px;" class="${over ? "settle-over" : ""}" value="${r.discount_applied || ""}" placeholder="0" onchange="updatePayOutRowField(${i}, 'discount_applied', this.value)" /></td>
      <td class="num"><input type="number" step="0.01" min="0" style="width:105px;" class="${over ? "settle-over" : ""}" value="${r.amount_applied || ""}" placeholder="0" onchange="updatePayOutRowField(${i}, 'amount_applied', this.value)" /></td>
    </tr>`;
  }).join("");

  openModal("Record Payment Out", `<form onsubmit="submitPaymentOut(event)">
    <div class="form-grid">
      <div class="field"><label>Select Supplier *</label><select onchange="selectPayOutSupplier(this.value)"><option value="">— Select Party —</option>${supOpts}</select></div>
      <div class="field"><label>Supplier Name *</label><input required value="${esc(payOutDraft.supplier_name)}" oninput="payOutDraft.supplier_name=this.value" onchange="selectPayOutSupplier(this.value)" /></div>
      <div class="field"><label>Amount Paid (₹) *</label><input type="number" step="0.01" min="0" ${!hasSup ? "disabled" : ""} value="${Number(payOutDraft.amount || 0)}" onchange="applyPayOutFifo(this.value)" /></div>
      <div class="field"><label>Payment Date</label><input type="date" value="${esc(payOutDraft.payment_date)}" onchange="payOutDraft.payment_date=this.value" /></div>
      <div class="field"><label>Payment Mode ${modeDisabled ? "(Enter amount > 0)" : ""}</label><select ${modeDisabled ? "disabled" : ""} onchange="payOutDraft.payment_mode=this.value">${["Bank Transfer", "UPI", "Cash", "Card", "Netbanking", "Cheque"].map((m) => `<option ${payOutDraft.payment_mode === m ? "selected" : ""}>${m}</option>`).join("")}</select></div>
      <div class="field"><label>Reference / UTR #</label><input value="${esc(payOutDraft.reference_no)}" oninput="payOutDraft.reference_no=this.value" /></div>
    </div>
    ${!hasSup
      ? `<div class="link-inv-box"><span>Select a Supplier first to unlock Amount Paid and settle pending Purchase Invoices (FIFO).</span></div>`
      : `<div style="margin:10px 0;">
           <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
             <strong>Settle invoices with this payment</strong>
             <span class="badge badge-pending">Pending Balance: ${fmtINR(sumPending)}</span>
           </div>
           <div class="table-wrap">
             <table>
               <thead><tr><th></th><th>Date</th><th>Purchase #</th><th class="num">Pending</th><th class="num">Discount ₹</th><th class="num">Paid ₹</th></tr></thead>
               <tbody>${rowHtml || `<tr><td colspan="6" class="invoice-empty">No unpaid purchase invoices for this supplier. Payment saves on account.</td></tr>`}</tbody>
             </table>
           </div>
           ${overAlloc ? `<div style="color:#dc2626;font-size:12px;margin-top:6px;">Settlement amount + discount exceeds pending invoice balance.</div>` : ""}
         </div>`}
    <div class="field"><label>Notes</label><input value="${esc(payOutDraft.notes)}" oninput="payOutDraft.notes=this.value" /></div>
    <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;">
      <span style="font-size:12.5px;color:#475569;">Applied: <strong>${fmtINR(sumApplied)}</strong></span>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" type="submit" ${!hasSup || overAlloc ? "disabled" : ""}>Save Payment Out</button>
      </div>
    </div>
  </form>`);
}

export async function submitPaymentOut(e) {
  e.preventDefault();
  try {
    const allocations = payOutDraft.rows
      .filter((r) => Number(r.amount_applied || 0) > 0 || Number(r.discount_applied || 0) > 0)
      .map((r) => ({ purchase_id: r.purchase_id, amount_applied: r.amount_applied, discount_applied: r.discount_applied }));
    const res = await api("/api/payments-out", {
      method: "POST",
      body: JSON.stringify({
        supplier_id: payOutDraft.supplier_id || null,
        supplier_name: payOutDraft.supplier_name,
        amount: Number(payOutDraft.amount || 0),
        payment_date: payOutDraft.payment_date,
        payment_mode: payOutDraft.payment_mode,
        reference_no: payOutDraft.reference_no,
        notes: payOutDraft.notes,
        allocations,
      }),
    });
    closeModal();
    toast(`Payment ${res.payment_number} recorded!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deletePaymentOut(id) {
  if (!window.confirm("Delete this Payment Out record? Linked purchase invoice balances will be reversed.")) return;
  try {
    await api(`/api/payments-out/${id}`, { method: "DELETE" });
    toast("Payment Out deleted & balances reversed.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
