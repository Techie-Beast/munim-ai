/* Inventory, stock ledger, and client order queue views */
import { api, closeModal, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { draftBillItems, renderCreateBillModal } from "./sales.js";

export function renderInventory() {
  const rows = state.products
    .map(
      (p) => `
      <tr>
        <td><strong>${esc(p.sku)}</strong></td>
        <td>${esc(p.name)}<br><small style="color:#64748b">HSN: ${esc(p.hsn_code || "—")} | ${esc(p.unit)}</small></td>
        <td class="num">${fmtINR(p.b2c_price || p.b2b_price)}</td>
        <td class="num">${fmtINR(p.b2b_price || p.b2c_price)}</td>
        <td class="num">${p.gst_rate}%</td>
        <td class="num">${p.stock_qty}</td>
        <td class="num">${p.reserved_qty}</td>
        <td class="num"><span class="badge ${p.available_qty <= p.low_stock_threshold ? "badge-low" : "badge-paid"}">${p.available_qty}</span></td>
        <td><button class="btn btn-sm btn-outline" onclick="adjustStockPrompt(${p.id}, '${esc(p.sku)}')">+ / - Stock</button></td>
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
      <h2>Inventory &amp; Stock (${state.products.length} SKUs)</h2>
      <button class="btn btn-primary" onclick="openAddSkuModal(false)">+ Add New SKU</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Product</th><th class="num">Selling Price ₹</th><th class="num">Wholesale / B2B ₹</th><th class="num">GST</th><th class="num">Physical</th><th class="num">Reserved</th><th class="num">Available</th><th>Action</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="9" style="color:#64748b;">No products in inventory yet.</td></tr>`}</tbody>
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

export async function adjustStockPrompt(pid, sku) {
  const val = prompt(`Add or subtract stock for ${sku} (e.g. 50 or -10):`, "50");
  if (!val) return;
  try {
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ qty_delta: parseInt(val, 10), note: "Manual inventory update" }) });
    toast("Stock updated!");
    await triggerLoadAll();
    const l = await api("/api/stock-ledger");
    state.ledger = l.ledger;
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function openAddSkuModal(returnToBill = false, billType = "B2C") {
  openModal(
    "Add New Product / SKU",
    `<form onsubmit="submitNewSku(event, ${returnToBill}, '${billType}')">
       <div class="form-grid">
         <div class="field"><label>SKU *</label><input id="p-sku" required placeholder="e.g. VS-2L-12" /></div>
         <div class="field"><label>Product Name *</label><input id="p-name" required /></div>
         <div class="field"><label>Unit</label><input id="p-unit" value="CASE" /></div>
         <div class="field"><label>HSN Code</label><input id="p-hsn" value="22011010" /></div>
         <div class="field"><label>Selling Price (₹) *</label><input id="p-sell" type="number" step="0.01" required /></div>
         <div class="field"><label>Wholesale / B2B Price (₹, optional)</label><input id="p-b2b" type="number" step="0.01" placeholder="Defaults to Selling Price" /></div>
         <div class="field"><label>GST %</label><input id="p-gst" type="number" step="0.01" value="18" /></div>
         <div class="field"><label>Delivery Cost / Unit (₹)</label><input id="p-deliv" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>Opening Stock Qty</label><input id="p-qty" type="number" value="0" /></div>
       </div>
       <button class="btn btn-primary" type="submit">Save SKU</button>
     </form>`
  );
}

export async function submitNewSku(e, returnToBill) {
  e.preventDefault();
  try {
    const sellingPrice = parseFloat(document.getElementById("p-sell").value || 0);
    const b2bVal = document.getElementById("p-b2b").value;
    const wholesalePrice = b2bVal ? parseFloat(b2bVal) : sellingPrice;
    const res = await api("/api/products", {
      method: "POST",
      body: JSON.stringify({
        sku: document.getElementById("p-sku").value,
        name: document.getElementById("p-name").value,
        unit: document.getElementById("p-unit").value,
        hsn_code: document.getElementById("p-hsn").value,
        selling_price: sellingPrice,
        wholesale_price: wholesalePrice,
        b2c_price: sellingPrice,
        b2b_price: wholesalePrice,
        gst_rate: parseFloat(document.getElementById("p-gst").value || 0),
        delivery_cost: parseFloat(document.getElementById("p-deliv").value || 0),
        stock_qty: parseInt(document.getElementById("p-qty").value || 0, 10),
      }),
    });
    toast("New SKU added!");
    await triggerLoadAll();
    if (returnToBill) {
      const prod = state.products.find((p) => Number(p.id) === Number(res.id));
      draftBillItems.push({
        product_id: res.id,
        sku: prod?.sku || res.sku,
        item_name: prod?.name || "",
        hsn_code: prod?.hsn_code || "",
        unit: prod?.unit || "Unit",
        gst_rate: Number(prod?.gst_rate || 0),
        qty: 1,
        unit_price: Number(prod?.b2c_price || sellingPrice),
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
