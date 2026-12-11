/* Cash & Bank register, account cards, ledger filters, Adjust Money, Contra Transfer & Bank Account CRUD */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { formatBillDate } from "../print.js";

export async function loadCashBank() {
  try {
    state.cashBank = await api("/api/cash-bank");
  } catch (_) {}
}

export function renderCashBank() {
  const cb = state.cashBank;
  if (!cb) {
    setTimeout(() => { loadCashBank().then(() => triggerRender()); }, 0);
    return `<div class="topbar"><h2>Cash &amp; Bank</h2></div><div class="card"><p class="muted">Loading Cash &amp; Bank ledger...</p></div>`;
  }
  const accounts = cb.accounts || [];
  const selectedId = state.cbAccountId || "ALL";
  const selectedAcc = selectedId === "ALL" || selectedId === "UNLINKED"
    ? null
    : accounts.find((a) => String(a.id) === String(selectedId));

  const period = state.cbPeriod || "ALL";
  const q = (state.cbSearch || "").trim().toLocaleLowerCase();
  const typeF = state.cbTypeFilter || "ALL";

  const rawTxns = cb.transactions || [];
  const scopedTxns = rawTxns.filter((t) => {
    if (selectedId === "UNLINKED") return t.account_id === "UNLINKED";
    if (selectedId !== "ALL") return String(t.account_id) === String(selectedId);
    return true;
  });
  const filtered = scopedTxns.filter((t) => {
    const dtOk = dateMatchesPeriod(t.date, period, state.cbCustomStart, state.cbCustomEnd);
    const tpOk = typeF === "ALL" || t.type === typeF;
    const qOk = !q || [t.txn_no, t.party_name, t.mode, t.type, t.notes].join(" ").toLocaleLowerCase().includes(q);
    return dtOk && tpOk && qOk;
  });

  const totPaid = filtered.reduce((s, t) => s + Number(t.paid || 0), 0);
  const totRecv = filtered.reduce((s, t) => s + Number(t.received || 0), 0);
  const cashAccs = accounts.filter((a) => a.account_type === "CASH");
  const bankAccs = accounts.filter((a) => a.account_type === "BANK");

  const accountButton = (id, name, sub, bal) => `
    <button class="party-list-row ${String(selectedId) === String(id) ? "active" : ""}" onclick="state.cbAccountId='${esc(String(id))}';renderApp()">
      <span><strong>${esc(name)}</strong><small>${esc(sub)}</small></span>
      <strong style="color:${Number(bal || 0) < 0 ? "#dc2626" : "#15803d"};">${fmtINR(bal)}</strong>
    </button>`;

  const txnRows = filtered.map((t) => `
    <tr>
      <td>${esc(formatBillDate(t.date))}</td>
      <td><span class="badge ${t.received > 0 ? "badge-paid" : "badge-pending"}">${esc(t.type)}</span></td>
      <td><strong>${esc(t.txn_no)}</strong></td>
      <td>${esc(t.party_name || "—")}${t.notes ? `<br><small class="muted">${esc(t.notes)}</small>` : ""}</td>
      <td>${esc(t.mode || "—")}</td>
      <td class="num" style="color:#dc2626;">${t.paid > 0 ? fmtINR(t.paid) : "—"}</td>
      <td class="num" style="color:#15803d;">${t.received > 0 ? fmtINR(t.received) : "—"}</td>
      <td class="num"><strong>${fmtINR(t.running_balance)}</strong></td>
    </tr>`).join("");

  const headingTitle = selectedId === "ALL"
    ? "Total Balance (All Accounts)"
    : selectedId === "UNLINKED"
      ? "Unlinked Transactions"
      : (selectedAcc?.account_name || "Account Ledger");
  const headingBal = selectedId === "ALL"
    ? cb.total_balance
    : selectedId === "UNLINKED"
      ? cb.unlinked_balance
      : (selectedAcc?.current_balance ?? 0);

  return `
    <div class="topbar">
      <h2>Cash &amp; Bank (${accounts.length} Accounts)</h2>
      <div class="invoice-top-actions">
        ${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="party-workspace">
      <aside class="party-workspace-list">
        <div class="party-workspace-list-head" style="gap:6px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <small class="muted" style="font-weight:700;">TOTAL BALANCE</small>
            <strong style="font-size:15px;color:${cb.total_balance < 0 ? "#dc2626" : "#15803d"};">${fmtINR(cb.total_balance)}</strong>
          </div>
          <button class="btn btn-sm ${selectedId === "ALL" ? "btn-primary" : "btn-outline"}" onclick="state.cbAccountId='ALL';renderApp()">All Cash &amp; Bank</button>
          <button class="btn btn-sm btn-outline" onclick="openCbAdjustModal()">+/- Add / Reduce Money</button>
          <button class="btn btn-sm btn-outline" onclick="openCbTransferModal()">⇄ Transfer Money</button>
          <button class="btn btn-sm btn-outline" onclick="openCbAccountModal()">+ Add New Account</button>
        </div>
        <div class="party-workspace-list-scroll">
          <div style="padding:7px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">CASH</div>
          ${cashAccs.map((a) => accountButton(a.id, a.account_name, "Cash in hand", a.current_balance)).join("")}
          <div style="padding:7px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">BANK ACCOUNTS</div>
          ${bankAccs.map((a) => accountButton(a.id, a.account_name, a.account_number ? `A/c ••${a.account_number.slice(-4)}${a.bank_name ? ` · ${a.bank_name}` : ""}` : (a.bank_name || "Bank"), a.current_balance)).join("")}
          ${accountButton("UNLINKED", "Unlinked Transactions", "Other payment modes", cb.unlinked_balance)}
        </div>
      </aside>
      <section class="party-workspace-detail">
        <div class="party-detail-heading">
          <div>
            <small>CASH &amp; BANK LEDGER</small>
            <h2>${esc(headingTitle)}</h2>
            ${selectedAcc?.account_number ? `<span>A/c: ${esc(selectedAcc.account_number)}${selectedAcc.ifsc_code ? ` · IFSC ${esc(selectedAcc.ifsc_code)}` : ""}${selectedAcc.upi_id ? ` · UPI ${esc(selectedAcc.upi_id)}` : ""}</span>` : `<span>All real-time Payment In, Payment Out, Expense, Adjust &amp; Transfer entries</span>`}
          </div>
          <div class="party-detail-actions">
            <div class="party-balance-chip ${headingBal < 0 ? "is-payable" : ""}"><span>Balance</span><strong>${fmtINR(headingBal)}</strong></div>
            ${selectedAcc ? `<button class="btn btn-outline" onclick="openCbAccountModal(${selectedAcc.id})">Update Account</button>` : ""}
            <button class="btn btn-outline" onclick="window.print()">Print Statement</button>
          </div>
        </div>
        <div class="invoice-toolbar">
          <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search txn #, party, mode..." value="${esc(state.cbSearch || "")}" oninput="state.cbSearch=this.value;renderApp()" /></label>
          ${renderPeriodSelectHTML(period, "state.cbPeriod=this.value;renderApp()", "Cash & Bank date range")}
          <select aria-label="Cash & Bank transaction type" class="invoice-filter" onchange="state.cbTypeFilter=this.value;renderApp()">
            <option value="ALL">All Types</option>
            ${["Payment In", "Payment Out", "Expense", "Add Money", "Reduce Money", "Transfer In", "Transfer Out"].map((t) => `<option value="${t}" ${typeF === t ? "selected" : ""}>${t}</option>`).join("")}
          </select>
          ${period === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.cbCustomStart)}" onchange="state.cbCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.cbCustomEnd)}" onchange="state.cbCustomEnd=this.value;renderApp()" />` : ""}
          <div class="invoice-toolbar-spacer"></div>
          <span class="list-count-pill">Showing ${filtered.length} of ${scopedTxns.length}</span>
        </div>
        <div class="table-wrap">
          <table class="cb-ledger-table">
            <thead><tr><th>Date</th><th>Type</th><th>Txn #</th><th>Party / Particulars</th><th>Mode</th><th class="num">Paid</th><th class="num">Received</th><th class="num">Balance</th></tr></thead>
            <tbody>${txnRows || `<tr><td colspan="8" class="party-empty">No transactions match this filter.</td></tr>`}</tbody>
            <tfoot><tr><th colspan="5">Total (${filtered.length})</th><th class="num" style="color:#dc2626;">${fmtINR(totPaid)}</th><th class="num" style="color:#15803d;">${fmtINR(totRecv)}</th><th class="num">${fmtINR(totRecv - totPaid)}</th></tr></tfoot>
          </table>
        </div>
      </section>
    </div>`;
}

export function openCbAdjustModal() {
  const accounts = state.cashBank?.accounts || [];
  if (!accounts.length) { toast("No accounts available.", true); return; }
  const defId = (state.cbAccountId && !["ALL", "UNLINKED"].includes(state.cbAccountId)) ? state.cbAccountId : String(accounts[0].id);
  const today = new Date().toISOString().slice(0, 10);
  openModal("Adjust Cash / Bank Balance", `
    <form onsubmit="submitCbAdjust(event)">
      <div class="form-grid">
        <div class="field"><label>Adjust Money In *</label>
          <select id="cb-adj-acc" onchange="updateCbAdjustPreview()">
            ${accounts.map((a) => `<option value="${a.id}" data-bal="${a.current_balance}" ${String(a.id) === String(defId) ? "selected" : ""}>${esc(a.account_name)} (${fmtINR(a.current_balance)})</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Add or Reduce *</label>
          <select id="cb-adj-dir" onchange="updateCbAdjustPreview()">
            <option value="ADD">+ Add Money</option>
            <option value="REDUCE">− Reduce Money</option>
          </select>
        </div>
        <div class="field"><label>Date</label><input id="cb-adj-dt" type="date" value="${today}" /></div>
        <div class="field"><label>Enter Amount (₹) *</label><input id="cb-adj-amt" type="number" step="0.01" min="0.01" required value="1000" oninput="updateCbAdjustPreview()" /></div>
        <div class="field" style="grid-column:1 / -1;"><label>Remarks</label><input id="cb-adj-note" placeholder="Opening float, owner deposit, bank withdrawal..." /></div>
      </div>
      <div class="stock-calc-preview">
        <div><span>Current Balance</span><strong id="cb-adj-cur">₹0.00</strong></div>
        <div><span>Adjustment</span><strong id="cb-adj-delta">+ ₹0.00</strong></div>
        <div><span>New Balance</span><strong id="cb-adj-new">₹0.00</strong></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Adjustment</button>
      </div>
    </form>`);
  updateCbAdjustPreview();
}

