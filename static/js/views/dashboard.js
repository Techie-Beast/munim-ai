/* Dashboard view */
import { esc, fmtINR, state, toast, triggerLoadAll, triggerRender } from "../state.js";

export async function refreshDashboard() {
  await triggerLoadAll();
  triggerRender();
  toast("Dashboard refreshed");
}

export function renderDashboard() {
  const d = state.dashboard || {};
  const bills = state.bills || [];
  const unpaidBills = bills.filter((bill) => ["UNPAID", "PARTIAL"].includes(String(bill.payment_status || "").toUpperCase()));
  const deliveredUnpaidBills = unpaidBills.filter((bill) => String(bill.delivery_status || "").toUpperCase() === "DELIVERED");
  const paidBills = bills.filter((bill) => String(bill.payment_status || "").toUpperCase() === "PAID");
  const toCollect = deliveredUnpaidBills.reduce((sum, bill) => sum + Math.max(0, Number(bill.grand_total || 0) - Number(bill.amount_received || 0)), 0);
  const totalCollected = paidBills.reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
  const b2bRevenue = bills.filter((bill) => bill.bill_type === "B2B").reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
  const b2cRevenue = bills.filter((bill) => bill.bill_type === "B2C").reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
  const txns = bills.slice(0, 6);
  const txnRows = txns
    .map(
      (t) => `
      <tr style="cursor:pointer;" onclick="${t.is_imported_summary ? `openBillDetail(${t.id})` : `window.location.hash='#/view/bill/${esc(t.public_token)}'`}">
        <td>${esc(t.bill_date)}</td>
        <td><span class="badge ${t.is_imported_summary ? "badge-pending" : t.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${t.is_imported_summary ? "Imported" : esc(t.bill_type)}</span></td>
        <td><strong>${esc(t.bill_number)}</strong></td>
        <td>${esc(t.customer_name)}</td>
        <td class="num"><strong>${fmtINR(t.grand_total)}</strong></td>
      </tr>`
    )
    .join("");

  const lowItems = d.low_stock_items || [];
  const lowHTML = lowItems.length
    ? lowItems.slice(0, 6).map((p) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px;"><span><strong>${esc(p.sku)}</strong> — ${esc(p.name)}</span><span class="badge badge-low">${p.available_qty} left</span></div>`).join("")
    : `<p style="color:#64748b;font-size:12.5px;margin:0;">All SKUs are well stocked.</p>`;

  return `
    <div class="topbar">
      <h2>Dashboard</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-outline" onclick="switchTab('orders')">Client Orders (${d.pending_orders || 0})</button>
        <button class="btn btn-sm btn-primary" onclick="createInvoiceDirect()">+ Create Sales Invoice</button>
      </div>
    </div>

    <div class="promo-grid">
      <div class="promo-card">
        <div>
          <h4>Live Inventory &amp; On-the-Fly Stock</h4>
          <p>Track physical vs. reserved stock. Replenish SKUs even mid-invoice.</p>
          <button class="promo-link orange" onclick="switchTab('inventory')">Manage Inventory Now →</button>
        </div>
        <div class="promo-icon" style="background:#fff7ed;color:#ea580c;">📦</div>
      </div>
      <div class="promo-card">
        <div>
          <h4>Client Portal &amp; Instant Reservation</h4>
          <p>Clients order directly; stock reserves immediately until you accept.</p>
          <button class="promo-link blue" onclick="switchTab('orders')">Review Client Orders (${d.pending_orders || 0}) →</button>
        </div>
        <div class="promo-icon" style="background:#eff6ff;color:#2563eb;">🛒</div>
      </div>
    </div>

    <div class="section-bar">
      <h3>Business Overview</h3>
      <div class="last-updated">
        <span>Last updated: ${esc(d.last_updated || "Just now")}</span>
        <button class="btn btn-sm btn-outline" onclick="refreshDashboard()">↻ Refresh</button>
      </div>
    </div>

    <div class="overview-grid">
      <div class="ov-card ov-collect" onclick="state.billFilter='ALL';switchTab('bills')">
        <div class="ov-label">↓ To Collect (Delivered, Unpaid)</div>
        <div class="ov-value">${fmtINR(toCollect)}</div>
        <div class="ov-sub">B2B sales: ${fmtINR(b2bRevenue)} • B2C sales: ${fmtINR(b2cRevenue)}</div>
      </div>
      <div class="ov-card ov-pay" onclick="switchTab('purchases')">
        <div class="ov-label">↑ To Pay (Purchases, Expenses &amp; Labels)</div>
        <div class="ov-value">${fmtINR(d.to_pay)}</div>
        <div class="ov-sub">Purchases: ${fmtINR(d.purchase_total || 0)} • Expenses: ${fmtINR(d.expense_total || 0)}</div>
      </div>
      <div class="ov-card ov-bank" onclick="switchTab('reports')">
        <div class="ov-label">🏛 Total Collected (Paid)</div>
        <div class="ov-value">${fmtINR(totalCollected)}</div>
        <div class="ov-sub">${paidBills.length} invoices marked paid</div>
      </div>
    </div>

    <div class="dash-split">
      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Latest Transactions</h3>
          <button class="btn btn-sm btn-outline" onclick="switchTab('bills')">See All Transactions →</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Txn No</th><th>Party Name</th><th class="num">Amount</th></tr></thead>
            <tbody>${txnRows || `<tr><td colspan="5" style="color:#64748b;">No bills created yet. Use "+ Create Sales Invoice" to start.</td></tr>`}</tbody>
          </table>
        </div>
      </div>

      <div class="card" style="margin-bottom:0;">
        <div class="card-header"><h3>Quick Create &amp; Alerts</h3></div>
        <div class="quick-box">
          <div style="font-weight:700;margin-bottom:6px;">Create Invoice or Custom Quote</div>
          <div style="font-size:12px;color:#64748b;margin-bottom:12px;">Generate shareable public links &amp; OTP/paper delivery slips</div>
          <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" onclick="createInvoiceDirect()">+ Sales Invoice</button>
            <button class="btn btn-sm btn-outline" onclick="openCreatePurchaseModal()">+ Purchase</button>
            <button class="btn btn-sm btn-outline" onclick="openExpenseModal()">+ Expense</button>
            <button class="btn btn-sm btn-outline" onclick="openCreateQuoteModal()">+ Quote</button>
          </div>
        </div>
        <div style="margin-top:14px;">
          <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Low Stock Alerts (${lowItems.length})</div>
          ${lowHTML}
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="card-header">
        <h3>Sales Report Snapshot</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" onclick="fetchReport('weekly').then(()=>switchTab('reports'))">Weekly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('monthly').then(()=>switchTab('reports'))">Monthly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('quarterly').then(()=>switchTab('reports'))">Quarterly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('yearly').then(()=>switchTab('reports'))">Yearly</button>
        </div>
      </div>
      <div style="display:flex;gap:24px;flex-wrap:wrap;font-size:13px;">
        <div>B2B Sales: <strong>${fmtINR(b2bRevenue)}</strong></div>
        <div>B2C Sales: <strong>${fmtINR(b2cRevenue)}</strong></div>
        <div>Total Sales: <strong>${fmtINR(b2bRevenue + b2cRevenue)}</strong></div>
      </div>
    </div>`;
}
