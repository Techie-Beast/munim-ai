/* Phase 3B Purchase Suite: Purchase Return, Debit Note, and Purchase Order (+30d Valid Till & PO-to-Purchase conversion) */
import { api, closeModal, copyLink, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, resetDraftObject, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";

const PVOUCHER_CFG = {
  PURCHASE_RETURN: {
    title: "Purchase Returns",
    singular: "Purchase Return",
    endpoint: "/api/purchase-returns",
    supportsLink: true,
    supportsConvert: false,
    supportsValidity: false,
    emptyHint: "Return goods to suppliers and automatically deduct physical inventory.",
  },
  DEBIT_NOTE: {
    title: "Debit Notes",
    singular: "Debit Note",
    endpoint: "/api/debit-notes",
    supportsLink: true,
    supportsConvert: false,
    supportsValidity: false,
    emptyHint: "Issue supplier Debit Notes linked to Purchase Invoices or standalone.",
  },
  PURCHASE_ORDER: {
    title: "Purchase Orders",
    singular: "Purchase Order",
    endpoint: "/api/purchase-orders",
    supportsLink: false,
    supportsConvert: true,
    supportsValidity: true,
    emptyHint: "Raise Purchase Orders with Valid Till dates and convert to Purchase Invoices on receipt.",
  },
};

export const pvDraft = {};
let pvItems = [];
let editingPvId = null;

function todayIso() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}

