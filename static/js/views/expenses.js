/* Categorized business expenses register, Expense With GST + ITC Eligibility, Itemized composer, and AI receipt scan */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, isAiScanEnabled, openModal, renderPeriodSelectHTML, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";
import { runBillScan } from "../scan.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

const EXPENSE_CATEGORIES = [
  "Transport & Freight",
  "Label Printing",
  "Packaging",
  "Raw Material",
  "Rent & Utilities",
  "Repair & Maintenance",
  "Telephone & Internet Expense",
  "Salary & Wages",
  "Marketing",
  "Bank Fee and Charges",
  "Office & Misc",
];

let expItemsDraft = [];
let editingExpenseId = null;

export function renderExpenses() {
  const list = state.expenses || [];
  const query = (state.expenseSearch || "").trim().toLowerCase();
  const ePeriod = state.expensePeriod || "ALL";
  const filtered = list.filter((e) => {
    const dtOk = dateMatchesPeriod(e.expense_date, ePeriod, state.expenseCustomStart, state.expenseCustomEnd);
    const catOk = state.expenseCategory === "ALL" || e.category === state.expenseCategory;
    const txt = [e.expense_number, e.category, e.party_name, e.original_invoice_no, e.notes].join(" ").toLowerCase();
    return dtOk && catOk && (!query || txt.includes(query));
  });

  const totalAmt = list.reduce((s, e) => s + Number(e.total_amount || 0), 0);
  const totalGst = list.filter((e) => e.itc_eligibility !== "INELIGIBLE").reduce((s, e) => s + Number(e.gst_amount || 0), 0);
  const unpaidAmt = list.filter((e) => e.payment_status === "UNPAID").reduce((s, e) => s + Number(e.total_amount || 0), 0);

  const rows = filtered.map((e) => `<tr>
    <td>${esc(formatBillDate(e.expense_date))}</td>
    <td><strong>${esc(e.expense_number)}</strong>${e.original_invoice_no ? `<br><small class="muted">Ref # ${esc(e.original_invoice_no)}</small>` : ""}</td>
    <td><span class="badge badge-b2b">${esc(e.category)}</span></td>
    <td>${esc(e.party_name || "—")}${e.party_gstin ? `<br><small class="muted">${esc(e.party_gstin)}</small>` : ""}</td>
    <td>${esc(e.payment_mode)} · <span class="badge ${e.payment_status === "PAID" ? "badge-paid" : "badge-unpaid"}">${esc(e.payment_status)}</span></td>
    <td class="num">${e.with_gst ? `${fmtINR(e.gst_amount)}<br><small class="muted">${esc(e.itc_eligibility || "ELIGIBLE")}</small>` : "—"}</td>
    <td class="num"><strong>${fmtINR(e.total_amount)}</strong></td>
    <td>
      <div style="display:flex;gap:5px;">
        <button class="btn btn-sm btn-outline" onclick="openExpenseModal(${e.id})">Edit</button>
        <button class="btn btn-sm btn-danger" onclick="deleteExpense(${e.id})">Delete</button>
      </div>
    </td>
  </tr>`).join("");

  return `
    <div class="topbar">
      <h2>Expenses (${list.length})</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('mfg_costs')">Label Costs Ledger</button>
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid three-col">
      <div class="invoice-stat stat-total"><span>Total Expenses</span><strong>${fmtINR(totalAmt)}</strong></div>
      <div class="invoice-stat stat-paid"><span>Eligible GST ITC</span><strong>${fmtINR(totalGst)}</strong></div>
      <div class="invoice-stat stat-unpaid"><span>Unpaid Expenses</span><strong>${fmtINR(unpaidAmt)}</strong></div>
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search expense, vendor, ref #" value="${esc(state.expenseSearch)}" oninput="state.expenseSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(ePeriod, "state.expensePeriod=this.value;renderApp()", "Expense date range")}
      ${ePeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.expenseCustomStart)}" onchange="state.expenseCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.expenseCustomEnd)}" onchange="state.expenseCustomEnd=this.value;renderApp()" />` : ""}
      <select class="invoice-filter" onchange="state.expenseCategory=this.value;renderApp()">
        <option value="ALL">All Expenses Categories</option>
        ${EXPENSE_CATEGORIES.map((c) => `<option value="${esc(c)}" ${state.expenseCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
      </select>
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filtered.length} of ${list.length}</span>
      <button class="btn btn-primary" onclick="openExpenseModal()">+ Create Expense</button>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Date</th><th>Expense #</th><th>Category</th><th>Vendor / Party</th><th>Payment</th><th class="num">GST / ITC</th><th class="num">Total</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="invoice-empty">No expenses recorded yet. Click "+ Create Expense" to log transport, rent, labels, or bills.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

export function renderExpenseItemRows() {
  const wrap = document.getElementById("ex-items-wrap");
  if (!wrap) return;
  const withGst = Boolean(document.getElementById("ex-with-gst")?.checked);
  wrap.style.display = expItemsDraft.length ? "block" : "none";
  const tbody = expItemsDraft.map((it, i) => `<tr>
    <td><input value="${esc(it.item_name)}" placeholder="Item / service *" oninput="updateExpenseItem(${i}, 'item_name', this.value)" /></td>
    ${withGst ? `<td><input value="${esc(it.hsn_code || "")}" style="width:75px;" placeholder="HSN" oninput="updateExpenseItem(${i}, 'hsn_code', this.value)" /></td>` : ""}
    <td><input type="number" min="1" value="${Number(it.qty || 1)}" style="width:62px;" oninput="updateExpenseItem(${i}, 'qty', this.value)" /></td>
    <td><input type="number" min="0" step="0.01" value="${Number(it.unit_price || 0)}" style="width:88px;" oninput="updateExpenseItem(${i}, 'unit_price', this.value)" /></td>
    ${withGst ? `<td><input type="number" min="0" max="28" step="0.5" value="${Number(it.gst_rate || 18)}" style="width:58px;" oninput="updateExpenseItem(${i}, 'gst_rate', this.value)" /></td>` : ""}
    <td><button type="button" class="icon-action" onclick="removeExpenseItem(${i})">×</button></td>
  </tr>`).join("");
  wrap.innerHTML = `<table><thead><tr><th>Item</th>${withGst ? `<th>HSN</th>` : ""}<th>Qty</th><th>Rate ₹</th>${withGst ? `<th>GST %</th>` : ""}<th></th></tr></thead><tbody>${tbody}</tbody></table>`;
  const subInput = document.getElementById("ex-sub");
  if (subInput) subInput.readOnly = expItemsDraft.length > 0;
}

export function updateExpenseItem(idx, key, val) {
  const row = expItemsDraft[idx];
  if (!row) return;
  row[key] = key === "qty" ? Math.max(1, Number(val || 1)) : ["unit_price", "gst_rate"].includes(key) ? Number(val || 0) : val;
  if (["qty", "unit_price", "gst_rate"].includes(key)) updateExpensePreview();
}

export function removeExpenseItem(idx) {
  expItemsDraft.splice(idx, 1);
  renderExpenseItemRows();
  updateExpensePreview();
}

export function addExpenseItemRow() {
  expItemsDraft.push({ item_name: "", hsn_code: "", qty: 1, unit_price: 0, gst_rate: 18 });
  renderExpenseItemRows();
  updateExpensePreview();
}

export function openExpenseModal(id = null) {
  const existing = id ? (state.expenses || []).find((x) => Number(x.id) === Number(id)) : null;
  editingExpenseId = existing ? existing.id : null;
  expItemsDraft = existing && Array.isArray(existing.items) && existing.items.length
    ? existing.items.map((it) => ({ item_name: it.item_name, hsn_code: it.hsn_code || "", qty: Number(it.qty || 1), unit_price: Number(it.unit_price || 0), gst_rate: Number(it.gst_rate || 0) }))
    : [];
  const today = new Date().toISOString().slice(0, 10);
  const aiEnabled = isAiScanEnabled();
  const withGstInit = Boolean(existing?.with_gst);

  openModal(existing ? `Edit Expense — ${existing.expense_number}` : "Create Expense", `
    <div class="card" style="background:#f8fafc;border:1px dashed #cbd5e1;margin-bottom:14px;padding:10px 12px;${aiEnabled ? "" : "opacity:0.7;"}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div><strong>✦ Scan Receipt / Bill (${aiEnabled ? "Gemini AI" : "Disabled"})</strong><br><small class="muted">${aiEnabled ? "Upload a receipt photo or PDF to autofill fields for review" : "Configure a Gemini API key in Settings to enable receipt scanning"}</small></div>
        ${aiEnabled ? `<label class="btn btn-sm btn-outline" style="cursor:pointer;">Upload &amp; Scan<input type="file" hidden accept=".pdf,image/jpeg,image/png,image/webp" onchange="scanExpenseReceipt(this)" /></label>` : `<span class="badge badge-pending">Disabled</span>`}
      </div>
    </div>
    <form onsubmit="submitExpense(event)">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;padding:8px 10px;background:#f8fafc;border-radius:7px;">
        <label style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;"><input id="ex-with-gst" type="checkbox" ${withGstInit ? "checked" : ""} onchange="renderExpenseItemRows();updateExpensePreview()" /> Expense With GST</label>
        <div id="ex-gst-rate-wrap" style="display:${withGstInit ? "flex" : "none"};gap:8px;align-items:center;">
          <label style="font-size:12px;">GST %: <input id="ex-gst-rate" type="number" step="0.01" value="${Number(existing?.gst_rate ?? 18)}" style="width:65px;" oninput="updateExpensePreview()" /></label>
          <select id="ex-itc" style="width:auto;padding:4px 8px;font-size:12px;">
            <option value="ELIGIBLE" ${existing?.itc_eligibility !== "INELIGIBLE" && existing?.itc_eligibility !== "INELIGIBLE_OTHERS" ? "selected" : ""}>ITC Eligible</option>
            <option value="INELIGIBLE" ${existing?.itc_eligibility === "INELIGIBLE" ? "selected" : ""}>ITC Ineligible</option>
            <option value="INELIGIBLE_OTHERS" ${existing?.itc_eligibility === "INELIGIBLE_OTHERS" ? "selected" : ""}>Ineligible Others</option>
          </select>
        </div>
      </div>
      <div class="form-grid">
        <div class="field"><label>Expense Category *</label><select id="ex-cat">${EXPENSE_CATEGORIES.map((c) => `<option ${existing?.category === c ? "selected" : ""}>${esc(c)}</option>`).join("")}</select></div>
        <div class="field"><label>Date</label><input id="ex-date" type="date" value="${esc(existing?.expense_date || today)}" /></div>
        <div class="field"><label>Vendor / Party Name</label><input id="ex-party" value="${esc(existing?.party_name || "")}" placeholder="e.g. PrintPack / Transporter" /></div>
        <div class="field"><label>Original Invoice / Ref #</label><input id="ex-ref" value="${esc(existing?.original_invoice_no || "")}" /></div>
        <div class="field ex-gst-only" style="display:${withGstInit ? "grid" : "none"};"><label>Party GSTIN</label><input id="ex-gstin" value="${esc(existing?.party_gstin || "")}" /></div>
        <div class="field ex-gst-only" style="display:${withGstInit ? "grid" : "none"};"><label>Place of Supply</label><input id="ex-pos" value="${esc(existing?.place_of_supply || state.settings.business_state || "Haryana")}" /></div>
        <div class="field"><label>Payment Mode</label><select id="ex-mode">${["Cash", "UPI", "Bank Transfer", "Card", "Netbanking", "Cheque"].map((m) => `<option ${existing?.payment_mode === m ? "selected" : ""}>${m}</option>`).join("")}</select></div>
        <div class="field"><label>Status</label><select id="ex-status"><option value="PAID" ${existing?.payment_status !== "UNPAID" ? "selected" : ""}>Paid</option><option value="UNPAID" ${existing?.payment_status === "UNPAID" ? "selected" : ""}>Unpaid</option></select></div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0 6px;">
        <button type="button" class="btn btn-sm btn-outline" onclick="addExpenseItemRow()">+ Add Item Line</button>
        <strong id="ex-total-preview">Total: ₹0.00</strong>
      </div>
      <div id="ex-items-wrap" class="table-wrap" style="display:none;margin-bottom:10px;"></div>
      <div class="form-grid">
        <div class="field"><label>Subtotal / Base Amount (₹) *</label><input id="ex-sub" type="number" step="0.01" min="0" value="${Number(existing?.subtotal || 0)}" oninput="updateExpensePreview()" /></div>
        <div class="field"><label>Notes</label><input id="ex-notes" value="${esc(existing?.notes || "")}" placeholder="Details about this expense" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button class="btn btn-primary" type="submit">${existing ? "Update Expense" : "Save Expense"}</button>
      </div>
    </form>`);
  renderExpenseItemRows();
  updateExpensePreview();
}

export function updateExpensePreview() {
  const withGst = Boolean(document.getElementById("ex-with-gst")?.checked);
  const rateWrap = document.getElementById("ex-gst-rate-wrap");
  if (rateWrap) rateWrap.style.display = withGst ? "flex" : "none";
  document.querySelectorAll(".ex-gst-only").forEach((el) => { el.style.display = withGst ? "grid" : "none"; });

  let total = 0;
  if (expItemsDraft.length) {
    const sub = expItemsDraft.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0), 0);
    const gst = withGst ? expItemsDraft.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0) * Number(it.gst_rate || 0) / 100, 0) : 0;
    const subInput = document.getElementById("ex-sub");
    if (subInput) subInput.value = sub.toFixed(2);
    total = sub + gst;
  } else {
    const sub = Number(document.getElementById("ex-sub")?.value || 0);
    const rate = withGst ? Number(document.getElementById("ex-gst-rate")?.value || 0) : 0;
    total = sub + (sub * rate / 100);
  }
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
      party_gstin: document.getElementById("ex-gstin")?.value || "",
      place_of_supply: document.getElementById("ex-pos")?.value || "Haryana",
      original_invoice_no: document.getElementById("ex-ref").value,
      subtotal: parseFloat(document.getElementById("ex-sub").value || 0),
      with_gst: withGst,
      gst_rate: withGst ? parseFloat(document.getElementById("ex-gst-rate").value || 0) : 0,
      itc_eligibility: withGst ? (document.getElementById("ex-itc")?.value || "ELIGIBLE") : "ELIGIBLE",
      payment_mode: document.getElementById("ex-mode").value,
      payment_status: document.getElementById("ex-status").value,
      notes: document.getElementById("ex-notes").value,
      items: expItemsDraft.length ? expItemsDraft : undefined,
    };
    let res;
    try {
      res = await api(editingExpenseId ? `/api/expenses/${editingExpenseId}` : "/api/expenses", {
        method: editingExpenseId ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
    } catch (netErr) {
      if (!editingExpenseId && isNetworkError(netErr)) {
        const op = await queueOfflineMutation("CREATE_EXPENSE", "MOB-EXP", payload);
        closeModal();
        toast(`Expense saved offline as ${op.temp_number} — will sync to Mac.`);
        triggerRender();
        return;
      }
      throw netErr;
    }
    closeModal();
    toast(editingExpenseId ? "Expense updated!" : `Expense ${res.expense_number} recorded!`);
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
