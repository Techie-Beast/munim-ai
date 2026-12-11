/* Phase 3C POS Billing Counter: multi-hold tabs, barcode/catalog quick add, F-key workflows, & Save/Print */
import { api, closeModal, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";

const posTabs = [
  { label: "Billing Screen 1", items: [], customer_id: "", customer_name: "Cash Sale", customer_phone: "", discount_amount: 0, discount_mode: "AFTER_TAX", additional_charges: 0, amount_received: null, payment_mode: "Cash", search: "", category: "ALL" },
];
let activePosTab = 0;

function curPos() {
  return posTabs[activePosTab] || posTabs[0];
}

function getPosSettings() {
  try {
    return JSON.parse(state.settings?.pos_settings_json || "{}");
  } catch {
    return { fully_paid: true, round_off: true, hide_customer: false, hide_mrp: false, printer_type: "Thermal (3 Inch)" };
  }
}

function calcPosTotals(tab) {
  const s = getPosSettings();
  const netLines = tab.items.map((it) => ({
    net: Number(it.qty || 0) * Number(it.unit_price || 0) * (1 - Number(it.discount_pct || 0) / 100),
    gst: Number(it.gst_rate || 0),
  }));
  const sub = netLines.reduce((acc, l) => acc + l.net, 0);
  const disc = Math.max(0, Number(tab.discount_amount || 0));
  const effDisc = tab.discount_mode === "BEFORE_TAX" ? Math.min(sub, disc) : disc;
  const tax = netLines.reduce((acc, l) => {
    const base = tab.discount_mode === "BEFORE_TAX" && sub > 0 ? Math.max(0, l.net - effDisc * (l.net / sub)) : l.net;
    return acc + base * l.gst / 100;
  }, 0);
  const addl = Math.max(0, Number(tab.additional_charges || 0));
  const raw = Math.max(0, (tab.discount_mode === "BEFORE_TAX" ? (sub - effDisc) : sub) + tax + addl - (tab.discount_mode === "BEFORE_TAX" ? 0 : effDisc));
  const roundOff = s.round_off !== false ? Number((Math.round(raw) - raw).toFixed(2)) : 0;
  const total = Math.max(0, Number((raw + roundOff).toFixed(2)));
  return { sub, tax, disc: effDisc, addl, roundOff, total };
}

export function renderPosBilling() {
  const tab = curPos();
  const s = getPosSettings();
  const totals = calcPosTotals(tab);
  const q = (tab.search || "").trim().toLocaleLowerCase();
  const categories = [...new Set((state.products || []).map((p) => p.category).filter(Boolean))].sort();
  const catalog = (state.products || []).filter((p) => {
    const cOk = tab.category === "ALL" || p.category === tab.category;
    const tOk = !q || [p.sku, p.name, p.hsn_code, p.batch_no].join(" ").toLocaleLowerCase().includes(q);
    return cOk && tOk;
  });
  const partyOpts = [`<option value="">Cash Sale (Walk-in)</option>`, ...(state.customers || []).map((c) => `<option value="${c.id}" ${String(tab.customer_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`)].join("");
  const recVal = tab.amount_received !== null ? Number(tab.amount_received) : (s.fully_paid !== false ? totals.total : 0);

  const cartRows = tab.items.map((it, i) => `
    <tr>
      <td><strong>${i + 1}. ${esc(it.item_name)}</strong><br><small class="muted">${esc(it.sku)}${s.hide_mrp ? "" : ` · SP ${fmtINR(it.unit_price)}`}</small></td>
      <td><input type="number" class="pos-rate-input" step="0.01" min="0" value="${it.unit_price}" onchange="posUpdateItem(${i}, 'unit_price', this.value)" /></td>
      <td><input type="number" class="pos-disc-input" step="0.5" min="0" max="100" value="${it.discount_pct || 0}" onchange="posUpdateItem(${i}, 'discount_pct', this.value)" /></td>
      <td>
        <div class="pos-qty-wrap">
          <button type="button" class="btn btn-sm btn-outline pos-qty-btn" onclick="posUpdateItem(${i}, 'qty', ${Math.max(1, it.qty - 1)})">−</button>
          <input type="number" class="pos-qty-input" min="1" value="${it.qty}" onchange="posUpdateItem(${i}, 'qty', this.value)" />
          <button type="button" class="btn btn-sm btn-outline pos-qty-btn" onclick="posUpdateItem(${i}, 'qty', ${it.qty + 1})">+</button>
        </div>
      </td>
      <td class="num" style="white-space:nowrap;"><strong>${fmtINR(it.qty * it.unit_price * (1 - (it.discount_pct || 0) / 100) * (1 + (it.gst_rate || 0) / 100))}</strong></td>
      <td><button type="button" class="icon-action" onclick="posRemoveItem(${i})">×</button></td>
    </tr>`).join("");

  return `
    <div class="topbar">
      <div>
        <h2>POS Counter Billing</h2>
        <small class="muted">Printer: ${esc(s.printer_type || "Thermal (3 Inch)")} · Multi-screen hold queue ready</small>
      </div>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="openPosSettingsModal()">⚙ POS Settings [Ctrl+S]</button>
        <button class="btn btn-sm btn-outline" onclick="switchTab('bills')">Sales Invoices</button>
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="tabs" style="align-items:center;">
      ${posTabs.map((pt, idx) => `<button class="tab-btn ${idx === activePosTab ? "active" : ""}" onclick="posSwitchTab(${idx})">${esc(pt.label)} (${pt.items.length})</button>`).join("")}
      <button type="button" class="btn btn-sm btn-outline" onclick="posAddHoldTab()">+ Hold &amp; New Tab</button>
    </div>
    <div class="dash-split">
      <div class="card">
        <div class="invoice-toolbar">
          <label class="invoice-search"><span aria-hidden="true">⌕</span><input id="pos-search-input" type="search" placeholder="Scan barcode or search item / SKU..." value="${esc(tab.search)}" oninput="posSetSearch(this.value)" /></label>
          <select class="invoice-filter" onchange="posSetCategory(this.value)">
            <option value="ALL">All Categories</option>
            ${categories.map((c) => `<option value="${esc(c)}" ${tab.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
          <button type="button" class="btn btn-sm btn-outline" style="color:#dc2626;" onclick="posClearCart()">Clear Cart</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-bottom:14px;max-height:220px;overflow-y:auto;">
          ${catalog.slice(0, 24).map((p) => `
            <div class="btn btn-outline" style="flex-direction:column;align-items:flex-start;gap:2px;padding:8px 10px;text-align:left;cursor:pointer;" onclick="posAddProduct(${p.id})">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;width:100%;gap:4px;">
                <strong style="font-size:12px;">${esc(p.name)}</strong>
                ${p.item_type !== "SERVICE" ? `<button type="button" class="btn btn-sm btn-outline" style="padding:1px 5px;font-size:10px;flex-shrink:0;" onclick="event.stopPropagation();openPosQuickStock(${p.id})">+ Stock</button>` : ""}
              </div>
              <small style="color:${p.item_type !== "SERVICE" && Number(p.available_qty || 0) <= 0 ? "#dc2626" : "#64748b"};">${esc(p.sku)} · ${p.item_type === "SERVICE" ? "Service" : `${p.available_qty} avail`}</small>
              <span style="color:#4f46e5;font-weight:700;font-size:12.5px;">${fmtINR(p.b2c_price || p.b2b_price)}</span>
            </div>`).join("") || `<p class="muted">No items match.</p>`}
        </div>
        <div class="table-wrap">
          <table class="pos-cart-table">
            <thead><tr><th>Item</th><th>Rate</th><th>Disc%</th><th>Qty</th><th class="num">Amount</th><th></th></tr></thead>
            <tbody>${cartRows || `<tr><td colspan="6" class="invoice-empty">Tap any item above or scan a SKU to start billing.</td></tr>`}</tbody>
          </table>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Counter Summary</h3><span class="list-count-pill">${tab.items.length} Items</span></div>
        ${!s.hide_customer ? `
          <div class="field"><label>Customer</label><select onchange="posSelectParty(this.value)">${partyOpts}</select></div>
          <div class="form-grid">
            <div class="field"><label>Customer Name</label><input value="${esc(tab.customer_name)}" oninput="posUpdateField('customer_name', this.value)" /></div>
            <div class="field"><label>Mobile</label><input value="${esc(tab.customer_phone)}" oninput="posUpdateField('customer_phone', this.value)" /></div>
          </div>` : ""}
        <div class="invoice-cost-block" style="margin:8px 0;">
          <div class="invoice-cost-sub">
            <span class="muted" style="font-size:11px;font-weight:600;">Discount</span>
            <span class="tax-mode-pill">
              <button type="button" class="${tab.discount_mode === "BEFORE_TAX" ? "active" : ""}" onclick="posUpdateField('discount_mode', 'BEFORE_TAX', true)">Before Tax</button>
              <button type="button" class="${tab.discount_mode !== "BEFORE_TAX" ? "active" : ""}" onclick="posUpdateField('discount_mode', 'AFTER_TAX', true)">After Tax</button>
            </span>
          </div>
          <div class="invoice-cost-fields">
            <label><span>Discount</span><span>₹</span><input type="number" min="0" step="0.01" value="${tab.discount_amount || 0}" onchange="posUpdateField('discount_amount', Number(this.value||0), true)" /></label>
            <label><span>Additional Charge</span><span>₹</span><input type="number" min="0" step="0.01" value="${tab.additional_charges || 0}" onchange="posUpdateField('additional_charges', Number(this.value||0), true)" /></label>
          </div>
        </div>
        <div class="invoice-total-row"><span>Sub Total</span><strong>${fmtINR(totals.sub)}</strong></div>
        <div class="invoice-total-row"><span>Tax</span><strong>${fmtINR(totals.tax)}</strong></div>
        <div class="invoice-total-row"><span>Round Off</span><strong>${fmtINR(totals.roundOff)}</strong></div>
        <div class="invoice-total-row invoice-grand-row"><span>Total Amount</span><strong>${fmtINR(totals.total)}</strong></div>
        <div class="field" style="margin-top:8px;">
          <label>Received Amount (₹)</label>
          <div class="invoice-payment-row">
            <span>₹</span>
            <input type="number" min="0" step="0.01" value="${recVal}" onchange="posUpdateField('amount_received', Number(this.value||0), true)" />
            <select onchange="posUpdateField('payment_mode', this.value)">
              ${["Cash", "UPI", "Card", "Bank Transfer", "Cheque"].map((m) => `<option ${tab.payment_mode === m ? "selected" : ""}>${m}</option>`).join("")}
            </select>
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;">
          <button type="button" class="btn btn-outline" onclick="submitPosBill(false)" ${!tab.items.length ? "disabled" : ""}>Save Bill</button>
          <button type="button" class="btn btn-primary" onclick="submitPosBill(true)" ${!tab.items.length ? "disabled" : ""}>Save &amp; Print</button>
        </div>
      </div>
    </div>`;
}

export function posSwitchTab(idx) { activePosTab = idx; triggerRender(); }
export function posAddHoldTab() {
  posTabs.push({ label: `Billing Screen ${posTabs.length + 1}`, items: [], customer_id: "", customer_name: "Cash Sale", customer_phone: "", discount_amount: 0, discount_mode: "AFTER_TAX", additional_charges: 0, amount_received: null, payment_mode: "Cash", search: "", category: "ALL" });
  activePosTab = posTabs.length - 1;
  triggerRender();
}
export function posSetSearch(val) { curPos().search = val; triggerRender(); }
export function posSetCategory(val) { curPos().category = val; triggerRender(); }
export function posClearCart() { curPos().items = []; triggerRender(); }
export function posUpdateField(k, v, rerender = false) { curPos()[k] = v; if (rerender) triggerRender(); }
export function posSelectParty(cid) {
  const c = (state.customers || []).find((x) => String(x.id) === String(cid));
  curPos().customer_id = c ? String(c.id) : "";
  curPos().customer_name = c ? (c.company_name || c.name) : "Cash Sale";
  curPos().customer_phone = c?.phone || "";
  triggerRender();
}
export function posAddProduct(pid) {
  const p = (state.products || []).find((x) => Number(x.id) === Number(pid));
  if (!p) return;
  const ex = curPos().items.find((x) => Number(x.product_id) === Number(p.id));
  if (ex) ex.qty += 1;
  else {
    curPos().items.push({ product_id: p.id, sku: p.sku, item_name: p.name, hsn_code: p.hsn_code, unit: p.unit, qty: 1, unit_price: Number(p.b2c_price || p.b2b_price || 0), discount_pct: 0, gst_rate: Number(p.gst_rate || 0) });
    if (p.item_type !== "SERVICE" && Number(p.available_qty || 0) <= 0) {
      toast(`${p.name} added (stock: ${p.available_qty} — will deduct into negative)`);
    }
  }
  triggerRender();
}

export function openPosQuickStock(pid) {
  const p = (state.products || []).find((x) => Number(x.id) === Number(pid));
  if (!p) return;
  openModal(`Add Stock — ${p.name}`, `
    <form onsubmit="submitPosQuickStock(event, ${p.id})">
      <p class="muted" style="margin-top:0;">Current Stock: <strong>${p.stock_qty} ${esc(p.unit || "")}</strong> (Available: <strong>${p.available_qty}</strong>)</p>
      <div class="form-grid">
        <div class="field"><label>Quantity to Add (+)</label><input id="pos-qs-qty" type="number" min="1" required value="10" /></div>
        <div class="field"><label>Note</label><input id="pos-qs-note" value="Procured / added at POS counter" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">Add Stock</button>
      </div>
    </form>`);
}

export async function submitPosQuickStock(e, pid) {
  e.preventDefault();
  try {
    const qty = parseInt(document.getElementById("pos-qs-qty")?.value || 0, 10);
    const note = (document.getElementById("pos-qs-note")?.value || "").trim();
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ mode: "ADD", qty, note }) });
    closeModal();
    toast(`Added +${qty} units`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
export function posUpdateItem(idx, key, val) {
  const it = curPos().items[idx];
  if (!it) return;
  it[key] = key === "qty" ? Math.max(1, parseInt(val || 1, 10)) : Number(val || 0);
  triggerRender();
}
export function posRemoveItem(idx) { curPos().items.splice(idx, 1); triggerRender(); }

export function openPosSettingsModal() {
  const s = getPosSettings();
  openModal("POS Counter Settings", `
    <form onsubmit="savePosSettings(event)">
      <div class="field"><label>Printer Type</label><select id="pos-set-printer">${["A4 Printer", "Thermal (2 Inch)", "Thermal (3 Inch)"].map((p) => `<option ${s.printer_type === p ? "selected" : ""}>${p}</option>`).join("")}</select></div>
      <div style="display:grid;gap:8px;margin:10px 0;">
        <label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="pos-set-paid" ${s.fully_paid !== false ? "checked" : ""} /> Default Bills as Fully Paid</label>
        <label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="pos-set-round" ${s.round_off !== false ? "checked" : ""} /> Auto Round Off Counter Bills</label>
        <label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="pos-set-hidecust" ${s.hide_customer ? "checked" : ""} /> Hide Customer Information Fields</label>
        <label style="display:flex;gap:8px;align-items:center;"><input type="checkbox" id="pos-set-hidemrp" ${s.hide_mrp ? "checked" : ""} /> Hide SP / MRP Column</label>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">Save POS Settings</button>
      </div>
    </form>`);
}

export async function savePosSettings(e) {
  e.preventDefault();
  const cfg = {
    printer_type: document.getElementById("pos-set-printer").value,
    fully_paid: document.getElementById("pos-set-paid").checked,
    round_off: document.getElementById("pos-set-round").checked,
    hide_customer: document.getElementById("pos-set-hidecust").checked,
    hide_mrp: document.getElementById("pos-set-hidemrp").checked,
  };
  await api("/api/settings", { method: "POST", body: JSON.stringify({ pos_settings_json: JSON.stringify(cfg) }) });
  state.settings.pos_settings_json = JSON.stringify(cfg);
  closeModal();
  toast("POS settings saved!");
  triggerRender();
}

export async function submitPosBill(shouldPrint = false) {
  const tab = curPos();
  if (!tab.items.length) return;
  const s = getPosSettings();
  const totals = calcPosTotals(tab);
  const rec = tab.amount_received !== null ? Number(tab.amount_received) : (s.fully_paid !== false ? totals.total : 0);
  const today = new Date().toISOString().slice(0, 10);
  try {
    const res = await api("/api/bills", {
      method: "POST",
      body: JSON.stringify({
        bill_type: "B2C",
        customer_id: tab.customer_id || null,
        customer_name: tab.customer_name || "Cash Sale",
        customer_phone: tab.customer_phone || "",
        bill_date: today,
        discount_mode: tab.discount_mode,
        discount_amount: totals.disc,
        additional_charges: totals.addl,
        round_off: totals.roundOff,
        amount_received: Math.min(totals.total, Math.max(0, rec)),
        payment_status: rec >= totals.total && totals.total > 0 ? "PAID" : rec > 0 ? "PARTIAL" : "UNPAID",
        payment_mode: tab.payment_mode || "Cash",
        items: tab.items,
      }),
    });
    toast(`POS Bill ${res.bill_number} saved!`);
    tab.items = [];
    tab.discount_amount = 0;
    tab.additional_charges = 0;
    tab.amount_received = null;
    await triggerLoadAll();
    if (shouldPrint) window.location.hash = `#/view/bill/${res.public_token}`;
    else triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
