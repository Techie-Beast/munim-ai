/* Dashboard view — Business Overview, SVG Charts, AI Scan promo card, and Latest Transactions */
import { esc, fmtINR, hasPerm, isAiScanEnabled, maskINR, state, toast, triggerLoadAll, triggerRender } from "../state.js";

export async function refreshDashboard() {
  await triggerLoadAll();
  triggerRender();
  toast("Dashboard refreshed");
}

export function toggleOverviewPrivacy() {
  state.hideOverviewBalances = !state.hideOverviewBalances;
  localStorage.setItem("billeez_hide_balances", state.hideOverviewBalances ? "1" : "0");
  triggerRender();
}

function fmtShortINR(val) {
  const n = Number(val || 0);
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(0)}K`;
  return `₹${Math.round(n)}`;
}

export function selectDashChartBar(idx) {
  state.dashChartSelectedIdx = Number(idx);
  triggerRender();
}

function renderSalesPurchasesChart(series, hidden, modeLabel) {
  if (!series || !series.length) {
    return `<div class="chart-empty">Create sales or purchase invoices to see ${esc(modeLabel)} trends.</div>`;
  }
  const w = 480;
  const h = 210;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxVal = Math.max(100, ...series.flatMap((s) => [Number(s.sales || 0), Number(s.purchases || 0) + Number(s.expenses || 0)]));
  const selIdx = state.dashChartSelectedIdx != null && series[state.dashChartSelectedIdx]
    ? Number(state.dashChartSelectedIdx)
    : series.length - 1;
  const activeItem = series[selIdx];

  const gridLines = [0, 0.5, 1].map((frac) => {
    const y = padT + plotH * (1 - frac);
    const val = maxVal * frac;
    return `
      <line x1="${padL}" y1="${y.toFixed(1)}" x2="${w - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="3 3" />
      <text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#64748b">${hidden ? "••" : esc(fmtShortINR(val))}</text>`;
  }).join("");

  const groupW = plotW / series.length;
  const barW = Math.min(24, Math.max(10, groupW * 0.28));
  const bars = series.map((item, idx) => {
    const cx = padL + groupW * idx + groupW / 2;
    const gx = padL + groupW * idx;
    const isSel = idx === selIdx;
    const salesVal = Number(item.sales || 0);
    const outVal = Number(item.purchases || 0) + Number(item.expenses || 0);
    const salesH = (salesVal / maxVal) * plotH;
    const outH = (outVal / maxVal) * plotH;
    const salesY = padT + plotH - salesH;
    const outY = padT + plotH - outH;
    return `
      <g style="cursor:pointer;" onclick="selectDashChartBar(${idx})">
        <rect x="${gx.toFixed(1)}" y="${padT}" width="${groupW.toFixed(1)}" height="${plotH}" rx="6" fill="${isSel ? "#eef2ff" : "transparent"}" />
        <rect x="${(cx - barW - 2).toFixed(1)}" y="${salesY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(3, salesH).toFixed(1)}" rx="4" fill="${isSel ? "#3730a3" : "#4f46e5"}">
          <title>${esc(item.label)} Sales: ${fmtINR(salesVal)}</title>
        </rect>
        <rect x="${(cx + 2).toFixed(1)}" y="${outY.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(3, outH).toFixed(1)}" rx="4" fill="${isSel ? "#c2410c" : "#f97316"}">
          <title>${esc(item.label)} Purchases + Expenses: ${fmtINR(outVal)}</title>
        </rect>
        <text x="${cx.toFixed(1)}" y="${h - 10}" text-anchor="middle" font-size="11" font-weight="${isSel ? "700" : "400"}" fill="${isSel ? "#1e1b4b" : "#475569"}">${esc(item.label)}</text>
      </g>`;
  }).join("");

  const actOut = Number(activeItem.purchases || 0) + Number(activeItem.expenses || 0);
  const subTxt = activeItem.start && activeItem.end
    ? `${activeItem.start} → ${activeItem.end}`
    : (activeItem.date || activeItem.month || activeItem.label);

  return `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;border-radius:7px;background:#f8fafc;border:1px solid #e2e8f0;margin-bottom:8px;font-size:12px;">
      <span><strong>${esc(subTxt)}</strong></span>
      <span>Sales: <strong style="color:#4338ca;">${maskINR(activeItem.sales || 0, hidden)}</strong> · Purchases &amp; Exp: <strong style="color:#ea580c;">${maskINR(actOut, hidden)}</strong></span>
    </div>
    <svg viewBox="0 0 ${w} ${h}" class="dash-svg" role="img" aria-label="Sales versus Purchases and Expenses bar chart">
      ${gridLines}
      <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#cbd5e1" />
      ${bars}
    </svg>
    <div class="chart-legend">
      <span><i class="legend-dot" style="background:#4f46e5;"></i> Sales</span>
      <span><i class="legend-dot" style="background:#f97316;"></i> Purchases &amp; Expenses</span>
      <span class="muted" style="margin-left:auto;font-size:11px;">Tap any bar for details</span>
    </div>`;
}