export function updateCbAdjustPreview() {
  const sel = document.getElementById("cb-adj-acc");
  const cur = Number(sel?.selectedOptions?.[0]?.dataset?.bal || 0);
  const dir = document.getElementById("cb-adj-dir")?.value || "ADD";
  const amt = Math.max(0, Number(document.getElementById("cb-adj-amt")?.value || 0));
  const next = dir === "REDUCE" ? cur - amt : cur + amt;
  const cEl = document.getElementById("cb-adj-cur");
  const dEl = document.getElementById("cb-adj-delta");
  const nEl = document.getElementById("cb-adj-new");
  if (cEl) cEl.textContent = fmtINR(cur);
  if (dEl) { dEl.textContent = `${dir === "REDUCE" ? "−" : "+"} ${fmtINR(amt)}`; dEl.style.color = dir === "REDUCE" ? "#dc2626" : "#15803d"; }
  if (nEl) nEl.textContent = fmtINR(next);
}

export async function submitCbAdjust(e) {
  e.preventDefault();
  try {
    await api("/api/cash-bank/adjust", {
      method: "POST",
      body: JSON.stringify({
        account_id: Number(document.getElementById("cb-adj-acc").value),
        direction: document.getElementById("cb-adj-dir").value,
        txn_date: document.getElementById("cb-adj-dt").value,
        amount: parseFloat(document.getElementById("cb-adj-amt").value || 0),
        notes: document.getElementById("cb-adj-note").value,
      }),
    });
    closeModal();
    toast("Balance adjusted!");
    await loadCashBank();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function openCbTransferModal() {
  const accounts = state.cashBank?.accounts || [];
  if (accounts.length < 2) { toast("Add at least two accounts to transfer.", true); return; }
  const today = new Date().toISOString().slice(0, 10);
  openModal("Transfer Money Between Accounts", `
    <form onsubmit="submitCbTransfer(event)">
      <div class="form-grid">
        <div class="field"><label>Transfer Money From *</label>
          <select id="cb-tr-from" onchange="validateCbTransfer()">
            ${accounts.map((a, i) => `<option value="${a.id}" ${i === 0 ? "selected" : ""}>${esc(a.account_name)} (${fmtINR(a.current_balance)})</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Transfer Money To *</label>
          <select id="cb-tr-to" onchange="validateCbTransfer()">
            ${accounts.map((a, i) => `<option value="${a.id}" ${i === 1 ? "selected" : ""}>${esc(a.account_name)} (${fmtINR(a.current_balance)})</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Date</label><input id="cb-tr-dt" type="date" value="${today}" /></div>
        <div class="field"><label>Amount (₹) *</label><input id="cb-tr-amt" type="number" step="0.01" min="0.01" required value="500" /></div>
        <div class="field" style="grid-column:1 / -1;"><label>Remarks</label><input id="cb-tr-note" placeholder="Cash deposit into bank / ATM withdrawal..." /></div>
      </div>
      <div id="cb-tr-warn" style="display:none;color:#dc2626;font-size:12.5px;font-weight:600;margin-top:6px;">Cannot transfer between same account.</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button id="cb-tr-save" type="submit" class="btn btn-primary">Save Transfer</button>
      </div>
    </form>`);
  validateCbTransfer();
}

export function validateCbTransfer() {
  const from = document.getElementById("cb-tr-from")?.value;
  const to = document.getElementById("cb-tr-to")?.value;
  const same = Boolean(from && to && from === to);
  const warn = document.getElementById("cb-tr-warn");
  const btn = document.getElementById("cb-tr-save");
  if (warn) warn.style.display = same ? "block" : "none";
  if (btn) btn.disabled = same;
}

export async function submitCbTransfer(e) {
  e.preventDefault();
  try {
    await api("/api/cash-bank/transfer", {
      method: "POST",
      body: JSON.stringify({
        from_account_id: Number(document.getElementById("cb-tr-from").value),
        to_account_id: Number(document.getElementById("cb-tr-to").value),
        txn_date: document.getElementById("cb-tr-dt").value,
        amount: parseFloat(document.getElementById("cb-tr-amt").value || 0),
        notes: document.getElementById("cb-tr-note").value,
      }),
    });
    closeModal();
    toast("Contra transfer recorded!");
    await loadCashBank();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function openCbAccountModal(accountId = null) {
  const acc = accountId ? (state.cashBank?.accounts || []).find((a) => Number(a.id) === Number(accountId)) : null;
  const hasBankDetails = Boolean(acc?.account_number || acc?.ifsc_code || acc?.upi_id);
  const today = new Date().toISOString().slice(0, 10);
  openModal(acc ? `Update Account — ${acc.account_name}` : "Add Bank / Cash Account", `
    <form onsubmit="submitCbAccount(event, ${acc ? acc.id : "null"})">
      <div class="form-grid">
        <div class="field"><label>Account Name *</label><input id="cba-name" required value="${esc(acc?.account_name || "")}" placeholder="e.g. HDFC Current Account" /></div>
        <div class="field"><label>Account Type</label><select id="cba-type" ${acc ? "disabled" : ""}><option value="BANK" ${acc?.account_type !== "CASH" ? "selected" : ""}>Bank Account</option><option value="CASH" ${acc?.account_type === "CASH" ? "selected" : ""}>Cash Register</option></select></div>
        <div class="field"><label>Opening Balance (₹)</label><input id="cba-ob" type="number" step="0.01" value="${Number(acc?.opening_balance || 0)}" /></div>
        <div class="field"><label>As of Date</label><input id="cba-dt" type="date" value="${esc(acc?.as_of_date || today)}" /></div>
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin:10px 0;font-size:13px;font-weight:600;cursor:pointer;">
        <input id="cba-show-details" type="checkbox" ${hasBankDetails ? "checked" : ""} onchange="document.getElementById('cba-bank-fields').style.display=this.checked?'grid':'none'" /> Add Bank Account Details
      </label>
      <div id="cba-bank-fields" class="form-grid" style="display:${hasBankDetails ? "grid" : "none"};">
        <div class="field"><label>Bank Account Number</label><input id="cba-num" value="${esc(acc?.account_number || "")}" /></div>
        <div class="field"><label>Re-Enter Account Number</label><input id="cba-num2" value="${esc(acc?.account_number || "")}" /></div>
        <div class="field"><label>Account Holder's Name</label><input id="cba-holder" value="${esc(acc?.holder_name || "")}" /></div>
        <div class="field"><label>IFSC Code</label><input id="cba-ifsc" value="${esc(acc?.ifsc_code || "")}" /></div>
        <div class="field"><label>Bank Name</label><input id="cba-bname" value="${esc(acc?.bank_name || "")}" /></div>
        <div class="field"><label>Branch Name</label><input id="cba-branch" value="${esc(acc?.branch_name || "")}" /></div>
        <div class="field"><label>UPI ID</label><input id="cba-upi" value="${esc(acc?.upi_id || "")}" /></div>
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">${acc ? "Update Account" : "Save Account"}</button>
      </div>
    </form>`);
}

export async function submitCbAccount(e, id = null) {
  e.preventDefault();
  const num = document.getElementById("cba-num")?.value.trim() || "";
  const num2 = document.getElementById("cba-num2")?.value.trim() || "";
  if (num && num !== num2) { toast("Bank Account Number and Re-Entered Account Number must match.", true); return; }
  const payload = {
    account_name: document.getElementById("cba-name").value.trim(),
    account_type: document.getElementById("cba-type").value,
    opening_balance: parseFloat(document.getElementById("cba-ob").value || 0),
    as_of_date: document.getElementById("cba-dt").value,
    account_number: num,
    confirm_account_number: num2,
    holder_name: document.getElementById("cba-holder")?.value.trim() || "",
    ifsc_code: document.getElementById("cba-ifsc")?.value.trim() || "",
    bank_name: document.getElementById("cba-bname")?.value.trim() || "",
    branch_name: document.getElementById("cba-branch")?.value.trim() || "",
    upi_id: document.getElementById("cba-upi")?.value.trim() || "",
  };
  try {
    if (id) await api(`/api/cash-bank/accounts/${id}`, { method: "PUT", body: JSON.stringify(payload) });
    else await api("/api/cash-bank/accounts", { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    toast(id ? "Account updated!" : "Account created!");
    await loadCashBank();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}
