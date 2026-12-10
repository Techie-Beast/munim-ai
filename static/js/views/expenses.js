/* Categorized business expenses register and Gemini AI receipt scan */
import { api, closeModal, esc, fmtINR, isAiScanEnabled, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";
import { runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

const EXPENSE_CATEGORIES = [
  "Transport & Freight",
  "Label Printing",
  "Packaging",
  "Rent & Utilities",
  "Salary & Wages",
  "Marketing",
  "Office & Misc",
];

export function renderExpenses() {
  const list = state.expenses || [];
  const query = (state.expenseSearch || "").trim().toLowerCase();
  const filtered = list.filter((e) => {
    const catOk = state.expenseCategory === "ALL" || e.category === state.expenseCategory;
    const txt = [e.expense_number, e.category, e.party_name, e.original_invoice_no, e.notes].join(" ").toLowerCase();
    return catOk && (!query || txt.includes(query));
  });

  const totalAmt = list.reduce((s, e) => s + Number(e.total_amount || 0), 0);
  const totalGst = list.reduce((s, e) => s + Number(e.gst_amount || 0), 0);
  const unpaidAmt = list.filter((e) => e.payment_status === "UNPAID").reduce((s, e) => s + Number(e.total_amount || 0), 0);

  const rows = filtered.map((e) => `<tr>
    <td>${esc(formatBillDate(e.expense_date))}</td>
    <td><strong>${esc(e.expense_number)}</strong>${e.original_invoice_no ? `<br><small class="muted">Ref # ${esc(e.original_invoice_no)}</small>` : ""}</td>
    <td><span class="badge badge-b2b">${esc(e.category)}</span></td>
    <td>${esc(e.party_name || "—")}${e.party_gstin ? `<br><small class="muted">${esc(e.party_gstin)}</small>` : ""}</td>
    <td>${esc(e.payment_mode)} · <span class="badge ${e.payment_status === "PAID" ? "badge-paid" : "badge-unpaid"}">${esc(e.payment_status)}</span></td>
    <td class="num">${e.with_gst ? fmtINR(e.gst_amount) : "—"}</td>
    <td class="num"><strong>${fmtINR(e.total_amount)}</strong></td>
    <td><button class="btn btn-sm btn-danger" onclick="deleteExpense(${e.id})">Delete</button></td>
  </tr>`).join("");

  return `
    <div class="topbar">
      <h2>Expenses (${list.length})</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" onclick="switchTab('mfg_costs')">Label Costs Ledger</button>
        <button class="btn btn-primary" onclick="openExpenseModal()">+ Record Expense</button>
      </div>
    </div>
    <div class="invoice-stats-grid three-col">
      <div class="invoice-stat stat-total"><span>Total Expenses</span><strong>${fmtINR(totalAmt)}</strong></div>
      <div class="invoice-stat stat-paid"><span>Eligible GST Input</span><strong>${fmtINR(totalGst)}</strong></div>
      <div class="invoice-stat stat-unpaid"><span>Unpaid Expenses</span><strong>${fmtINR(unpaidAmt)}</strong></div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search expense, vendor, ref #" value="${esc(state.expenseSearch)}" oninput="state.expenseSearch=this.value;renderApp()" /></label>
      <select class="invoice-filter" onchange="state.expenseCategory=this.value;renderApp()">
        <option value="ALL">All Categories</option>
        ${EXPENSE_CATEGORIES.map((c) => `<option value="${esc(c)}" ${state.expenseCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${list.length}</span>
      <button class="btn btn-primary" onclick="openExpenseModal()">+ Record Expense</button>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Expense #</th><th>Category</th><th>Vendor / Party</th><th>Payment</th><th class="num">GST</th><th class="num">Total</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="invoice-empty">No expenses recorded yet. Click "+ Record Expense" to log transport, rent, labels, or bills.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function openExpenseModal() {
  const today = new Date().toISOString().slice(0, 10);
  const aiEnabled = isAiScanEnabled();
  openModal("Record Business Expense", `
    <div class="card" style="background:#f8fafc;border:1px dashed #cbd5e1;margin-bottom:14px;padding:10px 12px;${aiEnabled ? "" : "opacity:0.7;"}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div><strong>✦ Scan Receipt / Bill (${aiEnabled ? "Gemini AI" : "Disabled"})</strong><br><small class="muted">${aiEnabled ? "Upload a receipt photo or PDF to autofill fields for review" : "Configure a Gemini API key in Settings to enable receipt scanning"}</small></div>
        ${aiEnabled ? `<label class="btn btn-sm btn-outline" style="cursor:pointer;">Upload &amp; Scan<input type="file" hidden accept=".pdf,image/jpeg,image/png,image/webp" onchange="scanExpenseReceipt(this)" /></label>` : `<span class="badge badge-pending">Disabled</span>`}
      </div>
    </div>
    <form onsubmit="submitExpense(event)">
      <div class="form-grid">
        <div class="field"><label>Category *</label><select id="ex-cat">${EXPENSE_CATEGORIES.map((c) => `<option>${esc(c)}</option>`).join("")}</select></div>
        <div class="field"><label>Date</label><input id="ex-date" type="date" value="${today}" /></div>
        <div class="field"><label>Vendor / Party Name</label><input id="ex-party" placeholder="e.g. PrintPack / Transporter" /></div>
        <div class="field"><label>Original Bill / Ref #</label><input id="ex-ref" /></div>
        <div class="field"><label>Subtotal / Amount (₹) *</label><input id="ex-sub" type="number" step="0.01" min="0.01" required oninput="updateExpensePreview()" /></div>
        <div class="field"><label>Payment Mode</label><select id="ex-mode"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option></select></div>
        <div class="field"><label>Status</label><select id="ex-status"><option value="PAID">Paid</option><option value="UNPAID">Unpaid</option></select></div>
        <div class="field"><label>Party GSTIN (Optional)</label><input id="ex-gstin" /></div>
      </div>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin:8px 0 12px;">
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input id="ex-with-gst" type="checkbox" onchange="updateExpensePreview()" /> Expense With GST</label>
        <div id="ex-gst-rate-wrap" style="display:none;"><label style="font-size:12.5px;">GST %: <input id="ex-gst-rate" type="number" step="0.01" value="18" style="width:72px;" oninput="updateExpensePreview()" /></label></div>
        <strong id="ex-total-preview" style="margin-left:auto;">Total: ₹0.00</strong>
      </div>
      <div class="field"><label>Notes / Description</label><input id="ex-notes" placeholder="Details about this expense" /></div>
      <button class="btn btn-primary" type="submit">Save Expense</button>
    </form>`);
}

export function updateExpensePreview() {
  const withGst = Boolean(document.getElementById("ex-with-gst")?.checked);
  const rateWrap = document.getElementById("ex-gst-rate-wrap");
  if (rateWrap) rateWrap.style.display = withGst ? "inline-block" : "none";
  const sub = Number(document.getElementById("ex-sub")?.value || 0);
  const rate = withGst ? Number(document.getElementById("ex-gst-rate")?.value || 0) : 0;
  const total = sub + (sub * rate / 100);
  const el = document.getElementById("ex-total-preview");
  if (el) el.textContent = `Total: ${fmtINR(total)}`;
}

export async function scanExpenseReceipt(input) {
  if (!isAiScanEnabled()) { toast("AI Receipt Scan is disabled until a Gemini API key is configured in Settings.", true); return; }
  const file = input.files?.[0];
  if (!file) return;
  try {
    toast("Scanning receipt...");
    const res = await runBillScan(file, "expense");
    const ex = res.extracted || {};
    if (ex.party_name) document.getElementById("ex-party").value = ex.party_name;
    if (ex.party_gstin) document.getElementById("ex-gstin").value = ex.party_gstin;
    if (ex.invoice_number) document.getElementById("ex-ref").value = ex.invoice_number;
    if (ex.invoice_date) document.getElementById("ex-date").value = ex.invoice_date;
    if (ex.notes) document.getElementById("ex-notes").value = ex.notes;
    if (ex.category && EXPENSE_CATEGORIES.includes(ex.category)) document.getElementById("ex-cat").value = ex.category;
    const sub = Number(ex.subtotal || ex.grand_total || 0);
    if (sub > 0) document.getElementById("ex-sub").value = sub.toFixed(2);
    if (Number(ex.gst_total || 0) > 0 && sub > 0) {
      document.getElementById("ex-with-gst").checked = true;
      document.getElementById("ex-gst-rate").value = ((Number(ex.gst_total) / sub) * 100).toFixed(2);
    }
    updateExpensePreview();
    toast(res.warning || "Receipt scanned! Please review before saving.");
  } catch (err) {
    toast(err.message, true);
  }
}

export async function submitExpense(e) {
  e.preventDefault();
  try {
    const withGst = document.getElementById("ex-with-gst").checked;
    const payload = {
      category: document.getElementById("ex-cat").value,
      expense_date: document.getElementById("ex-date").value,
      party_name: document.getElementById("ex-party").value,
      party_gstin: document.getElementById("ex-gstin").value,
      original_invoice_no: document.getElementById("ex-ref").value,
      subtotal: parseFloat(document.getElementById("ex-sub").value || 0),
      with_gst: withGst,
      gst_rate: withGst ? parseFloat(document.getElementById("ex-gst-rate").value || 0) : 0,
      payment_mode: document.getElementById("ex-mode").value,
      payment_status: document.getElementById("ex-status").value,
      notes: document.getElementById("ex-notes").value,
    };
    let res;
    try {
      res = await api("/api/expenses", { method: "POST", body: JSON.stringify(payload) });
    } catch (netErr) {
      if (isNetworkError(netErr)) {
        const op = await queueOfflineMutation("CREATE_EXPENSE", "MOB-EXP", payload);
        closeModal();
        toast(`Expense saved offline as ${op.temp_number} — will sync to Mac.`);
        triggerRender();
        return;
      }
      throw netErr;
    }
    closeModal();
    toast(`Expense ${res.expense_number} recorded!`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export async function deleteExpense(id) {
  if (!window.confirm("Delete this expense record?")) return;
  try {
    await api(`/api/expenses/${id}`, { method: "DELETE" });
    toast("Expense deleted.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