function renderCollectionDonut(collected, toCollect, paidCount, partialCount, unpaidCount, hidden) {
  const total = Math.max(0.01, collected + toCollect);
  const collectedPct = Math.round((collected / total) * 100);
  const pendingPct = 100 - collectedPct;
  const r = 52;
  const circ = 2 * Math.PI * r;
  const dash = (collected / total) * circ;

  return `
    <div class="donut-wrap">
      <svg viewBox="0 0 140 140" class="donut-svg" role="img" aria-label="Collected versus To Collect breakdown">
        <circle cx="70" cy="70" r="${r}" fill="none" stroke="#fed7aa" stroke-width="18" />
        <circle cx="70" cy="70" r="${r}" fill="none" stroke="#16a34a" stroke-width="18"
          stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"
          transform="rotate(-90 70 70)" stroke-linecap="butt" />
        <text x="70" y="67" text-anchor="middle" font-size="18" font-weight="800" fill="#0f172a">${collectedPct}%</text>
        <text x="70" y="83" text-anchor="middle" font-size="10.5" fill="#64748b">Collected</text>
      </svg>
      <div class="donut-stats">
        <div class="donut-stat-row" style="cursor:pointer;" onclick="${hasPerm("view_sales") ? `state.billPaymentFilter='PAID';switchTab('bills')` : ""}">
          <span><i class="legend-dot" style="background:#16a34a;"></i> Collected (${paidCount} paid${partialCount ? `, ${partialCount} partial` : ""})</span>
          <strong>${maskINR(collected, hidden)}</strong>
        </div>
        <div class="donut-stat-row" style="cursor:pointer;" onclick="${hasPerm("view_sales") ? `state.billPaymentFilter='UNPAID';switchTab('bills')` : ""}">
          <span><i class="legend-dot" style="background:#ea580c;"></i> Pending To Collect (${pendingPct}% • ${unpaidCount + partialCount} bills)</span>
          <strong>${maskINR(toCollect, hidden)}</strong>
        </div>
      </div>
    </div>`;
}

