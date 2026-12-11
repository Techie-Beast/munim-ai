/* Phase 3C Automated Bills: recurring invoice schedules, cadence previews & one-click invoice generation */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, resetDraftObject, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";

export const autoDraft = {};
export const autoItems = [];

export async function loadAutomatedBills() {
  try {
    const res = await api("/api/automated-bills");
    state.automatedBills = res.automated_bills || [];
  } catch (_) {}
}

export function renderAutomatedBills() {
  const list = state.automatedBills || [];
  const q = (state.autoSearch || "").trim().toLocaleLowerCase();
  const stF = state.autoStatusFilter || "ALL";
  const period = state.autoPeriod || "ALL";
  const filtered = list.filter((ab) => {
    const stOk = stF === "ALL" || ab.status === stF;
    const dtOk = dateMatchesPeriod(ab.next_run_date, period);
    const txtOk = !q || [ab.schedule_number, ab.schedule_name, ab.customer_name, ab.repeat_unit].join(" ").toLocaleLowerCase().includes(q);
    return stOk && dtOk && txtOk;
  });

  const activeCnt = list.filter((x) => x.status === "ACTIVE").length;
  const totalGenerated = list.reduce((s, x) => s + Number(x.generated_count || 0), 0);
  const canEdit = hasPerm("sales");

  const rows = filtered.map((ab) => `
    <tr>
      <td><strong>${esc(ab.schedule_number)}</strong><br><small class="muted">${esc(ab.schedule_name)}</small></td>
      <td><strong>${esc(ab.customer_name)}</strong>${ab.customer_gstin ? `<br><small class="muted">${esc(ab.customer_gstin)}</small>` : ""}</td>
      <td>Every ${ab.repeat_every_n} ${esc(ab.repeat_unit)}<br><small class="muted">Terms: ${ab.payment_terms_days}d</small></td>
      <td>${esc(formatBillDate(ab.next_run_date))}${ab.end_date ? `<br><small class="muted">Ends ${esc(formatBillDate(ab.end_date))}</small>` : ""}</td>
      <td class="num"><strong>${fmtINR(ab.grand_total)}</strong><br><small class="muted">${ab.generated_count} generated</small></td>
      <td><span class="badge ${ab.status === "ACTIVE" ? "badge-paid" : ab.status === "PAUSED" ? "badge-pending" : "badge-b2b"}">${esc(ab.status)}</span></td>
      <td>
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          ${canEdit && ab.status !== "COMPLETED" ? `<button class="btn btn-sm btn-primary" onclick="generateAutomatedBillNow(${ab.id})">Generate Now</button>` : ""}
          ${canEdit ? `<button class="btn btn-sm btn-outline" onclick="toggleAutomatedBillStatus(${ab.id}, '${ab.status === "ACTIVE" ? "PAUSED" : "ACTIVE"}')">${ab.status === "ACTIVE" ? "Pause" : "Resume"}</button>` : ""}
          ${canEdit ? `<button class="btn btn-sm btn-danger" onclick="deleteAutomatedBill(${ab.id})">Delete</button>` : ""}
        </div>
      </td>
    </tr>`).join("");

  return `
    <div class="topbar">
      <h2>Automated Bills (${list.length} Schedules)</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('bills')">Sales Invoices</button>
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="promo-grid promo-grid-3" style="margin-bottom:14px;">
      <div class="promo-card"><div><h4>Creating repeated bills?</h4><p>Automate weekly/monthly retainers &amp; recurring supply deliveries.</p></div><div class="promo-icon" style="background:#eef2ff;color:#4f46e5;">◷</div></div>
      <div class="promo-card"><div><h4>Active Schedules</h4><p><strong>${activeCnt}</strong> active templates ready to generate unified VT/IN bills.</p></div><div class="promo-icon" style="background:#ecfdf5;color:#15803d;">✓</div></div>
      <div class="promo-card"><div><h4>Invoices Generated</h4><p><strong>${totalGenerated}</strong> sales invoices generated from recurring schedules.</p></div><div class="promo-icon" style="background:#fff7ed;color:#d97706;">▤</div></div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search schedule #, party..." value="${esc(state.autoSearch || "")}" oninput="state.autoSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(period, "state.autoPeriod=this.value;renderApp()", "Next run date range")}
      <select aria-label="Schedule status filter" class="invoice-filter" onchange="state.autoStatusFilter=this.value;renderApp()">
        <option value="ALL">All Statuses</option>
        <option value="ACTIVE" ${stF === "ACTIVE" ? "selected" : ""}>Active</option>
        <option value="PAUSED" ${stF === "PAUSED" ? "selected" : ""}>Paused</option>
        <option value="COMPLETED" ${stF === "COMPLETED" ? "selected" : ""}>Completed</option>
      </select>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${list.length}</span>
      ${canEdit ? `<button class="btn btn-primary" onclick="openCreateAutomatedBillModal()">+ Create Automated Bill</button>` : ""}
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Schedule #</th><th>Party Name</th><th>Frequency</th><th>Next Run</th><th class="num">Amount</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="7" class="invoice-empty">No automated bills configured yet. Click "+ Create Automated Bill" to set up a recurring invoice.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openCreateAutomatedBillModal() {
  const today = new Date().toISOString().slice(0, 10);
  resetDraftObject(autoDraft, {
    schedule_name: "",
    customer_id: "",
    customer_name: "",
    customer_phone: "",
    customer_gstin: "",
    customer_state: state.settings?.business_state || "Haryana",
    customer_address: "",
    bill_type: "B2C",
    start_date: today,
    end_date: "",
    repeat_every_n: 1,
    repeat_unit: "Months",
    payment_terms_days: Number(state.settings?.default_due_days || 7),
    discount_amount: 0,
    auto_round_off: true,
    notes: "",
  });
  autoItems.length = 0;
  renderAutomatedBillModal();
}

export function renderAutomatedBillModal() {
  const partyOpts = (state.customers || []).slice().sort((a, b) => (a.company_name || a.name).localeCompare(b.company_name || b.name))
    .map((c) => `<option value="${c.id}" ${String(autoDraft.customer_id) === String(c.id) ? "selected" : ""}>${esc(c.company_name || c.name)}</option>`).join("");
  const prodOpts = [`<option value="">+ Add Catalog Item...</option>`, ...(state.products || []).map((p) => `<option value="${p.id}">${esc(p.name)} (${fmtINR(p.b2c_price || p.b2b_price)})</option>`)].join("");
  const estTotal = autoItems.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0) * (1 + Number(it.gst_rate || 0) / 100), 0);
  const itemRows = autoItems.map((it, i) => `<tr>
    <td><strong>${esc(it.item_name)}</strong></td>
    <td><input type="number" min="1" style="width:65px;" value="${it.qty}" oninput="autoItems[${i}].qty=Math.max(1,Number(this.value||1));renderAutomatedBillModal()" /></td>
    <td><input type="number" min="0" step="0.01" style="width:90px;" value="${it.unit_price}" oninput="autoItems[${i}].unit_price=Number(this.value||0);renderAutomatedBillModal()" /></td>
    <td class="num">${it.gst_rate}%</td>
    <td class="num">${fmtINR(it.qty * it.unit_price * (1 + it.gst_rate / 100))}</td>
    <td><button type="button" class="icon-action" onclick="autoItems.splice(${i},1);renderAutomatedBillModal()">×</button></td>
  </tr>`).join("");

  openModal("Create Automated Sales Invoice", `
    <form onsubmit="submitAutomatedBill(event)">
      <div class="form-grid">
        <div class="field"><label>Schedule Name</label><input value="${esc(autoDraft.schedule_name)}" oninput="autoDraft.schedule_name=this.value" placeholder="e.g. Monthly Water Supply" /></div>
        <div class="field"><label>Saved Party</label><select onchange="selectAutoParty(this.value)"><option value="">-- Choose Saved Party --</option>${partyOpts}</select></div>
        <div class="field"><label>Customer / Business Name *</label><input required value="${esc(autoDraft.customer_name)}" oninput="autoDraft.customer_name=this.value" /></div>
        <div class="field"><label>GSTIN ${autoDraft.bill_type === "B2B" ? "*" : ""}</label><input value="${esc(autoDraft.customer_gstin)}" oninput="autoDraft.customer_gstin=this.value;autoDraft.bill_type=this.value.trim()?'B2B':'B2C'" /></div>
      </div>
      <div class="card" style="background:#f8fafc;padding:10px 12px;margin:8px 0;">
        <strong style="font-size:12.5px;">Recurring Schedule</strong>
        <div class="form-grid" style="margin-top:6px;">
          <div class="field"><label>Start Date *</label><input type="date" required value="${esc(autoDraft.start_date)}" onchange="autoDraft.start_date=this.value" /></div>
          <div class="field"><label>End Date (Optional)</label><input type="date" value="${esc(autoDraft.end_date)}" onchange="autoDraft.end_date=this.value" /></div>
          <div class="field"><label>Repeat Every *</label>
            <div style="display:flex;gap:6px;">
              <input type="number" min="1" style="width:70px;" value="${autoDraft.repeat_every_n}" oninput="autoDraft.repeat_every_n=Math.max(1,parseInt(this.value||1,10))" />
              <select style="flex:1;" onchange="autoDraft.repeat_unit=this.value">
                ${["Days", "Weeks", "Months", "Years"].map((u) => `<option ${autoDraft.repeat_unit === u ? "selected" : ""}>${u}</option>`).join("")}
              </select>
            </div>
          </div>
          <div class="field"><label>Payment Terms (Days)</label><input type="number" min="0" value="${autoDraft.payment_terms_days}" oninput="autoDraft.payment_terms_days=parseInt(this.value||7,10)" /></div>
        </div>
        <small class="muted">Note: Invoice numbers (<code>VT/IN/...</code>) are assigned automatically when each invoice is generated.</small>
      </div>
      <div class="card" style="padding:10px 12px;">
        <div class="card-header" style="margin-bottom:8px;">
          <h3 style="font-size:13px;">Template Items (${autoItems.length})</h3>
          <select style="max-width:250px;" onchange="if(this.value){addAutoItem(this.value);this.value='';}">${prodOpts}</select>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Item</th><th>Qty</th><th>Rate ₹</th><th class="num">GST %</th><th class="num">Total</th><th></th></tr></thead><tbody>${itemRows || `<tr><td colspan="6" class="invoice-empty">Select at least one item from the catalog above.</td></tr>`}</tbody></table></div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;flex-wrap:wrap;gap:8px;">
        <strong>Recurring Total: ${fmtINR(estTotal)}</strong>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
          <button type="submit" class="btn btn-primary" ${!autoItems.length ? "disabled" : ""}>Save Automated Bill</button>
        </div>
      </div>
    </form>`);
}

export function selectAutoParty(cid) {
  const c = (state.customers || []).find((x) => String(x.id) === String(cid));
  if (!c) return;
  Object.assign(autoDraft, {
    customer_id: String(c.id),
    customer_name: c.company_name || c.name,
    customer_phone: c.phone || "",
    customer_gstin: c.gstin || "",
    customer_state: c.state || state.settings?.business_state || "Haryana",
    customer_address: c.address || "",
    bill_type: c.gstin ? "B2B" : "B2C",
  });
  renderAutomatedBillModal();
}

export function addAutoItem(pid) {
  const p = (state.products || []).find((x) => String(x.id) === String(pid));
  if (!p) return;
  autoItems.push({ product_id: p.id, sku: p.sku, item_name: p.name, hsn_code: p.hsn_code, unit: p.unit, qty: 1, unit_price: Number(p.b2c_price || p.b2b_price || 0), gst_rate: Number(p.gst_rate || 0) });
  renderAutomatedBillModal();
}

export async function submitAutomatedBill(e) {
  e.preventDefault();
  try {
    const res = await api("/api/automated-bills", { method: "POST", body: JSON.stringify({ ...autoDraft, items: autoItems }) });
    closeModal();
    toast(`Automated schedule ${res.schedule_number} saved!`);
    await loadAutomatedBills();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function generateAutomatedBillNow(id) {
  try {
    const res = await api(`/api/automated-bills/${id}/generate`, { method: "POST", body: JSON.stringify({}) });
    toast(`Generated ${res.bill_number}! Next run: ${res.next_run_date}`);
    await Promise.all([loadAutomatedBills(), triggerLoadAll()]);
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function toggleAutomatedBillStatus(id, status) {
  try {
    await api(`/api/automated-bills/${id}/status`, { method: "POST", body: JSON.stringify({ status }) });
    await loadAutomatedBills();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deleteAutomatedBill(id) {
  if (!window.confirm("Delete this automated billing schedule?")) return;
  try {
    await api(`/api/automated-bills/${id}`, { method: "DELETE" });
    toast("Automated schedule deleted.");
    await loadAutomatedBills();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
