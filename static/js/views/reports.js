/* Reports and manufacturer label printing cost views */
import { api, closeModal, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";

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
  return `
    <div class="topbar">
      <h2>Bills &amp; Stock Reports</h2>
      <a class="btn btn-outline" href="/api/reports?period=${esc(r?.period || "monthly")}&start_date=${esc(r?.start_date || "")}&end_date=${esc(r?.end_date || "")}&export=csv" onclick="event.preventDefault();downloadReportCSV()">Export CSV</a>
    </div>
    <div class="tabs">
      ${[["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"]]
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
    <div class="card">
      <div class="card-header"><h3>Stock Movement Summary</h3></div>
      <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>Movement</th><th class="num">Total Qty</th></tr></thead><tbody>${stockRows || `<tr><td colspan="4" style="color:#64748b;">No stock movements in this period.</td></tr>`}</tbody></table></div>
    </div>`;
}

export async function downloadReportCSV() {
  const r = state.report;
  const qs = new URLSearchParams({ period: r.period, start_date: r.start_date, end_date: r.end_date, export: "csv" });
  const res = await fetch(`/api/reports?${qs}`, { headers: { Authorization: `Bearer ${state.token}` } });
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `vanyabill_report_${r.start_date}_to_${r.end_date}.csv`;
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
      <h2>Manufacturer One-Time Label Printing Costs</h2>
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