export function renderDashboard() {
  const d = state.dashboard || {};
  const hidden = state.hideOverviewBalances;
  const bills = (state.bills || []).filter((b) => (b.status || "ACTIVE") !== "CANCELLED");
  const aiEnabled = isAiScanEnabled();

  const hasBillsLoaded = bills.length > 0;
  const toCollect = hasBillsLoaded
    ? bills.reduce((sum, b) => sum + Math.max(0, Number(b.grand_total || 0) - Number(b.amount_received || 0) - Number(b.settlement_discount || 0)), 0)
    : Number(d.to_collect || 0);
  const totalCollected = hasBillsLoaded
    ? bills.reduce((sum, b) => sum + Number(b.amount_received || 0), 0)
    : Number(d.total_collected || 0);
  const b2bRevenue = hasBillsLoaded
    ? bills.filter((b) => b.bill_type === "B2B").reduce((sum, b) => sum + Number(b.grand_total || 0), 0)
    : Number(d.b2b_revenue || 0);
  const b2cRevenue = hasBillsLoaded
    ? bills.filter((b) => b.bill_type === "B2C").reduce((sum, b) => sum + Number(b.grand_total || 0), 0)
    : Number(d.b2c_revenue || 0);
  const paidCount = hasBillsLoaded
    ? bills.filter((b) => b.payment_status === "PAID").length
    : Number(d.paid_bill_count || 0);
  const partialCount = hasBillsLoaded
    ? bills.filter((b) => b.payment_status === "PARTIAL").length
    : Number(d.partial_bill_count || 0);
  const unpaidCount = hasBillsLoaded
    ? bills.filter((b) => b.payment_status === "UNPAID").length
    : Number(d.unpaid_bill_count || 0);

  const txns = (hasBillsLoaded ? bills : (d.latest_transactions || [])).slice(0, 7);
  const txnRows = txns
    .map(
      (t) => `
      <tr style="cursor:pointer;" onclick="openBillDetail(${t.id})">
        <td>${esc(t.bill_date)}</td>
        <td class="hide-mobile-col"><span class="badge ${t.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(t.bill_type)}</span></td>
        <td><strong>${esc(t.bill_number)}</strong></td>
        <td>${esc(t.customer_name)}</td>
        <td><span class="badge ${t.payment_status === "PAID" ? "badge-paid" : t.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${esc(t.payment_status)}</span></td>
        <td class="num"><strong>${fmtINR(t.grand_total)}</strong></td>
      </tr>`
    )
    .join("");

  const chartMode = state.dashChartMode || "monthly";
  const activeSeries = chartMode === "daily"
    ? (d.daily_sales_series || [])
    : chartMode === "weekly"
      ? (d.weekly_sales_series || [])
      : (d.sales_vs_purchases_series || []);

  const lowItems = (d.low_stock_items && d.low_stock_items.length)
    ? d.low_stock_items
    : (state.products || []).filter((p) => p.item_type !== "SERVICE" && Number(p.available_qty ?? (p.stock_qty - p.reserved_qty)) <= Number(p.low_stock_threshold ?? 10));
  const lowHTML = lowItems.length
    ? lowItems.slice(0, 7).map((p) => `<button type="button" class="party-list-row" style="width:100%;border-radius:7px;margin-bottom:4px;border:1px solid #f1f5f9;" onclick="${hasPerm("inventory") ? `state.inventorySelectedId=${p.id};state.inventoryDetailTab='stock';state.inventoryLowStockOnly=true;switchTab('inventory')` : `toast('Ask Inventory Manager to restock')`}">
        <span><strong>${esc(p.sku)}</strong> — ${esc(p.name)}</span>
        <span class="badge badge-low">${p.available_qty ?? (Number(p.stock_qty || 0) - Number(p.reserved_qty || 0))} left →</span>
      </button>`).join("")
    : `<p style="color:#15803d;font-size:12.5px;margin:0;padding:8px 0;">All SKUs are well stocked.</p>`;

  const aiCard = aiEnabled
    ? `<div class="promo-card">
        <div>
          <h4>AI Bill Scan Active (Gemini)</h4>
          <p>Upload purchase or expense PDFs/photos to auto-fill GST &amp; line items.</p>
          ${hasPerm("purchases") ? `<button class="promo-link blue" onclick="switchTab('purchases')">Scan Purchase Bill →</button>` : `<span class="badge badge-paid">Enabled</span>`}
        </div>
        <div class="promo-icon" style="background:#ecfdf5;color:#15803d;">✨</div>
      </div>`
    : `<div class="promo-card promo-addon">
        <div>
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <h4 style="margin:0;">AI Smart Bill Scan</h4>
            <span class="badge badge-partial">Add-On</span>
          </div>
          <p>Auto-extract party GSTIN, HSN &amp; items from bill photos/PDFs using Gemini AI.</p>
          ${hasPerm("settings")
            ? `<button class="promo-link orange" onclick="state.settingsTab='company';switchTab('settings')">Enable with Gemini Key →</button>`
            : `<span style="font-size:12px;color:#64748b;">Ask your Business Admin to activate Gemini AI Key</span>`}
        </div>
        <div class="promo-icon" style="background:#fef3c7;color:#d97706;">✨</div>
      </div>`;

  return `
    <div class="topbar">
      <h2>Dashboard</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        ${hasPerm("sales") || hasPerm("inventory") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('orders')">Client Orders (${d.pending_orders || 0})</button>` : ""}
        ${hasPerm("sales") ? `<button class="btn btn-sm btn-primary" onclick="createInvoiceDirect()">+ Create Sales Invoice</button>` : ""}
      </div>
    </div>

    <div class="promo-grid promo-grid-3">
      <div class="promo-card">
        <div>
          <h4>Live Inventory &amp; On-the-Fly Stock</h4>
          <p>Track physical vs. reserved stock. Replenish SKUs even mid-invoice.</p>
          ${hasPerm("inventory") ? `<button class="promo-link orange" onclick="switchTab('inventory')">Manage Inventory Now →</button>` : `<span style="font-size:12px;color:#64748b;">${(state.products || []).length} active SKUs</span>`}
        </div>
        <div class="promo-icon" style="background:#fff7ed;color:#ea580c;">📦</div>
      </div>
      <div class="promo-card">
        <div>
          <h4>Client Portal &amp; Instant Reservation</h4>
          <p>Clients order directly; stock reserves immediately until you accept.</p>
          ${hasPerm("sales") || hasPerm("inventory") ? `<button class="promo-link blue" onclick="switchTab('orders')">Review Client Orders (${d.pending_orders || 0}) →</button>` : `<button class="promo-link blue" onclick="switchTab('customers')">View Parties →</button>`}
        </div>
        <div class="promo-icon" style="background:#eff6ff;color:#2563eb;">🛒</div>
      </div>
      ${aiCard}
    </div>

    <div class="section-bar">
      <div style="display:flex;align-items:center;gap:10px;">
        <h3>Business Overview</h3>
        <button class="btn btn-sm btn-outline" onclick="toggleOverviewPrivacy()" title="${hidden ? "Show financial figures" : "Hide financial figures"}">${hidden ? "👁 Show" : "🙈 Hide"}</button>
      </div>
      <div class="last-updated">
        <span>Last updated: ${esc(d.last_updated || "Just now")}</span>
        <button class="btn btn-sm btn-outline" onclick="refreshDashboard()">↻ Refresh</button>
      </div>
    </div>

    <div class="overview-grid">
      <div class="ov-card ov-collect" onclick="${hasPerm("parties") ? `state.partyFilter='TO_COLLECT';switchTab('customers')` : hasPerm("view_sales") ? `state.billPaymentFilter='UNPAID';switchTab('bills')` : ""}">
        <div class="ov-label">↓ To Collect (${unpaidCount + partialCount} invoices)</div>
        <div class="ov-value">${maskINR(toCollect, hidden)}</div>
        <div class="ov-sub">B2B: ${maskINR(b2bRevenue, hidden)} • B2C: ${maskINR(b2cRevenue, hidden)}</div>
      </div>
      <div class="ov-card ov-pay" onclick="${hasPerm("parties") ? `state.partyFilter='TO_PAY';switchTab('customers')` : hasPerm("purchases") ? `switchTab('purchases')` : ""}">
        <div class="ov-label">↑ To Pay (Purchases, Expenses &amp; Labels)</div>
        <div class="ov-value">${maskINR(d.to_pay, hidden)}</div>
        <div class="ov-sub">Purchases: ${maskINR(d.purchase_total || 0, hidden)} • Expenses: ${maskINR(d.expense_total || 0, hidden)}</div>
      </div>
      <div class="ov-card ov-bank" onclick="${hasPerm("reports") || hasPerm("sales") ? `switchTab('cash_bank')` : hasPerm("view_sales") ? `state.billPaymentFilter='PAID';switchTab('bills')` : ""}">
        <div class="ov-label">🏛 Cash &amp; Bank (${paidCount} paid • ${bills.length || d.total_bills || 0} bills)</div>
        <div class="ov-value">${maskINR(state.cashBank?.total_balance ?? totalCollected, hidden)}</div>
        <div class="ov-sub">Collected: ${maskINR(totalCollected, hidden)} • Click for Cash &amp; Bank →</div>
      </div>
    </div>

    <div class="charts-grid">
      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Sales vs. Purchases &amp; Expenses</h3>
          <span class="tax-mode-pill">
            <button type="button" class="${chartMode === "daily" ? "active" : ""}" onclick="state.dashChartMode='daily';state.dashChartSelectedIdx=null;triggerRender()">Daily</button>
            <button type="button" class="${chartMode === "weekly" ? "active" : ""}" onclick="state.dashChartMode='weekly';state.dashChartSelectedIdx=null;triggerRender()">Weekly</button>
            <button type="button" class="${chartMode === "monthly" ? "active" : ""}" onclick="state.dashChartMode='monthly';state.dashChartSelectedIdx=null;triggerRender()">Monthly</button>
          </span>
        </div>
        ${renderSalesPurchasesChart(activeSeries, hidden, chartMode)}
      </div>
      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Collection Health (Paid vs. To Collect)</h3>
          <span style="font-size:12px;color:#64748b;">${bills.length || d.total_bills || 0} total invoices</span>
        </div>
        ${renderCollectionDonut(totalCollected, toCollect, paidCount, partialCount, unpaidCount, hidden)}
      </div>
    </div>

    <div class="dash-split" style="margin-top:16px;">
      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Latest Transactions</h3>
          ${hasPerm("view_sales") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('bills')">See All Invoices →</button>` : ""}
        </div>
        <div class="table-wrap">
          <table class="compact-mobile-table">
            <thead><tr><th>Date</th><th class="hide-mobile-col">Type</th><th>Invoice #</th><th>Party Name</th><th>Status</th><th class="num">Amount</th></tr></thead>
            <tbody>${txnRows || `<tr><td colspan="6" style="color:#64748b;">No bills created yet.</td></tr>`}</tbody>
          </table>
        </div>
      </div>

      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Low Stock Alerts (${lowItems.length})</h3>
          ${hasPerm("inventory") ? `<button class="btn btn-sm btn-outline" onclick="state.inventoryLowStockOnly=true;state.inventorySelectedId=null;switchTab('inventory')">Manage Stock →</button>` : ""}
        </div>
        <div>
          ${lowHTML}
        </div>
        ${lowItems.length > 7 && hasPerm("inventory") ? `<button type="button" class="btn btn-sm btn-outline" style="width:100%;justify-content:center;margin-top:8px;" onclick="state.inventoryLowStockOnly=true;state.inventorySelectedId=null;switchTab('inventory')">View all ${lowItems.length} low-stock SKUs in Inventory →</button>` : ""}
      </div>
    </div>`;
}
