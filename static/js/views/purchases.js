/* Purchase invoices (stock-in + input GST) and Payment Out register */
import { api, closeModal, esc, fmtINR, isAiScanEnabled, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";
import { matchCatalogProduct, matchPartyByNameOrGstin, runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

let draftPurchaseItems = [];
let draftPurchaseForm = {};
let editingPurchaseId = null;
let pendingPurchaseFile = null;

export function purchaseOutstanding(p) {
  return Math.max(0, Number(p.grand_total || 0) - Number(p.amount_paid || 0));
}

export function renderPurchases() {
  const query = (state.purchaseSearch || "").trim().toLowerCase();
  const base = state.purchases || [];
  const filtered = base.filter((p) => {
    const statusOk = state.purchaseFilter === "ALL" ||
      (state.purchaseFilter === "UNPAID" ? p.payment_status !== "PAID" : p.payment_status === state.purchaseFilter);
    const txt = [p.purchase_number, p.supplier_invoice_no, p.supplier_name, p.supplier_gstin].join(" ").toLowerCase();
    return statusOk && (!query || txt.includes(query));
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
          ${due > 0 ? `<button class="btn btn-sm btn-primary" onclick="openRecordPaymentOutModal(${p.id})">Pay</button>` : ""}
        </div>
      </td>
    </tr>`;
  }).join("");

  return `
    <div class="topbar">
      <h2>Purchase Invoices (${base.length})</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" onclick="switchTab('payments_out')">Payment Out</button>
        <button class="btn btn-primary" onclick="openCreatePurchaseModal()">+ Create Purchase Invoice</button>
      </div>
    </div>
    <div class="invoice-stats-grid three-col">
      <button class="invoice-stat stat-total ${state.purchaseFilter === "ALL" ? "selected" : ""}" onclick="state.purchaseFilter='ALL';renderApp()"><span>Total Purchases</span><strong>${fmtINR(totalAmt)}</strong></button>
      <button class="invoice-stat stat-paid ${state.purchaseFilter === "PAID" ? "selected" : ""}" onclick="state.purchaseFilter='PAID';renderApp()"><span>Paid</span><strong>${fmtINR(paidAmt)}</strong></button>
      <button class="invoice-stat stat-unpaid ${state.purchaseFilter === "UNPAID" ? "selected" : ""}" onclick="state.purchaseFilter='UNPAID';renderApp()"><span>To Pay (Unpaid)</span><strong>${fmtINR(unpaidAmt)}</strong></button>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search purchase #, supplier, bill #" value="${esc(state.purchaseSearch)}" oninput="state.purchaseSearch=this.value;renderApp()" /></label>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${base.length}</span>
      <button class="btn btn-primary" onclick="openCreatePurchaseModal()">+ New Purchase Invoice</button>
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
  draftPurchaseItems = [];
  const today = new Date().toISOString().slice(0, 10);
  draftPurchaseForm = {
    supplier_id: "",
    supplier_name: "",
    supplier_phone: "",
    supplier_gstin: "",
    supplier_state: state.settings.business_state || "Haryana",
    supplier_address: "",
    supplier_invoice_no: "",
    purchase_date: today,
    due_date: "",
    delivery_cost: 0,
    other_charges: 0,
    discount_amount: 0,
    amount_paid: 0,
    payment_mode: "Bank Transfer",
    notes: "",
    mark_fully_paid: false,
  };
  renderPurchaseEditor();
}

export function openEditPurchaseModal(id) {
  const p = (state.purchases || []).find((x) => Number(x.id) === Number(id));
  if (!p) { toast("Purchase invoice not found", true); return; }
  editingPurchaseId = Number(id);
  pendingPurchaseFile = null;
  draftPurchaseForm = {
    supplier_id: p.supplier_id ? String(p.supplier_id) : "",
    supplier_name: p.supplier_name || "",
    supplier_phone: p.supplier_phone || "",
    supplier_gstin: p.supplier_gstin || "",
    supplier_state: p.supplier_state || state.settings.business_state || "Haryana",
    supplier_address: p.supplier_address || "",
    supplier_invoice_no: p.supplier_invoice_no || "",
    purchase_date: p.purchase_date || "",
    due_date: p.due_date || "",
    delivery_cost: Number(p.delivery_cost || 0),
    other_charges: Number(p.other_charges || 0),
    discount_amount: Number(p.discount_amount || 0),
    amount_paid: Number(p.amount_paid || 0),
    payment_mode: p.payment_mode || "Bank Transfer",
    notes: p.notes || "",
    mark_fully_paid: p.payment_status === "PAID",
  };
  draftPurchaseItems = (p.items || []).map((it) => ({
    product_id: it.product_id || "",
    sku: it.sku || "",
    item_name: it.item_name || "",
    hsn_code: it.hsn_code || "",
    unit: it.unit || "CASE",
    qty: Number(it.qty || 1),
    unit_price: Number(it.unit_price || 0),
    gst_rate: Number(it.gst_rate || 0),
  }));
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
    unit_price: prod ? Number(prod.b2b_price || prod.b2c_price || 0) : 0,
    gst_rate: prod ? Number(prod.gst_rate || 18) : 18,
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
      if (!item.unit_price) item.unit_price = Number(prod.b2b_price || prod.b2c_price || 0);
      renderPurchaseEditor();
      return;
    }
  } else if (["qty", "unit_price", "gst_rate"].includes(key)) {
    item[key] = key === "qty" ? Math.max(1, parseInt(value || 1, 10)) : Number(value || 0);
  } else {
    item[key] = value;
  }
  refreshPurchaseTotals();
  const lt = document.getElementById(`purchase-line-total-${idx}`);
  if (lt) lt.textContent = fmtINR(Number(item.qty || 0) * Number(item.unit_price || 0) * (1 + Number(item.gst_rate || 0) / 100));
}

function getPurchaseTotals() {
  const subtotal = draftPurchaseItems.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0), 0);
  const tax = draftPurchaseItems.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0) * Number(it.gst_rate || 0) / 100, 0);
  const deliv = Number(draftPurchaseForm.delivery_cost || 0);
  const other = Number(draftPurchaseForm.other_charges || 0);
  const disc = Number(draftPurchaseForm.discount_amount || 0);
  return { subtotal, tax, total: Math.max(0, subtotal + tax + deliv + other - disc) };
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
    const lineTotal = Number(it.qty || 0) * Number(it.unit_price || 0) * (1 + Number(it.gst_rate || 0) / 100);
    return `<tr>
      <td>${idx + 1}</td>
      <td>
        <select onchange="updatePurchaseItemField(${idx}, 'product_id', this.value)" style="margin-bottom:4px;">${prodOpts(it.product_id)}</select>
        <input placeholder="Item name *" value="${esc(it.item_name)}" oninput="updatePurchaseItemField(${idx}, 'item_name', this.value)" />
      </td>
      <td><input value="${esc(it.hsn_code || "")}" placeholder="HSN" style="width:88px;" oninput="updatePurchaseItemField(${idx}, 'hsn_code', this.value)" /></td>
      <td><input type="number" min="1" value="${Number(it.qty || 1)}" style="width:70px;" oninput="updatePurchaseItemField(${idx}, 'qty', this.value)" /></td>
      <td><input type="number" min="0" step="0.01" value="${Number(it.unit_price || 0)}" style="width:92px;" oninput="updatePurchaseItemField(${idx}, 'unit_price', this.value)" /></td>
      <td><input type="number" min="0" step="0.01" value="${Number(it.gst_rate || 0)}" style="width:66px;" oninput="updatePurchaseItemField(${idx}, 'gst_rate', this.value)" /></td>
      <td class="num" id="purchase-line-total-${idx}">${fmtINR(lineTotal)}</td>
      <td><button type="button" class="icon-action" onclick="draftPurchaseItems.splice(${idx},1);renderPurchaseEditor()">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="8" class="invoice-empty">Add an item or scan a supplier bill to populate rows.</td></tr>`;

  document.getElementById("modal-root").innerHTML = `
    <div class="invoice-editor-screen">
      <form onsubmit="submitPurchase(event)">
        <header class="invoice-editor-header">
          <button type="button" class="btn btn-outline" onclick="closeModal()">← Exit</button>
          <div class="invoice-editor-title"><strong>${editingPurchaseId ? "Edit Purchase Invoice" : "Create Purchase Invoice"}</strong><span class="badge badge-b2b">Stock In + ITC</span></div>
          <div></div>
          <div class="invoice-editor-actions"><button type="submit" class="btn btn-primary">${editingPurchaseId ? "Update Purchase" : "Save Purchase"}</button></div>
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
                  <div class="field"><label>Supplier Name *</label><input required value="${esc(draftPurchaseForm.supplier_name)}" oninput="draftPurchaseForm.supplier_name=this.value" /></div>
                  <div class="field"><label>Supplier Bill / Inv #</label><input value="${esc(draftPurchaseForm.supplier_invoice_no)}" oninput="draftPurchaseForm.supplier_invoice_no=this.value" /></div>
                  <div class="field"><label>Supplier GSTIN</label><input value="${esc(draftPurchaseForm.supplier_gstin)}" oninput="draftPurchaseForm.supplier_gstin=this.value" /></div>
                  <div class="field"><label>State</label><input value="${esc(draftPurchaseForm.supplier_state)}" oninput="draftPurchaseForm.supplier_state=this.value" /></div>
                  <div class="field"><label>Phone</label><input value="${esc(draftPurchaseForm.supplier_phone)}" oninput="draftPurchaseForm.supplier_phone=this.value" /></div>
                </div>
              </section>
              <section class="invoice-editor-card invoice-details-card">
                <div class="invoice-section-heading"><div><small>Dates</small><h2>Purchase Voucher</h2></div><span class="invoice-number-note">PI/YY-YY/####</span></div>
                <div class="invoice-details-grid">
                  <div class="field"><label>Purchase Date</label><input type="date" value="${esc(draftPurchaseForm.purchase_date)}" onchange="draftPurchaseForm.purchase_date=this.value" /></div>
                  <div class="field"><label>Due Date</label><input type="date" value="${esc(draftPurchaseForm.due_date)}" onchange="draftPurchaseForm.due_date=this.value" /></div>
                </div>
              </section>
            </div>
            <section class="invoice-editor-card invoice-items-card">
              <div class="invoice-section-heading"><div><small>Purchased Goods</small><h2>Items (auto-adds to stock when linked)</h2></div><button type="button" class="btn btn-primary" onclick="addPurchaseBlankRow()">+ Add Row</button></div>
              <div class="table-wrap"><table class="invoice-editor-items"><thead><tr><th>#</th><th>Catalog SKU / Item Name</th><th>HSN</th><th>Qty</th><th>Rate ₹</th><th>GST %</th><th class="num">Total</th><th></th></tr></thead><tbody>${itemRows}</tbody></table></div>
            </section>
            <section class="invoice-editor-lower">
              <div class="invoice-editor-card invoice-notes-card"><div class="invoice-section-heading"><div><small>Notes</small><h2>Remarks</h2></div></div><textarea rows="4" oninput="draftPurchaseForm.notes=this.value">${esc(draftPurchaseForm.notes)}</textarea></div>
              <aside class="invoice-editor-card invoice-summary-card">
                <div class="invoice-section-heading"><div><small>Totals</small><h2>Payment summary</h2></div></div>
                <div class="invoice-cost-fields">
                  <label>Freight / Delivery <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.delivery_cost || 0)}" oninput="draftPurchaseForm.delivery_cost=this.value;refreshPurchaseTotals()" /></label>
                  <label>Other Charges <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.other_charges || 0)}" oninput="draftPurchaseForm.other_charges=this.value;refreshPurchaseTotals()" /></label>
                  <label>Discount <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftPurchaseForm.discount_amount || 0)}" oninput="draftPurchaseForm.discount_amount=this.value;refreshPurchaseTotals()" /></label>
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
      amount_paid: paid,
      items: draftPurchaseItems.map((it) => ({
        product_id: it.product_id || null,
        sku: it.sku || "",
        item_name: it.item_name,
        hsn_code: it.hsn_code || "",
        unit: it.unit || "CASE",
        qty: Number(it.qty || 1),
        unit_price: Number(it.unit_price || 0),
        gst_rate: Number(it.gst_rate || 0),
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

export function renderPaymentsOut() {
  const rows = (state.paymentsOut || []).map((po) => `<tr>
    <td>${esc(formatBillDate(po.payment_date))}</td>
    <td><strong>${esc(po.payment_number)}</strong></td>
    <td>${esc(po.supplier_name)}</td>
    <td>${esc(po.purchase_number || "On account")}</td>
    <td>${esc(po.payment_mode)}${po.reference_no ? ` · <small class="muted">${esc(po.reference_no)}</small>` : ""}</td>
    <td class="num"><strong>${fmtINR(po.amount)}</strong></td>
  </tr>`).join("");
  const totalOut = (state.paymentsOut || []).reduce((s, p) => s + Number(p.amount || 0), 0);
  return `
    <div class="topbar">
      <h2>Payment Out (${(state.paymentsOut || []).length} Supplier Payments)</h2>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-outline" onclick="switchTab('purchases')">Purchase Invoices</button>
        <button class="btn btn-primary" onclick="openRecordPaymentOutModal()">+ Record Payment Out</button>
      </div>
    </div>
    <div class="kpi-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));">
      <div class="kpi-card"><div class="label">Total Payments Recorded</div><div class="value">${(state.paymentsOut || []).length}</div></div>
      <div class="kpi-card"><div class="label">Total Paid Out</div><div class="value">${fmtINR(totalOut)}</div></div>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Payment #</th><th>Supplier</th><th>Linked Purchase</th><th>Mode</th><th class="num">Amount</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" class="invoice-empty">No supplier payments recorded yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openRecordPaymentOutModal(purchaseId = null) {
  const unpaidPurchases = (state.purchases || []).filter((p) => purchaseOutstanding(p) > 0);
  const selected = purchaseId ? unpaidPurchases.find((p) => Number(p.id) === Number(purchaseId)) : null;
  const purchaseOpts = [`<option value="">— On account (not linked) —</option>`, ...unpaidPurchases.map((p) => `<option value="${p.id}" ${selected && Number(selected.id) === Number(p.id) ? "selected" : ""}>${esc(p.purchase_number)} · ${esc(p.supplier_name)} (Due ${fmtINR(purchaseOutstanding(p))})</option>`)].join("");
  const today = new Date().toISOString().slice(0, 10);
  openModal("Record Payment Out", `<form onsubmit="submitPaymentOut(event)">
    <div class="form-grid">
      <div class="field"><label>Link Purchase Invoice (Optional)</label><select id="po-purchase" onchange="onSelectPaymentOutPurchase(this.value)">${purchaseOpts}</select></div>
      <div class="field"><label>Supplier Name *</label><input id="po-supplier" required value="${esc(selected?.supplier_name || "")}" /></div>
      <div class="field"><label>Amount Paid (₹) *</label><input id="po-amount" type="number" step="0.01" min="0.01" required value="${selected ? purchaseOutstanding(selected).toFixed(2) : ""}" /></div>
      <div class="field"><label>Payment Date</label><input id="po-date" type="date" value="${today}" /></div>
      <div class="field"><label>Payment Mode</label><select id="po-mode"><option>Bank Transfer</option><option>UPI</option><option>Cash</option><option>Cheque</option></select></div>
      <div class="field"><label>Reference / UTR #</label><input id="po-ref" /></div>
    </div>
    <div class="field"><label>Notes</label><input id="po-notes" /></div>
    <button class="btn btn-primary" type="submit">Save Payment Out</button>
  </form>`);
}

export function onSelectPaymentOutPurchase(pid) {
  const p = (state.purchases || []).find((x) => String(x.id) === String(pid));
  if (!p) return;
  const sup = document.getElementById("po-supplier");
  const amt = document.getElementById("po-amount");
  if (sup) sup.value = p.supplier_name;
  if (amt) amt.value = purchaseOutstanding(p).toFixed(2);
}

export async function submitPaymentOut(e) {
  e.preventDefault();
  try {
    const res = await api("/api/payments-out", {
      method: "POST",
      body: JSON.stringify({
        purchase_id: document.getElementById("po-purchase").value || null,
        supplier_name: document.getElementById("po-supplier").value,
        amount: parseFloat(document.getElementById("po-amount").value || 0),
        payment_date: document.getElementById("po-date").value,
        payment_mode: document.getElementById("po-mode").value,
        reference_no: document.getElementById("po-ref").value,
        notes: document.getElementById("po-notes").value,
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

export { draftPurchaseForm, draftPurchaseItems };
