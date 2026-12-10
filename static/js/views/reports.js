/* Reports (Sales & GST, Purchases & Expenses, Stock Summary, Party Outstanding) and label costs */
import { api, closeModal, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate } from "../print.js";
import { getPartyRegister } from "./parties.js";

let activeReportTab = "sales_gst";

export function setReportTab(tab) {
  activeReportTab = tab;
  triggerRender();
}

export async function fetchReport(period, start = "", end = "") {
  const qs = new URLSearchParams({ period });
  if (start && end) { qs.set("start_date", start); qs.set("end_date", end); }
  state.report = await api(`/api/reports?${qs.toString()}`);
  triggerRender();
}

export function renderReports() {
  const r = state.report;
  const s = r?.summary || {};
  const stockRows = (r?.stock_movements || [])
    .map((m) => `<tr><td>${esc(m.sku)}</td><td>${esc(m.name)}</td><td><span class="badge badge-b2b">${esc(m.change_type)}</span></td><td class="num">${m.total_qty}</td></tr>`)
    .join("");

  let tabContent = "";
  if (activeReportTab === "purchases_expenses") {
    const pRows = (r?.purchases || []).map((p) => `<tr>
      <td>${esc(formatBillDate(p.purchase_date))}</td>
      <td><strong>${esc(p.purchase_number)}</strong></td>
      <td>${esc(p.supplier_name)}</td>
      <td class="num">${fmtINR(p.gst_total)}</td>
      <td class="num"><strong>${fmtINR(p.grand_total)}</strong></td>
      <td><span class="badge ${p.payment_status === "PAID" ? "badge-paid" : "badge-unpaid"}">${esc(p.payment_status)}</span></td>
    </tr>`).join("");
    const eRows = (r?.expenses || []).map((e) => `<tr>
      <td>${esc(formatBillDate(e.expense_date))}</td>
      <td><strong>${esc(e.expense_number)}</strong></td>
      <td>${esc(e.category)}</td>
      <td>${esc(e.party_name || "—")}</td>
      <td class="num">${fmtINR(e.gst_amount)}</td>
      <td class="num"><strong>${fmtINR(e.total_amount)}</strong></td>
    </tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header">
          <h3>Purchase Invoices (${(r?.purchases || []).length})</h3>
          <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('purchases_csv')">Export Purchases CSV</button>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Purchase #</th><th>Supplier</th><th class="num">Input GST</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>${pRows || `<tr><td colspan="6" class="invoice-empty">No purchases in this period.</td></tr>`}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-header">
          <h3>Expenses (${(r?.expenses || []).length})</h3>
          <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('expenses_csv')">Export Expenses CSV</button>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Expense #</th><th>Category</th><th>Vendor</th><th class="num">GST Input</th><th class="num">Total</th></tr></thead><tbody>${eRows || `<tr><td colspan="6" class="invoice-empty">No expenses in this period.</td></tr>`}</tbody></table></div>
      </div>`;
  } else if (activeReportTab === "stock_summary") {
    const valRows = state.products.map((p) => {
      const price = Number(p.b2c_price || p.b2b_price || 0);
      const val = Number(p.stock_qty || 0) * price;
      return `<tr>
        <td><strong>${esc(p.sku)}</strong></td>
        <td>${esc(p.name)}</td>
        <td>${esc(p.hsn_code || "—")}</td>
        <td class="num">${p.stock_qty}</td>
        <td class="num">${p.reserved_qty}</td>
        <td class="num">${p.available_qty}</td>
        <td class="num">${fmtINR(price)}</td>
        <td class="num"><strong>${fmtINR(val)}</strong></td>
      </tr>`;
    }).join("");
    const totalStockVal = state.products.reduce((sum, p) => sum + Number(p.stock_qty || 0) * Number(p.b2c_price || p.b2b_price || 0), 0);
    const totalUnits = state.products.reduce((sum, p) => sum + Number(p.stock_qty || 0), 0);
    tabContent = `
      <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));">
        <div class="kpi-card"><div class="label">Total Physical Units</div><div class="value">${totalUnits}</div></div>
        <div class="kpi-card"><div class="label">Estimated Inventory Value (at Selling Price)</div><div class="value">${fmtINR(totalStockVal)}</div></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Live Stock Valuation</h3></div>
        <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>HSN</th><th class="num">Physical</th><th class="num">Reserved</th><th class="num">Available</th><th class="num">Selling Price</th><th class="num">Value</th></tr></thead><tbody>${valRows || `<tr><td colspan="8" class="invoice-empty">No products in inventory.</td></tr>`}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Stock Movement Summary (${esc(r?.start_date)} to ${esc(r?.end_date)})</h3></div>
        <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>Movement</th><th class="num">Total Qty</th></tr></thead><tbody>${stockRows || `<tr><td colspan="4" style="color:#64748b;">No stock movements in this period.</td></tr>`}</tbody></table></div>
      </div>`;
  } else if (activeReportTab === "party_outstanding") {
    const parties = getPartyRegister().filter((p) => p.outstanding > 0 || p.payable > 0);
    const rows = parties.map((p) => `<tr>
      <td><strong>${esc(p.name)}</strong></td>
      <td>${esc(p.role)} · ${esc(p.type)}</td>
      <td>${esc(p.customer?.phone || p.client?.phone || "—")}</td>
      <td class="num">${p.collectible > 0 ? fmtINR(p.collectible) : "—"}</td>
      <td class="num">${p.outstanding > 0 ? fmtINR(p.outstanding) : "—"}</td>
      <td class="num">${p.payable > 0 ? fmtINR(p.payable) : "—"}</td>
    </tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header"><h3>Party Wise Outstanding Balances (${parties.length})</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Party</th><th>Role</th><th>Phone</th><th class="num">Delivered To Collect</th><th class="num">Total Receivable</th><th class="num">To Pay</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="invoice-empty">No outstanding receivables or payables.</td></tr>`}</tbody></table></div>
      </div>`;
  } else {
    const billRows = (r?.bills || []).map((b) => `<tr>
      <td>${esc(formatBillDate(b.bill_date))}</td>
      <td><strong>${esc(b.bill_number)}</strong></td>
      <td><span class="badge ${b.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(b.bill_type)}</span></td>
      <td>${esc(b.customer_name)}</td>
      <td class="num">${fmtINR(b.gst_total)}</td>
      <td class="num"><strong>${fmtINR(b.grand_total)}</strong></td>
      <td class="num">${fmtINR(billOutstandingAmount(b))}</td>
    </tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header">
          <h3>Sales &amp; GST Register (${(r?.bills || []).length} invoices${s.imported_sales_count ? ` · ${s.imported_sales_count} historical: ${fmtINR(s.imported_sales_total)}` : ""})</h3>
          <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('csv')">Export Sales CSV</button>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice #</th><th>Type</th><th>Party</th><th class="num">GST</th><th class="num">Total</th><th class="num">Balance</th></tr></thead><tbody>${billRows || `<tr><td colspan="7" class="invoice-empty">No sales invoices in this period.</td></tr>`}</tbody></table></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>Stock Movement Summary</h3></div>
        <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>Movement</th><th class="num">Total Qty</th></tr></thead><tbody>${stockRows || `<tr><td colspan="4" style="color:#64748b;">No stock movements in this period.</td></tr>`}</tbody></table></div>
      </div>`;
  }

  return `
    <div class="topbar">
      <h2>Business &amp; GST Reports</h2>
      <a class="btn btn-outline" href="/api/reports?period=${esc(r?.period || "monthly")}&start_date=${esc(r?.start_date || "")}&end_date=${esc(r?.end_date || "")}&export=csv" onclick="event.preventDefault();downloadReportCSV('csv')">Export Sales CSV</a>
    </div>
    <div class="tabs">
      ${[["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"], ["all", "All Time"]]
        .map(([k, lbl]) => `<button class="tab-btn ${r?.period === k ? "active" : ""}" onclick="fetchReport('${k}')">${lbl}</button>`)
        .join("")}
    </div>
    <div class="card">
      <div style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">
        <div class="field" style="margin:0;"><label>Custom Start</label><input id="rep-start" type="date" value="${esc(r?.start_date || "")}" /></div>
        <div class="field" style="margin:0;"><label>Custom End</label><input id="rep-end" type="date" value="${esc(r?.end_date || "")}" /></div>
        <button class="btn btn-primary" onclick="fetchReport('custom', document.getElementById('rep-start').value, document.getElementById('rep-end').value)">Apply Custom Range</button>
      </div>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="label">Total Revenue (${esc(r?.start_date)} to ${esc(r?.end_date)})</div><div class="value">${fmtINR(s.total_revenue)}</div></div>
      <div class="kpi-card"><div class="label">Purchases (${s.purchases_count || 0} bills)</div><div class="value">${fmtINR(s.purchases_total)}</div></div>
      <div class="kpi-card"><div class="label">Expenses (${s.expenses_count || 0})</div><div class="value">${fmtINR(s.expenses_total)}</div></div>
      <div class="kpi-card"><div class="label">Net GST (Out ${fmtINR(s.gst_collected)} − ITC ${fmtINR((s.purchase_gst_itc || 0) + (s.expense_gst_itc || 0))})</div><div class="value">${fmtINR(s.net_gst_liability)}</div></div>
    </div>
    <div class="tabs">
      ${[["sales_gst", "Sales & GST"], ["purchases_expenses", "Purchases & Expenses"], ["stock_summary", "Stock Summary"], ["party_outstanding", "Party Outstanding"]]
        .map(([k, lbl]) => `<button class="tab-btn ${activeReportTab === k ? "active" : ""}" onclick="setReportTab('${k}')">${lbl}</button>`)
        .join("")}
    </div>
    ${tabContent}`;
}

export async function downloadReportCSV(exportKind = "csv") {
  const r = state.report;
  const qs = new URLSearchParams({ period: r.period, start_date: r.start_date, end_date: r.end_date, export: exportKind });
  const res = await fetch(`/api/reports?${qs}`, { headers: { Authorization: `Bearer ${state.token}` } });
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `billeez_${exportKind}_${r.start_date}_to_${r.end_date}.csv`;
  a.click();
}

export function renderMfgCosts() {
  const rows = state.mfgCosts
    .map(
      (c) => `
      <tr>
        <td>${esc(c.cost_date)}</td>
        <td><strong>${esc(c.manufacturer_name)}</strong><br><small>Inv: ${esc(c.invoice_number || "-")}</small></td>
        <td>${esc(c.description)}</td>
        <td class="num"><strong>${fmtINR(c.amount)}</strong></td>
        <td>${esc(c.client_name || "-")}</td>
        <td><span class="badge ${c.billed_to_client ? "badge-paid" : "badge-pending"}">${c.billed_to_client ? "Billed to Client" : "Unbilled"}</span></td>
      </tr>`
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Manufacturer Label Printing Costs (${state.mfgCosts.length})</h2>
      <button class="btn btn-primary" onclick="openMfgCostModal()">+ Log Manufacturer Invoice</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Manufacturer / Inv #</th><th>Description</th><th class="num">Amount</th><th>Client</th><th>Status</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No manufacturer label costs logged yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openMfgCostModal() {
  openModal(
    "Log Manufacturer Label Printing Cost",
    `<form onsubmit="submitMfgCost(event)">
       <div class="form-grid">
         <div class="field"><label>Manufacturer Name *</label><input id="m-name" required /></div>
         <div class="field"><label>Manufacturer Invoice #</label><input id="m-inv" /></div>
         <div class="field"><label>Amount (₹) *</label><input id="m-amt" type="number" step="0.01" required /></div>
         <div class="field"><label>Date</label><input id="m-date" type="date" value="${new Date().toISOString().slice(0, 10)}" /></div>
         <div class="field"><label>Client Name (if pass-through)</label><input id="m-client" /></div>
         <div class="field"><label>Already Billed to Client?</label><select id="m-billed"><option value="0">No</option><option value="1">Yes</option></select></div>
       </div>
       <div class="field"><label>Description *</label><input id="m-desc" required placeholder="e.g. Custom 200ml & 250ml cylinder / label setup" /></div>
       <button class="btn btn-primary" type="submit">Save Manufacturer Cost</button>
     </form>`
  );
}

export async function submitMfgCost(e) {
  e.preventDefault();
  try {
    await api("/api/manufacturer-costs", {
      method: "POST",
      body: JSON.stringify({
        manufacturer_name: document.getElementById("m-name").value,
        invoice_number: document.getElementById("m-inv").value,
        amount: parseFloat(document.getElementById("m-amt").value),
        cost_date: document.getElementById("m-date").value,
        client_name: document.getElementById("m-client").value,
        billed_to_client: document.getElementById("m-billed").value === "1",
        description: document.getElementById("m-desc").value,
      }),
    });
    closeModal();
    toast("Manufacturer cost logged!");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