function addDaysIso(dateStr, days) {
  const dt = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return "";
  dt.setDate(dt.getDate() + Number(days || 0));
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

export function renderPurchaseVoucherRegister(vtype) {
  const cfg = PVOUCHER_CFG[vtype] || PVOUCHER_CFG.PURCHASE_ORDER;
  const canEdit = hasPerm("purchases");
  const all = (state.purchaseVouchers || []).filter((v) => v.voucher_type === vtype);
  const q = (state.purchaseVoucherSearch || "").trim().toLocaleLowerCase();
  const pvPeriod = state.pvPeriod || "ALL";
  const statusFilter = cfg.supportsConvert ? (state.purchaseVoucherFilter || "OPEN") : "ALL";
  const filtered = all.filter((v) => {
    const dtOk = dateMatchesPeriod(v.voucher_date, pvPeriod);
    const stOk = statusFilter === "ALL" || String(v.status || "OPEN").toUpperCase() === statusFilter;
    const textOk = !q || [v.voucher_number, v.supplier_name, v.linked_purchase_number].join(" ").toLocaleLowerCase().includes(q);
    return dtOk && stOk && textOk;
  });

  const rows = filtered.map((v) => {
    const st = String(v.status || "OPEN").toUpperCase();
    const stBadge = st === "CONVERTED" ? "badge-paid" : st === "CLOSED" ? "badge-unpaid" : "badge-sent";
    return `<tr>
      <td>${esc(formatBillDate(v.voucher_date))}</td>
      <td><strong>${esc(v.voucher_number)}</strong></td>
      <td>${esc(v.supplier_name)}${v.supplier_gstin ? `<br><small class="muted">${esc(v.supplier_gstin)}</small>` : ""}</td>
      ${cfg.supportsValidity ? `<td>${esc(v.valid_until ? formatBillDate(v.valid_until) : "—")}</td>` : `<td>${esc(v.linked_purchase_number || "Standalone")}</td>`}
      <td class="num"><strong>${fmtINR(v.grand_total)}</strong></td>
      <td><span class="badge ${stBadge}">${esc(st)}</span></td>
      <td style="display:flex;gap:5px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/pvoucher/${esc(v.public_token)}'">View/Print</button>
        <button class="btn btn-sm btn-outline" onclick="copyLink('pvoucher','${esc(v.public_token)}')">Copy</button>
        ${canEdit ? `<button class="btn btn-sm btn-outline" onclick="openEditPurchaseVoucherModal('${vtype}', ${v.id})">Edit</button>` : ""}
        ${canEdit && cfg.supportsConvert && st === "OPEN" ? `<button class="btn btn-sm btn-primary" onclick="convertPurchaseOrder(${v.id})">Convert to Purchase</button><button class="btn btn-sm btn-outline" onclick="setPurchaseOrderStatus(${v.id}, 'CLOSED')">Close</button>` : ""}
        ${canEdit ? `<button class="btn btn-sm btn-danger" onclick="deletePurchaseVoucher('${vtype}', ${v.id})">Delete</button>` : ""}
      </td>
    </tr>`;
  }).join("");

  return `
    <div class="topbar">
      <h2>${esc(cfg.title)} (${all.length})</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('purchases')">Purchase Invoices</button>
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search number, supplier..." value="${esc(state.purchaseVoucherSearch || "")}" oninput="state.purchaseVoucherSearch=this.value;triggerRender()" /></label>
      ${renderPeriodSelectHTML(pvPeriod, "state.pvPeriod=this.value;triggerRender()", `${cfg.singular} date range`)}
      ${cfg.supportsConvert ? `<select class="invoice-filter" onchange="state.purchaseVoucherFilter=this.value;triggerRender()">
        <option value="OPEN" ${statusFilter === "OPEN" ? "selected" : ""}>Show Open Orders</option>
        <option value="ALL" ${statusFilter === "ALL" ? "selected" : ""}>Show All Orders</option>
        <option value="CONVERTED" ${statusFilter === "CONVERTED" ? "selected" : ""}>Converted</option>
        <option value="CLOSED" ${statusFilter === "CLOSED" ? "selected" : ""}>Closed</option>
      </select>` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${all.length}</span>
      ${canEdit ? `<button class="btn btn-primary" onclick="openCreatePurchaseVoucherModal('${vtype}')">+ Create ${esc(cfg.singular)}</button>` : ""}
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>${esc(cfg.singular)} #</th><th>Supplier</th><th>${cfg.supportsValidity ? "Valid Till" : "Purchase #"}</th><th class="num">Amount</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="invoice-empty">${esc(cfg.emptyHint)}</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openDebitNoteForPurchase(purchaseId) {
  const p = (state.purchases || []).find((x) => Number(x.id) === Number(purchaseId));
  openCreatePurchaseVoucherModal("DEBIT_NOTE", p || null);
}

export function openCreatePurchaseVoucherModal(vtype, prefillPurchase = null) {
  editingPvId = null;
  const t = todayIso();
  resetDraftObject(pvDraft, {
    voucher_type: vtype,
    supplier_id: prefillPurchase?.supplier_id ? String(prefillPurchase.supplier_id) : "",
    supplier_name: prefillPurchase?.supplier_name || "",
    supplier_phone: prefillPurchase?.supplier_phone || "",
    supplier_address: prefillPurchase?.supplier_address || "",
    supplier_gstin: prefillPurchase?.supplier_gstin || "",
    supplier_state: prefillPurchase?.supplier_state || state.settings.business_state || "Haryana",
    voucher_date: t,
    validity_days: 30,
    valid_until: vtype === "PURCHASE_ORDER" ? addDaysIso(t, 30) : "",
    linked_purchase_id: prefillPurchase ? String(prefillPurchase.id) : "",
    linked_purchase_number: prefillPurchase ? prefillPurchase.purchase_number : "",
    discount_mode: "AFTER_TAX",
    discount_amount: 0,
    additional_charges: 0,
    additional_charge_gst_rate: 0,
    auto_round_off: false,
    notes: "",
  });
  pvItems = prefillPurchase
    ? (prefillPurchase.items || []).map((it) => ({
        product_id: it.product_id || "",
        sku: it.sku || "",
        item_name: it.item_name || "",
        hsn_code: it.hsn_code || "",
        unit: it.unit || "Unit",
        qty: Number(it.qty || 1),
        unit_price: Number(it.unit_price || 0),
        discount_pct: Number(it.discount_pct || 0),
        gst_rate: Number(it.gst_rate || 0),
      }))
    : [];
  renderPurchaseVoucherComposer();
}

export function openEditPurchaseVoucherModal(vtype, id) {
  const v = (state.purchaseVouchers || []).find((x) => Number(x.id) === Number(id) && x.voucher_type === vtype);
  if (!v) return;
  editingPvId = Number(id);
  resetDraftObject(pvDraft, {
    voucher_type: vtype,
    supplier_id: v.supplier_id ? String(v.supplier_id) : "",
    supplier_name: v.supplier_name || "",
    supplier_phone: v.supplier_phone || "",
    supplier_address: v.supplier_address || "",
    supplier_gstin: v.supplier_gstin || "",
    supplier_state: v.supplier_state || state.settings.business_state || "Haryana",
    voucher_date: v.voucher_date || todayIso(),
    validity_days: Number(v.validity_days || 30),
    valid_until: v.valid_until || "",
    linked_purchase_id: v.linked_purchase_id ? String(v.linked_purchase_id) : "",
    linked_purchase_number: v.linked_purchase_number || "",
    discount_mode: v.discount_mode || "AFTER_TAX",
    discount_amount: Number(v.discount_amount || 0),
    additional_charges: Number(v.additional_charges || 0),
    additional_charge_gst_rate: Number(v.additional_charge_gst_rate || 0),
    auto_round_off: false,
    notes: v.notes || "",
  });
  pvItems = (v.items || []).map((it) => ({ ...it }));
  renderPurchaseVoucherComposer();
}

export function selectPvSupplier(val) {
  const c = (state.customers || []).find((x) => String(x.id) === String(val));
  if (c) {
    pvDraft.supplier_id = String(c.id);
    pvDraft.supplier_name = c.company_name || c.name;
    pvDraft.supplier_phone = c.phone || "";
    pvDraft.supplier_address = c.address || "";
    pvDraft.supplier_gstin = c.gstin || "";
    pvDraft.supplier_state = c.state || state.settings.business_state || "Haryana";
  } else {
    pvDraft.supplier_id = "";
    pvDraft.supplier_name = val;
  }
  renderPurchaseVoucherComposer();
}

export function linkPvToPurchase(pid) {
  if (!pid) return;
  const p = (state.purchases || []).find((x) => String(x.id) === String(pid));
  if (!p) return;
  pvDraft.linked_purchase_id = String(p.id);
  pvDraft.linked_purchase_number = p.purchase_number;
  pvDraft.supplier_id = p.supplier_id ? String(p.supplier_id) : pvDraft.supplier_id;
  pvDraft.supplier_name = p.supplier_name;
  pvDraft.supplier_phone = p.supplier_phone || "";
  pvDraft.supplier_address = p.supplier_address || "";
  pvDraft.supplier_gstin = p.supplier_gstin || "";
  pvDraft.supplier_state = p.supplier_state || state.settings.business_state || "Haryana";
  pvItems = (p.items || []).map((it) => ({
    product_id: it.product_id || "",
    sku: it.sku || "",
    item_name: it.item_name || "",
    hsn_code: it.hsn_code || "",
    unit: it.unit || "Unit",
    qty: Number(it.qty || 1),
    unit_price: Number(it.unit_price || 0),
    discount_pct: Number(it.discount_pct || 0),
    gst_rate: Number(it.gst_rate || 0),
  }));
  renderPurchaseVoucherComposer();
}

export function unlinkPvPurchase() {
  if (!window.confirm("Clearing linked Purchase Invoice will reset line items. Continue?")) return;
  pvDraft.linked_purchase_id = "";
  pvDraft.linked_purchase_number = "";
  pvItems = [];
  renderPurchaseVoucherComposer();
}

export function addPvCatalogItem(productId) {
  const p = (state.products || []).find((x) => String(x.id) === String(productId));
  if (!p) return;
  pvItems.push({
    product_id: p.id,
    sku: p.sku,
    item_name: p.name,
    hsn_code: p.hsn_code || "",
    unit: p.unit || "Unit",
    qty: 1,
    unit_price: Number(p.purchase_price || p.b2b_price || p.b2c_price || 0),
    discount_pct: 0,
    gst_rate: Number(p.gst_rate || 0),
  });
  renderPurchaseVoucherComposer();
}

function getPvTotals() {
  const lines = pvItems.map((it) => {
    const net = Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_pct || 0) / 100);
    return { net, gstRate: Number(it.gst_rate || 0) };
  });
  const subtotal = lines.reduce((s, l) => s + l.net, 0);
  const disc = Math.max(0, Number(pvDraft.discount_amount || 0));
  const effDisc = pvDraft.discount_mode === "BEFORE_TAX" ? Math.min(subtotal, disc) : disc;
  let tax = lines.reduce((s, l) => {
    const taxable = pvDraft.discount_mode === "BEFORE_TAX" && subtotal > 0 ? Math.max(0, l.net - effDisc * (l.net / subtotal)) : l.net;
    return s + taxable * l.gstRate / 100;
  }, 0);
  const addl = Math.max(0, Number(pvDraft.additional_charges || 0));
  tax += addl * Math.max(0, Number(pvDraft.additional_charge_gst_rate || 0)) / 100;
  const raw = Math.max(0, subtotal + tax + addl - effDisc);
  const ro = pvDraft.auto_round_off ? Number((Math.round(raw) - raw).toFixed(2)) : 0;
  return { subtotal, tax, roundOff: ro, total: Math.max(0, Number((raw + ro).toFixed(2))) };
}

export function renderPurchaseVoucherComposer() {
  const cfg = PVOUCHER_CFG[pvDraft.voucher_type] || PVOUCHER_CFG.PURCHASE_ORDER;
  const locked = Boolean(pvDraft.linked_purchase_id);
  const totals = getPvTotals();
  const hasSup = Boolean(String(pvDraft.supplier_name || "").trim());
  const supOpts = (state.customers || [])
    .slice()
    .sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name))
    .map((c) => `<option value="${c.id}" ${String(pvDraft.supplier_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`)
    .join("");
  const matchingPurchases = (state.purchases || []).filter((p) => !hasSup || String(p.supplier_name || "").toLocaleLowerCase() === pvDraft.supplier_name.toLocaleLowerCase());
  const purchaseOpts = [`<option value="">— Search supplier purchase invoices —</option>`, ...matchingPurchases.map((p) => `<option value="${p.id}" ${String(pvDraft.linked_purchase_id) === String(p.id) ? "selected" : ""}>${esc(p.purchase_number)} · ${esc(formatBillDate(p.purchase_date))} (${fmtINR(p.grand_total)})</option>`)].join("");
  const prodOpts = [`<option value="">+ Add Catalog Item...</option>`, ...(state.products || []).map((p) => `<option value="${p.id}">${esc(p.sku)} — ${esc(p.name)} (${fmtINR(p.purchase_price || p.b2b_price || p.b2c_price)})</option>`)].join("");

  const itemRows = pvItems.map((it, idx) => {
    const net = Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_pct || 0) / 100);
    const lt = net * (1 + Number(it.gst_rate || 0) / 100);
    return `<tr>
      <td>${idx + 1}</td>
      <td><strong>${esc(it.item_name)}</strong>${it.sku ? `<br><small class="muted">${esc(it.sku)}</small>` : ""}</td>
      <td><input type="number" min="1" value="${Number(it.qty || 1)}" style="width:65px;" onchange="updatePvItem(${idx}, 'qty', this.value)" /></td>
      <td><input type="number" min="0" step="0.01" value="${Number(it.unit_price || 0)}" style="width:90px;" onchange="updatePvItem(${idx}, 'unit_price', this.value)" /></td>
      <td><input type="number" min="0" max="100" step="0.5" value="${Number(it.discount_pct || 0)}" style="width:60px;" onchange="updatePvItem(${idx}, 'discount_pct', this.value)" /></td>
      <td><input type="number" min="0" max="28" step="0.5" value="${Number(it.gst_rate || 0)}" style="width:60px;" onchange="updatePvItem(${idx}, 'gst_rate', this.value)" /></td>
      <td class="num">${fmtINR(lt)}</td>
      <td><button type="button" class="icon-action" onclick="removePvItem(${idx})">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="8" class="invoice-empty">${locked ? "No items in linked purchase invoice." : "Add items from catalog or link an existing Purchase Invoice."}</td></tr>`;

  openModal(`${editingPvId ? "Edit" : "Create"} ${cfg.singular}`, `<form onsubmit="submitPurchaseVoucher(event)">
    <div class="form-grid">
      <div class="field"><label>Select Supplier</label><select onchange="selectPvSupplier(this.value)"><option value="">— Select Party —</option>${supOpts}</select></div>
      <div class="field"><label>Supplier Name *</label><input required value="${esc(pvDraft.supplier_name)}" oninput="pvDraft.supplier_name=this.value" /></div>
      <div class="field"><label>Date</label><input type="date" value="${esc(pvDraft.voucher_date)}" onchange="pvDraft.voucher_date=this.value" /></div>
      ${cfg.supportsValidity ? `<div class="field"><label>Valid Till (Default +30 Days)</label><input type="date" value="${esc(pvDraft.valid_until)}" onchange="pvDraft.valid_until=this.value" /></div>` : `<div class="field"><label>Supplier GSTIN</label><input value="${esc(pvDraft.supplier_gstin)}" oninput="pvDraft.supplier_gstin=this.value" /></div>`}
    </div>
    ${cfg.supportsLink ? `<div class="link-inv-box">
      <div style="flex:1;min-width:220px;">
        <strong>Link to Purchase Invoice</strong> ${locked ? `<span class="badge badge-paid">${esc(pvDraft.linked_purchase_number)}</span>` : `<small class="muted">${hasSup ? "(select to auto-fill items)" : "(select Supplier first)"}</small>`}
        <select ${!hasSup || locked ? "disabled" : ""} style="margin-top:4px;" onchange="linkPvToPurchase(this.value)">${purchaseOpts}</select>
      </div>
      ${locked ? `<button type="button" class="btn btn-sm btn-outline" onclick="unlinkPvPurchase()">✕ Clear Link</button>` : ""}
    </div>` : ""}
    <div style="display:flex;justify-content:space-between;align-items:center;margin:10px 0 6px;gap:8px;flex-wrap:wrap;">
      <strong>Line Items (${pvItems.length})</strong>
      ${locked ? `<span class="muted" style="font-size:12px;">Items synced from ${esc(pvDraft.linked_purchase_number)}</span>` : `<select style="max-width:260px;" onchange="if(this.value){addPvCatalogItem(this.value);this.value='';}">${prodOpts}</select>`}
    </div>
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Item</th><th>Qty</th><th>Rate ₹</th><th>Disc %</th><th>Tax %</th><th class="num">Total</th><th></th></tr></thead><tbody>${itemRows}</tbody></table></div>
    <div class="form-grid" style="margin-top:10px;">
      <div class="field"><label>Additional Charges ₹ <select style="width:auto;padding:1px 4px;font-size:11px;" onchange="pvDraft.additional_charge_gst_rate=Number(this.value||0);renderPurchaseVoucherComposer()">${[0, 5, 12, 18, 28].map((r) => `<option value="${r}" ${Number(pvDraft.additional_charge_gst_rate || 0) === r ? "selected" : ""}>GST ${r}%</option>`).join("")}</select></label><input type="number" min="0" step="0.01" value="${Number(pvDraft.additional_charges || 0)}" onchange="pvDraft.additional_charges=Number(this.value||0);renderPurchaseVoucherComposer()" /></div>
      <div class="field"><label>Discount ₹ <span class="tax-mode-pill" style="margin-left:4px;"><button type="button" class="${pvDraft.discount_mode === "BEFORE_TAX" ? "active" : ""}" onclick="pvDraft.discount_mode='BEFORE_TAX';renderPurchaseVoucherComposer()">Before Tax</button><button type="button" class="${pvDraft.discount_mode !== "BEFORE_TAX" ? "active" : ""}" onclick="pvDraft.discount_mode='AFTER_TAX';renderPurchaseVoucherComposer()">After Tax</button></span></label><input type="number" min="0" step="0.01" value="${Number(pvDraft.discount_amount || 0)}" onchange="pvDraft.discount_amount=Number(this.value||0);renderPurchaseVoucherComposer()" /></div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;background:#f8fafc;border-radius:7px;margin-top:8px;">
      <label style="font-size:12.5px;"><input type="checkbox" ${pvDraft.auto_round_off ? "checked" : ""} onchange="pvDraft.auto_round_off=this.checked;renderPurchaseVoucherComposer()" /> Auto Round Off</label>
      <div><span class="muted">Tax ${fmtINR(totals.tax)} · </span><strong>Grand Total: ${fmtINR(totals.total)}</strong></div>
    </div>
    <div class="field" style="margin-top:8px;"><label>Notes</label><input value="${esc(pvDraft.notes)}" oninput="pvDraft.notes=this.value" /></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
      <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
      <button class="btn btn-primary" type="submit" ${!hasSup || !pvItems.length ? "disabled" : ""}>${editingPvId ? "Update" : "Save"} ${esc(cfg.singular)}</button>
    </div>
  </form>`);
}

export function updatePvItem(idx, key, val) {
  const it = pvItems[idx];
  if (!it) return;
  it[key] = key === "qty" ? Math.max(1, parseInt(val || 1, 10)) : Number(val || 0);
  renderPurchaseVoucherComposer();
}

export function removePvItem(idx) {
  pvItems.splice(idx, 1);
  renderPurchaseVoucherComposer();
}

export async function submitPurchaseVoucher(e) {
  e.preventDefault();
  const cfg = PVOUCHER_CFG[pvDraft.voucher_type];
  try {
    const totals = getPvTotals();
    const payload = { ...pvDraft, round_off: totals.roundOff, items: pvItems };
    const url = editingPvId ? `${cfg.endpoint}/${editingPvId}` : cfg.endpoint;
    const res = await api(url, { method: editingPvId ? "PUT" : "POST", body: JSON.stringify(payload) });
    closeModal();
    toast(`${cfg.singular} ${res.voucher_number} saved!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function convertPurchaseOrder(id) {
  try {
    const res = await api(`/api/purchase-orders/${id}/convert`, { method: "POST", body: JSON.stringify({}) });
    toast(`Converted to Purchase Invoice ${res.purchase_number}! Stock updated.`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function setPurchaseOrderStatus(id, status) {
  try {
    await api(`/api/purchase-orders/${id}/status`, { method: "POST", body: JSON.stringify({ status }) });
    toast(`Purchase Order marked ${status}`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deletePurchaseVoucher(vtype, id) {
  const cfg = PVOUCHER_CFG[vtype];
  if (!window.confirm(`Delete this ${cfg.singular}?`)) return;
  try {
    await api(`${cfg.endpoint}/${id}`, { method: "DELETE" });
    toast(`${cfg.singular} deleted.`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
