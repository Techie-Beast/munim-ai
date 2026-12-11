/* Inventory, Product/Service Composer, Stock Adjust Calculation, Item Detail Workspace, and Client Order Queue */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";
import { draftBillItems, renderCreateBillModal } from "./sales.js";

const GST_SLABS = [
  ["0", "None / Exempted / 0%"],
  ["0.1", "GST @ 0.1%"],
  ["0.25", "GST @ 0.25%"],
  ["1.5", "GST @ 1.5%"],
  ["3", "GST @ 3%"],
  ["5", "GST @ 5%"],
  ["6", "GST @ 6%"],
  ["12", "GST @ 12%"],
  ["18", "GST @ 18%"],
  ["28", "GST @ 28%"],
];

function isExpiringSoon(p) {
  if (!p.expiry_date) return false;
  const dt = new Date(`${p.expiry_date}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return false;
  const diffDays = (dt.getTime() - Date.now()) / 86400000;
  return diffDays >= 0 && diffDays <= 30;
}

export function renderInventory() {
  const products = state.products || [];
  if (state.inventorySelectedId) {
    const selected = products.find((p) => Number(p.id) === Number(state.inventorySelectedId));
    if (selected) return renderItemDetailWorkspace(products, selected);
    state.inventorySelectedId = null;
  }

  const q = (state.inventorySearch || "").trim().toLocaleLowerCase();
  const catFilter = state.inventoryCategory || "ALL";
  const typeFilter = state.invTypeFilter || "ALL";
  const lowOnly = Boolean(state.inventoryLowStockOnly) || state.invFilterMode === "LOW";
  const expOnly = state.invFilterMode === "EXPIRING";
  const categories = [...new Set(products.map((p) => p.category).filter(Boolean))].sort();

  const stockValue = products.reduce((sum, p) => {
    const unitCost = Number(p.purchase_price || 0) > 0 ? Number(p.purchase_price) : Number(p.b2c_price || p.b2b_price || 0);
    return sum + Math.max(0, Number(p.stock_qty || 0)) * unitCost;
  }, 0);
  const lowStockCount = products.filter((p) => p.item_type !== "SERVICE" && Number(p.available_qty || 0) <= Number(p.low_stock_threshold || 10)).length;
  const expiringCount = products.filter(isExpiringSoon).length;

  const filtered = products.filter((p) => {
    const catOk = catFilter === "ALL" || p.category === catFilter;
    const typeOk = typeFilter === "ALL" || (p.item_type || "PRODUCT") === typeFilter;
    const lowOk = !lowOnly || (p.item_type !== "SERVICE" && Number(p.available_qty || 0) <= Number(p.low_stock_threshold || 10));
    const expOk = !expOnly || isExpiringSoon(p);
    const txt = [p.sku, p.name, p.hsn_code, p.category, p.batch_no].join(" ").toLocaleLowerCase();
    return catOk && typeOk && lowOk && expOk && (!q || txt.includes(q));
  });

  const rows = filtered
    .map(
      (p) => `
      <tr class="party-row" onclick="state.inventorySelectedId=${p.id};state.inventoryDetailTab='details';renderApp()">
        <td><strong>${esc(p.sku)}</strong>${p.item_type === "SERVICE" ? `<br><span class="badge badge-b2c">Service</span>` : ""}</td>
        <td><strong>${esc(p.name)}</strong><br><small style="color:#64748b">HSN: ${esc(p.hsn_code || "—")} | ${esc(p.unit)}${p.secondary_unit ? ` (1=${p.conversion_rate} ${esc(p.secondary_unit)})` : ""}</small></td>
        <td class="num">${fmtINR(p.b2c_price || p.b2b_price)}</td>
        <td class="num">${p.purchase_price > 0 ? fmtINR(p.purchase_price) : "—"}</td>
        <td class="num">${p.gst_rate}%</td>
        <td class="num">${p.item_type === "SERVICE" ? "—" : p.stock_qty}</td>
        <td class="num">${p.item_type === "SERVICE" ? "—" : p.reserved_qty}</td>
        <td class="num">${p.item_type === "SERVICE" ? `<span class="badge badge-paid">Service</span>` : `<span class="badge ${p.available_qty <= p.low_stock_threshold ? "badge-low" : "badge-paid"}">${p.available_qty}</span>`}</td>
        <td onclick="event.stopPropagation()">
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${p.item_type !== "SERVICE" ? `<button class="btn btn-sm btn-outline" onclick="openAdjustStockModal(${p.id})">+/- Stock</button>` : ""}
            <button class="btn btn-sm btn-outline" onclick="openEditItemModal(${p.id})">Edit</button>
          </div>
        </td>
      </tr>`
    )
    .join("");

  const ledgerRows = (state.ledger || [])
    .slice(0, 25)
    .map(
      (l) => `<tr><td><small>${esc(l.created_at)}</small></td><td>${esc(l.sku)}</td><td><span class="badge badge-b2b">${esc(l.change_type)}</span></td><td class="num">${l.qty_delta}</td><td class="num">${l.reserved_delta}</td><td class="num">${l.balance_after}</td><td><small>${esc(l.note)}</small></td></tr>`
    )
    .join("");

  return `
    <div class="topbar">
      <h2>Inventory (${products.length} Items)</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('mfg_costs')">Reports / Rates</button>
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid three-col">
      <button class="invoice-stat stat-total ${!lowOnly && !expOnly ? "selected" : ""}" onclick="state.inventoryLowStockOnly=false;state.invFilterMode='ALL';renderApp()"><span>Total Stock Value</span><strong>${fmtINR(stockValue)}</strong></button>
      <button class="invoice-stat ${lowOnly ? "selected stat-unpaid" : ""}" onclick="state.inventoryLowStockOnly=!state.inventoryLowStockOnly;state.invFilterMode=state.inventoryLowStockOnly?'LOW':'ALL';renderApp()"><span>Low Stock Alerts</span><strong>${lowStockCount}</strong></button>
      <button class="invoice-stat ${expOnly ? "selected stat-paid" : ""}" onclick="state.inventoryLowStockOnly=false;state.invFilterMode=state.invFilterMode==='EXPIRING'?'ALL':'EXPIRING';renderApp()"><span>Expiring (30 Days)</span><strong>${expiringCount}</strong></button>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search item name, SKU, HSN or batch" value="${esc(state.inventorySearch)}" oninput="state.inventorySearch=this.value;renderApp()" /></label>
      <select class="invoice-filter" onchange="state.inventoryCategory=this.value;renderApp()">
        <option value="ALL">All Categories</option>
        ${categories.map((c) => `<option value="${esc(c)}" ${catFilter === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select>
      <select class="invoice-filter" onchange="state.invTypeFilter=this.value;renderApp()">
        <option value="ALL">All Item Types</option>
        <option value="PRODUCT" ${typeFilter === "PRODUCT" ? "selected" : ""}>Products</option>
        <option value="SERVICE" ${typeFilter === "SERVICE" ? "selected" : ""}>Services</option>
      </select>
      <label style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;cursor:pointer;">
        <input type="checkbox" ${lowOnly ? "checked" : ""} onchange="state.inventoryLowStockOnly=this.checked;state.invFilterMode=this.checked?'LOW':'ALL';renderApp()" /> Low Stock Only
      </label>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${products.length}</span>
      <button class="btn btn-primary" onclick="openAddSkuModal(false)">+ Create Item</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Item / HSN</th><th class="num">Sales ₹</th><th class="num">Purchase ₹</th><th class="num">GST</th><th class="num">Physical</th><th class="num">Reserved</th><th class="num">Available</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="9" style="color:#64748b;">No items match these filters.</td></tr>`}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Recent Stock Ledger (Audit Trail)</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>SKU</th><th>Type</th><th class="num">Stock Δ</th><th class="num">Reserved Δ</th><th class="num">Physical After</th><th>Note</th></tr></thead>
          <tbody>${ledgerRows || `<tr><td colspan="7" style="color:#64748b;">No stock movements recorded yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

function renderItemDetailWorkspace(products, item) {
  const q = (state.inventorySearch || "").trim().toLocaleLowerCase();
  const listHTML = products.filter((p) => !q || [p.sku, p.name].join(" ").toLocaleLowerCase().includes(q)).map((p) => `
    <button class="party-list-row ${p.id === item.id ? "active" : ""}" onclick="state.inventorySelectedId=${p.id};renderApp()">
      <span><strong>${esc(p.name)}</strong><small>${esc(p.sku)}</small></span>
      <strong>${p.item_type === "SERVICE" ? "Service" : `${p.stock_qty} ${esc(p.unit)}`}</strong>
    </button>`).join("");

  const itemLedgerAll = (state.ledger || []).filter((l) => Number(l.product_id) === Number(item.id));
  const stPeriod = state.invStockPeriod || "ALL";
  const stType = state.invStockType || "ALL";
  const itemLedger = itemLedgerAll.filter((l) =>
    dateMatchesPeriod(l.created_at, stPeriod, state.invStockCustomStart, state.invStockCustomEnd) &&
    (stType === "ALL" || l.change_type === stType)
  );
  const stTypes = [...new Set(itemLedgerAll.map((l) => l.change_type).filter(Boolean))].sort();

  const pPeriod = state.invPartyPeriod || "ALL";
  const pSearch = (state.invPartySearch || "").trim().toLocaleLowerCase();
  const pRole = state.invPartyRole || "ALL";
  const partyMap = new Map();
  const itemMatches = (it) => {
    if (Number(it.product_id) === Number(item.id)) return true;
    if (item.sku && it.sku && String(it.sku).trim() === String(item.sku).trim()) return true;
    const itName = String(it.item_name || it.name || "").trim().toLocaleLowerCase();
    const pName = String(item.name || "").trim().toLocaleLowerCase();
    return Boolean(pName && itName && itName === pName);
  };
  (state.bills || []).filter((b) => (b.status || "ACTIVE") !== "CANCELLED" && dateMatchesPeriod(b.bill_date, pPeriod, state.invPartyCustomStart, state.invPartyCustomEnd)).forEach((b) => {
    (b.items || []).filter(itemMatches).forEach((it) => {
      const k = b.customer_name || "Customer";
      const cur = partyMap.get(k) || { name: k, cid: b.customer_id, sQty: 0, sAmt: 0, pQty: 0, pAmt: 0 };
      cur.sQty += Number(it.qty || 0);
      cur.sAmt += Number(it.line_total || 0);
      partyMap.set(k, cur);
    });
  });
  (state.purchases || []).filter((p) => dateMatchesPeriod(p.purchase_date, pPeriod, state.invPartyCustomStart, state.invPartyCustomEnd)).forEach((p) => {
    (p.items || []).filter(itemMatches).forEach((it) => {
      const k = p.supplier_name || "Supplier";
      const cur = partyMap.get(k) || { name: k, cid: p.supplier_id, sQty: 0, sAmt: 0, pQty: 0, pAmt: 0 };
      cur.pQty += Number(it.qty || 0);
      cur.pAmt += Number(it.line_total || 0);
      partyMap.set(k, cur);
    });
  });
  const partyRows = [...partyMap.values()].filter((r) => {
    const qOk = !pSearch || r.name.toLocaleLowerCase().includes(pSearch);
    const rOk = pRole === "ALL" || (pRole === "CUSTOMERS" ? r.sQty > 0 : r.pQty > 0);
    return qOk && rOk;
  }).sort((a, b) => (b.sAmt + b.pAmt) - (a.sAmt + a.pAmt));
  const totSQ = partyRows.reduce((s, r) => s + r.sQty, 0);
  const totSA = partyRows.reduce((s, r) => s + r.sAmt, 0);
  const totPQ = partyRows.reduce((s, r) => s + r.pQty, 0);
  const totPA = partyRows.reduce((s, r) => s + r.pAmt, 0);

  let detailBody = "";
  if (state.inventoryDetailTab === "stock") {
    detailBody = `<div class="invoice-toolbar">
      ${renderPeriodSelectHTML(stPeriod, "state.invStockPeriod=this.value;renderApp()", "Stock ledger date range")}
      <select aria-label="Movement type" class="invoice-filter" onchange="state.invStockType=this.value;renderApp()">
        <option value="ALL">All Movements</option>
        ${stTypes.map((t) => `<option value="${esc(t)}" ${stType === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
      </select>
      ${stPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.invStockCustomStart)}" onchange="state.invStockCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.invStockCustomEnd)}" onchange="state.invStockCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${itemLedger.length} of ${itemLedgerAll.length}</span>
    </div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Transaction Type</th><th class="num">Qty Δ</th><th>Reference</th><th class="num">Closing Stock</th></tr></thead><tbody>${itemLedger.map((l) => `<tr><td>${esc(l.created_at)}</td><td><span class="badge badge-b2b">${esc(l.change_type)}</span></td><td class="num">${l.qty_delta > 0 ? `+${l.qty_delta}` : l.qty_delta}</td><td>${esc(l.note || l.reference_id)}</td><td class="num">${l.balance_after}</td></tr>`).join("") || `<tr><td colspan="5" class="party-empty">No stock ledger history matches these filters.</td></tr>`}</tbody></table></div>`;
  } else if (state.inventoryDetailTab === "party") {
    detailBody = `<div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search party name" value="${esc(state.invPartySearch || "")}" oninput="state.invPartySearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(pPeriod, "state.invPartyPeriod=this.value;renderApp()", "Item party report date range")}
      <select aria-label="Party role filter" class="invoice-filter" onchange="state.invPartyRole=this.value;renderApp()">
        <option value="ALL">All Parties</option>
        <option value="CUSTOMERS" ${pRole === "CUSTOMERS" ? "selected" : ""}>Buyers Only</option>
        <option value="SUPPLIERS" ${pRole === "SUPPLIERS" ? "selected" : ""}>Suppliers Only</option>
      </select>
      ${pPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.invPartyCustomStart)}" onchange="state.invPartyCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.invPartyCustomEnd)}" onchange="state.invPartyCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${partyRows.length} parties</span>
    </div><div class="table-wrap"><table><thead><tr><th>Party Name</th><th class="num">Sales Qty</th><th class="num">Sales Amt</th><th class="num">Purchase Qty</th><th class="num">Purchase Amt</th></tr></thead><tbody>${partyRows.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td class="num">${r.sQty}</td><td class="num">${fmtINR(r.sAmt)}</td><td class="num">${r.pQty}</td><td class="num">${fmtINR(r.pAmt)}</td></tr>`).join("") || `<tr><td colspan="5" class="party-empty">No party transactions match these filters.</td></tr>`}</tbody>${partyRows.length ? `<tfoot><tr><th>Total (${partyRows.length})</th><th class="num">${totSQ}</th><th class="num">${fmtINR(totSA)}</th><th class="num">${totPQ}</th><th class="num">${fmtINR(totPA)}</th></tr></tfoot>` : ""}</table></div>`;
  } else {
    detailBody = `<div class="party-profile-grid">
      <div><small>ITEM CODE / SKU</small><strong>${esc(item.sku)}</strong></div>
      <div><small>CATEGORY &amp; TYPE</small><strong>${esc(item.category || "General")} · ${esc(item.item_type || "PRODUCT")}</strong></div>
      <div><small>SALES / WHOLESALE PRICE</small><strong>${fmtINR(item.b2c_price || item.b2b_price)} / ${fmtINR(item.b2b_price || item.b2c_price)} (${item.sales_tax_inclusive ? "With Tax" : "Without Tax"})</strong></div>
      <div><small>PURCHASE PRICE</small><strong>${item.purchase_price > 0 ? fmtINR(item.purchase_price) : "—"} (${item.purchase_tax_inclusive ? "With Tax" : "Without Tax"})</strong></div>
      <div><small>GST RATE &amp; HSN/SAC</small><strong>${item.gst_rate}% · ${esc(item.hsn_code || "—")}</strong></div>
      <div><small>MEASURING UNIT</small><strong>${esc(item.unit)}${item.secondary_unit ? ` (1 ${esc(item.unit)} = ${item.conversion_rate} ${esc(item.secondary_unit)})` : ""}</strong></div>
      <div><small>PHYSICAL / RESERVED / AVAILABLE</small><strong>${item.stock_qty} / ${item.reserved_qty} / ${item.available_qty} (Alert ≤ ${item.low_stock_threshold})</strong></div>
      <div><small>BATCHING</small><strong>${item.enable_batching ? `${esc(item.batch_no || "Enabled")}${item.expiry_date ? ` · Exp ${esc(item.expiry_date)}` : ""}` : "Disabled"}</strong></div>
      ${item.description ? `<div class="party-profile-wide"><small>DESCRIPTION</small><strong>${esc(item.description)}</strong></div>` : ""}
    </div>`;
  }

  return `
    <div class="party-workspace">
      <aside class="party-workspace-list">
        <div class="party-workspace-list-head"><button class="btn btn-sm btn-outline" onclick="state.inventorySelectedId=null;renderApp()">← All Items</button><input type="search" placeholder="Search items" value="${esc(state.inventorySearch)}" oninput="state.inventorySearch=this.value;renderApp()" /></div>
        <div class="party-workspace-list-scroll">${listHTML}</div>
      </aside>
      <section class="party-workspace-detail">
        <div class="party-detail-heading">
          <div><small>${esc(item.sku)} · ${esc(item.category || "General")}</small><h2>${esc(item.name)}</h2></div>
          <div class="party-detail-actions">
            ${item.item_type !== "SERVICE" ? `<button class="btn btn-outline" onclick="openAdjustStockModal(${item.id})">Adjust Stock</button>` : ""}
            <button class="btn btn-outline" onclick="openEditItemModal(${item.id})">Edit</button>
            <button class="btn btn-danger" onclick="deleteItem(${item.id})">Delete</button>
          </div>
        </div>
        <div class="party-detail-tabs">
          <button class="${state.inventoryDetailTab === "details" ? "active" : ""}" onclick="state.inventoryDetailTab='details';renderApp()">Item Details</button>
          <button class="${state.inventoryDetailTab === "stock" ? "active" : ""}" onclick="state.inventoryDetailTab='stock';renderApp()">Stock Details</button>
          <button class="${state.inventoryDetailTab === "party" ? "active" : ""}" onclick="state.inventoryDetailTab='party';renderApp()">Party Wise Report</button>
        </div>
        ${detailBody}
      </section>
    </div>`;
}

export function openAdjustStockModal(pid) {
  const prod = (state.products || []).find((p) => Number(p.id) === Number(pid));
  if (!prod) return;
  const today = new Date().toISOString().slice(0, 10);
  openModal(
    `Adjust Stock Quantity — ${prod.name}`,
    `<form onsubmit="submitAdjustStock(event, ${prod.id})">
       <div class="form-grid">
         <div class="field"><label>Date</label><input id="adj-date" type="date" value="${today}" /></div>
         <div class="field"><label>Add or Reduce Stock</label><select id="adj-mode" onchange="updateAdjustStockPreview(${prod.stock_qty}, '${esc(prod.unit)}')"><option value="ADD">Add (+)</option><option value="REDUCE">Reduce (-)</option></select></div>
         <div class="field"><label>Adjust Quantity (${esc(prod.unit)}) *</label><input id="adj-qty" type="number" min="1" required value="10" oninput="updateAdjustStockPreview(${prod.stock_qty}, '${esc(prod.unit)}')" /></div>
         <div class="field"><label>Remarks (Optional)</label><input id="adj-note" placeholder="Opening stock, damage, recount..." /></div>
       </div>
       <div class="stock-calc-preview">
         <div><span>Current Stock</span><strong>${prod.stock_qty} ${esc(prod.unit)}</strong></div>
         <div><span>Adjustment</span><strong id="adj-delta-preview" style="color:#15803d;">+ 10 ${esc(prod.unit)}</strong></div>
         <div><span>Updated Stock</span><strong id="adj-final-preview">${prod.stock_qty + 10} ${esc(prod.unit)}</strong></div>
       </div>
       <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
         <button type="button" class="btn btn-outline" onclick="closeModal()">Close</button>
         <button type="submit" class="btn btn-primary">Save</button>
       </div>
     </form>`
  );
}

export function updateAdjustStockPreview(currentStock, unit) {
  const mode = document.getElementById("adj-mode")?.value || "ADD";
  const qty = Math.max(0, parseInt(document.getElementById("adj-qty")?.value || 0, 10));
  const deltaEl = document.getElementById("adj-delta-preview");
  const finalEl = document.getElementById("adj-final-preview");
  const signed = mode === "ADD" ? qty : -qty;
  if (deltaEl) {
    deltaEl.textContent = `${mode === "ADD" ? "+" : "−"} ${qty} ${unit}`;
    deltaEl.style.color = mode === "ADD" ? "#15803d" : "#dc2626";
  }
  if (finalEl) finalEl.textContent = `${currentStock + signed} ${unit}`;
}

export async function submitAdjustStock(e, pid) {
  e.preventDefault();
  try {
    await api(`/api/products/${pid}/stock`, {
      method: "POST",
      body: JSON.stringify({
        mode: document.getElementById("adj-mode").value,
        qty: parseInt(document.getElementById("adj-qty").value || 0, 10),
        date: document.getElementById("adj-date").value,
        note: document.getElementById("adj-note").value || "Manual stock adjustment",
      }),
    });
    closeModal();
    toast("Stock quantity updated!");
    await triggerLoadAll();
    const l = await api("/api/stock-ledger");
    state.ledger = l.ledger;
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function adjustStockPrompt(pid) {
  openAdjustStockModal(pid);
}

export function setItemModalTab(tab) {
  document.querySelectorAll("[data-item-tab-btn]").forEach((b) => b.classList.toggle("active", b.dataset.itemTabBtn === tab));
  document.querySelectorAll("[data-item-tab-panel]").forEach((p) => { p.style.display = p.dataset.itemTabPanel === tab ? "block" : "none"; });
}

export function toggleItemType(type) {
  const isService = type === "SERVICE";
  document.querySelectorAll("[data-product-only]").forEach((el) => { el.style.display = isService ? "none" : ""; });
}

export function toggleItemAltUnit(checked) {
  const el = document.getElementById("p-alt-unit-wrap");
  if (el) el.style.display = checked ? "grid" : "none";
}

function renderItemFormModal(item = null, returnToBill = false, billType = "B2C") {
  const isEdit = Boolean(item);
  const gstOpts = GST_SLABS.map(([v, label]) => `<option value="${v}" ${Number(item?.gst_rate ?? 18) === Number(v) ? "selected" : ""}>${esc(label)}</option>`).join("");
  const hasAlt = Boolean(item?.secondary_unit);
  openModal(
    isEdit ? `Edit Item — ${item.name}` : "Create New Item / SKU",
    `<form onsubmit="submitItemModal(event, ${item ? item.id : "null"}, ${returnToBill}, '${billType}', false)">
       <div class="modal-tab-layout">
         <div class="modal-tab-rail">
           <button type="button" class="active" data-item-tab-btn="basic" onclick="setItemModalTab('basic')">Basic Details *</button>
           <button type="button" data-item-tab-btn="stock" onclick="setItemModalTab('stock')">Stock Details</button>
           <button type="button" data-item-tab-btn="pricing" onclick="setItemModalTab('pricing')">Pricing Details</button>
         </div>
         <div class="modal-tab-body">
           <div data-item-tab-panel="basic">
             <div class="form-grid">
               <div class="field"><label>Item Type *</label><select id="p-type" onchange="toggleItemType(this.value)"><option value="PRODUCT" ${item?.item_type !== "SERVICE" ? "selected" : ""}>Product</option><option value="SERVICE" ${item?.item_type === "SERVICE" ? "selected" : ""}>Service</option></select></div>
               <div class="field"><label>Category</label><input id="p-cat" value="${esc(item?.category || "Packaged Drinking Water")}" /></div>
               <div class="field"><label>Item / Service Name *</label><input id="p-name" required value="${esc(item?.name || "")}" /></div>
               <div class="field"><label>SKU / Item Code *</label><input id="p-sku" required ${isEdit ? "readonly" : ""} value="${esc(item?.sku || "")}" placeholder="e.g. VS-2L-12" /></div>
               <div class="field"><label>Sales Price (₹) *</label><div style="display:flex;gap:6px;"><input id="p-sell" type="number" step="0.01" required value="${Number(item?.b2c_price ?? item?.b2b_price ?? 0)}" style="flex:1;" /><select id="p-sell-inc" style="width:120px;"><option value="0" ${!item?.sales_tax_inclusive ? "selected" : ""}>Without Tax</option><option value="1" ${item?.sales_tax_inclusive ? "selected" : ""}>With Tax</option></select></div></div>
               <div class="field"><label>GST Tax Rate (%)</label><select id="p-gst">${gstOpts}</select></div>
               <div class="field"><label>Measuring Unit</label><input id="p-unit" value="${esc(item?.unit || "CASE")}" /></div>
               ${!isEdit ? `<div class="field" data-product-only><label>Opening Stock Qty</label><input id="p-qty" type="number" value="0" /></div>` : ""}
             </div>
           </div>
           <div data-item-tab-panel="stock" style="display:none;">
             <div class="form-grid">
               <div class="field"><label>HSN / SAC Code</label><input id="p-hsn" value="${esc(item?.hsn_code || "22011010")}" /></div>
               <div class="field" data-product-only><label>Low Stock Threshold</label><input id="p-thresh" type="number" min="0" value="${Number(item?.low_stock_threshold ?? 10)}" /></div>
               <div class="field" style="grid-column:1 / -1;" data-product-only>
                 <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" ${hasAlt ? "checked" : ""} onchange="toggleItemAltUnit(this.checked)" /> Enable Alternative Unit Conversion</label>
                 <div id="p-alt-unit-wrap" class="form-grid" style="display:${hasAlt ? "grid" : "none"};margin-top:6px;">
                   <div class="field"><label>Secondary Unit</label><input id="p-sec-unit" value="${esc(item?.secondary_unit || "")}" placeholder="e.g. Bottle" /></div>
                   <div class="field"><label>Conversion Rate (1 Primary = N Secondary)</label><input id="p-conv" type="number" step="0.01" min="0.01" value="${Number(item?.conversion_rate || 1)}" /></div>
                 </div>
               </div>
               <div class="field" style="grid-column:1 / -1;" data-product-only>
                 <label style="display:flex;align-items:center;gap:6px;cursor:pointer;"><input id="p-batch-on" type="checkbox" ${item?.enable_batching ? "checked" : ""} /> Enable Batching / Expiry Tracking</label>
                 <div class="form-grid" style="margin-top:6px;">
                   <div class="field"><label>Batch No.</label><input id="p-batch" value="${esc(item?.batch_no || "")}" /></div>
                   <div class="field"><label>Exp. Date</label><input id="p-exp" type="date" value="${esc(item?.expiry_date || "")}" /></div>
                 </div>
               </div>
               <div class="field" style="grid-column:1 / -1;"><label>Description</label><input id="p-desc" value="${esc(item?.description || "")}" /></div>
             </div>
           </div>
           <div data-item-tab-panel="pricing" style="display:none;">
             <div class="form-grid">
               <div class="field"><label>Purchase Price (₹)</label><div style="display:flex;gap:6px;"><input id="p-pur" type="number" step="0.01" value="${Number(item?.purchase_price || 0)}" style="flex:1;" /><select id="p-pur-inc" style="width:120px;"><option value="0" ${!item?.purchase_tax_inclusive ? "selected" : ""}>Without Tax</option><option value="1" ${item?.purchase_tax_inclusive ? "selected" : ""}>With Tax</option></select></div></div>
               <div class="field"><label>Wholesale / B2B Price (₹)</label><input id="p-b2b" type="number" step="0.01" value="${Number(item?.b2b_price || item?.b2c_price || 0)}" /></div>
               <div class="field"><label>Discount on Sales Price</label><div style="display:flex;gap:6px;"><input id="p-disc-val" type="number" step="0.01" value="${Number(item?.discount_value || 0)}" style="flex:1;" /><select id="p-disc-type" style="width:90px;"><option value="PERCENT" ${item?.discount_type !== "FLAT" ? "selected" : ""}>%</option><option value="FLAT" ${item?.discount_type === "FLAT" ? "selected" : ""}>₹</option></select></div></div>
               <div class="field"><label>Delivery Cost / Unit (₹)</label><input id="p-deliv" type="number" step="0.01" value="${Number(item?.delivery_cost || 0)}" /></div>
             </div>
           </div>
         </div>
       </div>
       <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;">
         <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
         <button class="btn btn-primary" type="submit">${isEdit ? "Update Item" : "Save Item"}</button>
       </div>
     </form>`
  );
  if (item?.item_type === "SERVICE") toggleItemType("SERVICE");
}

export function openAddSkuModal(returnToBill = false, billType = "B2C") {
  renderItemFormModal(null, returnToBill, billType);
}

export function openEditItemModal(pid) {
  const item = (state.products || []).find((p) => Number(p.id) === Number(pid));
  if (!item) return;
  renderItemFormModal(item, false, "B2C");
}

export async function submitItemModal(e, id = null, returnToBill = false, billType = "B2C") {
  e.preventDefault();
  try {
    const sellingPrice = parseFloat(document.getElementById("p-sell").value || 0);
    const b2bVal = document.getElementById("p-b2b").value;
    const wholesalePrice = b2bVal ? parseFloat(b2bVal) : sellingPrice;
    const payload = {
      item_type: document.getElementById("p-type").value,
      category: document.getElementById("p-cat").value,
      sku: document.getElementById("p-sku").value,
      name: document.getElementById("p-name").value,
      unit: document.getElementById("p-unit").value,
      secondary_unit: document.getElementById("p-sec-unit").value,
      conversion_rate: parseFloat(document.getElementById("p-conv").value || 1),
      hsn_code: document.getElementById("p-hsn").value,
      selling_price: sellingPrice,
      wholesale_price: wholesalePrice,
      b2c_price: sellingPrice,
      b2b_price: wholesalePrice,
      purchase_price: parseFloat(document.getElementById("p-pur").value || 0),
      sales_tax_inclusive: document.getElementById("p-sell-inc").value === "1",
      purchase_tax_inclusive: document.getElementById("p-pur-inc").value === "1",
      gst_rate: parseFloat(document.getElementById("p-gst").value || 0),
      discount_value: parseFloat(document.getElementById("p-disc-val").value || 0),
      discount_type: document.getElementById("p-disc-type").value,
      delivery_cost: parseFloat(document.getElementById("p-deliv").value || 0),
      low_stock_threshold: parseInt(document.getElementById("p-thresh").value || 10, 10),
      enable_batching: document.getElementById("p-batch-on").checked,
      batch_no: document.getElementById("p-batch").value,
      expiry_date: document.getElementById("p-exp").value,
      description: document.getElementById("p-desc").value,
      stock_qty: parseInt(document.getElementById("p-qty")?.value || 0, 10),
    };
    const res = id
      ? await api(`/api/products/${id}`, { method: "PUT", body: JSON.stringify(payload) })
      : await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
    toast(id ? "Item updated!" : "New SKU added!");
    await triggerLoadAll();
    if (!id && returnToBill) {
      const prod = state.products.find((p) => Number(p.id) === Number(res.id));
      draftBillItems.push({
        product_id: res.id,
        sku: prod?.sku || res.sku,
        item_name: prod?.name || "",
        hsn_code: prod?.hsn_code || "",
        unit: prod?.unit || "Unit",
        discount_pct: 0,
        gst_rate: Number(prod?.gst_rate || 0),
        qty: 1,
        unit_price: Number(billType === "B2B" ? (prod?.b2b_price || sellingPrice) : (prod?.b2c_price || sellingPrice)),
      });
      renderCreateBillModal();
    } else {
      closeModal();
      triggerRender();
    }
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deleteItem(pid) {
  if (!window.confirm("Remove this item from active catalog? Historical invoices are preserved.")) return;
  try {
    await api(`/api/products/${pid}`, { method: "DELETE" });
    state.inventorySelectedId = null;
    toast("Item removed from active catalog.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderAdminOrders() {
  const rows = state.orders
    .map((o) => {
      const itemsStr = (o.items || []).map((i) => `${esc(i.sku)} × ${i.qty}`).join(", ");
      return `
        <tr>
          <td><strong>${esc(o.order_number)}</strong><br><small>${esc(o.created_at)}</small></td>
          <td>${esc(o.client_company || o.client_name)}<br><small>${esc(o.client_phone)}</small></td>
          <td>${itemsStr}</td>
          <td class="num"><strong>${fmtINR(o.grand_total)}</strong></td>
          <td><span class="badge ${o.status === "ACCEPTED" ? "badge-accepted" : o.status === "PENDING" ? "badge-pending" : "badge-rejected"}">${esc(o.status)}</span></td>
          <td>
            ${o.status === "PENDING"
              ? `<button class="btn btn-sm btn-success" onclick="acceptOrder(${o.id})">Accept &amp; Bill</button>
                 <button class="btn btn-sm btn-danger" onclick="rejectOrder(${o.id})">Reject</button>`
              : o.bill_public_token
                ? `<button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/bill/${esc(o.bill_public_token)}'">View ${esc(o.bill_number)}</button>`
                : "-"}
          </td>
        </tr>`;
    })
    .join("");
  return `
    <div class="topbar"><h2>Client Orders (${state.orders.length} in Queue)</h2></div>
    <div class="card">
      <p style="font-size:13px;color:#475569;margin-top:0;">Stock is automatically <strong>reserved</strong> when a client places an order. Accepting deducts main stock and generates a Sales Invoice; rejecting releases the reservation.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Order #</th><th>Client</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No client orders yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export async function acceptOrder(oid) {
  try {
    const res = await api(`/api/orders/${oid}/accept`, { method: "POST" });
    toast(`Order accepted! Invoice ${res.bill_number} generated.`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function rejectOrder(oid) {
  try {
    await api(`/api/orders/${oid}/reject`, { method: "POST" });
    toast("Order rejected & reserved stock released.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
