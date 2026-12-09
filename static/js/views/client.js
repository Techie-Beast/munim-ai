/* Client portal catalog and orders views */
import { api, esc, fmtINR, state, toast, triggerLoadAll, triggerRender } from "../state.js";

export function renderClientCatalog() {
  const rows = state.products
    .map(
      (p) => `
      <tr>
        <td><strong>${esc(p.sku)}</strong></td>
        <td><strong>${esc(p.name)}</strong><br><small style="color:#64748b">${esc(p.description)}</small></td>
        <td class="num"><span class="badge ${p.available_qty > 0 ? "badge-paid" : "badge-low"}">${p.available_qty} ${esc(p.unit)}</span></td>
        <td class="num">${fmtINR(p.b2b_price || p.b2c_price)}</td>
        <td class="num">${p.gst_rate}%</td>
        <td class="num">${fmtINR(p.delivery_cost)} / ${esc(p.unit)}</td>
        <td><input type="number" min="0" max="${p.available_qty}" value="${state.cart[p.id] || 0}" style="width:75px;" onchange="state.cart[${p.id}]=parseInt(this.value||0, 10)" /></td>
      </tr>`
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Available Catalog &amp; Quick Order</h2>
      <button class="btn btn-primary" onclick="placeClientOrder()">Place Order &amp; Reserve Stock</button>
    </div>
    <div class="card">
      <p style="margin-top:0;font-size:13px;color:#475569;">Placing an order immediately <strong>reserves</strong> your requested quantity so it cannot be sold to another buyer while we process it.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Product</th><th class="num">Available Stock</th><th class="num">Price</th><th class="num">GST</th><th class="num">Delivery</th><th>Order Qty</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" style="color:#64748b;">No products available yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export async function placeClientOrder() {
  const items = Object.entries(state.cart)
    .filter(([, qty]) => qty > 0)
    .map(([pid, qty]) => ({ product_id: parseInt(pid, 10), qty }));
  if (!items.length) { toast("Enter quantity for at least one item", true); return; }
  try {
    const res = await api("/api/orders", { method: "POST", body: JSON.stringify({ items }) });
    state.cart = {};
    toast(`Order ${res.order_number} placed & stock reserved! Delivery OTP: ${res.delivery_otp}`);
    await triggerLoadAll();
    state.tab = "client_orders";
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderClientOrders() {
  const rows = state.orders
    .map((o) => {
      const itemsStr = (o.items || []).map((i) => `${esc(i.sku)} × ${i.qty}`).join(", ");
      return `
        <tr>
          <td><strong>${esc(o.order_number)}</strong><br><small>${esc(o.created_at)}</small></td>
          <td>${itemsStr}</td>
          <td class="num"><strong>${fmtINR(o.grand_total)}</strong></td>
          <td><span class="badge ${o.status === "ACCEPTED" ? "badge-accepted" : o.status === "PENDING" ? "badge-pending" : "badge-rejected"}">${esc(o.status)}</span></td>
          <td><code>${esc(o.delivery_otp)}</code><br><small>${esc(o.delivery_status)}</small></td>
          <td>${o.bill_public_token ? `<button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/bill/${esc(o.bill_public_token)}'">View Bill</button>` : "-"}</td>
        </tr>`;
    })
    .join("");
  return `
    <div class="topbar"><h2>My Orders &amp; Delivery OTP</h2></div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Order #</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Delivery OTP</th><th>Bill</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No orders placed yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}
