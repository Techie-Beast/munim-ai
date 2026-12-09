/* Parties register (Customers & Suppliers), split workspace, ledger, and client portal logins */
import { api, closeModal, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate } from "../print.js";
import { draftBillForm, openCreateBillModal, renderCreateBillModal } from "./sales.js";
import { openEditPurchaseModal, purchaseOutstanding } from "./purchases.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

export function getPartyRegister() {
  const parties = new Map();
  const normalize = (value) => String(value || "").trim().toLocaleLowerCase();
  const aliases = new Map();
  const ensure = (key, name) => {
    if (!parties.has(key)) parties.set(key, { key, name: name || "Unnamed party", customer: null, client: null, bills: [], purchases: [] });
    return parties.get(key);
  };
  const attachAlias = (party, value) => {
    const normalized = normalize(value);
    if (normalized) aliases.set(normalized, party);
  };
  state.customers.forEach((customer) => {
    const party = ensure(`customer:${customer.id}`, customer.company_name || customer.name);
    party.customer = customer;
    attachAlias(party, customer.name);
    attachAlias(party, customer.company_name);
  });
  state.clients.forEach((client) => {
    const name = client.company_name || client.full_name;
    let party = aliases.get(normalize(name)) || aliases.get(normalize(client.full_name));
    if (!party) party = ensure(`client:${client.id}`, name);
    party.client = client;
    attachAlias(party, name);
    attachAlias(party, client.full_name);
  });
  state.bills.forEach((bill) => {
    const name = bill.customer_name || "Unnamed party";
    let party = bill.customer_id ? parties.get(`customer:${bill.customer_id}`) : null;
    party = party || aliases.get(normalize(name));
    if (!party) party = ensure(`name:${normalize(name)}`, name);
    party.bills.push(bill);
    attachAlias(party, name);
  });
  (state.purchases || []).forEach((purchase) => {
    const name = purchase.supplier_name || "Unnamed supplier";
    let party = purchase.supplier_id ? parties.get(`customer:${purchase.supplier_id}`) : null;
    party = party || aliases.get(normalize(name));
    if (!party) party = ensure(`supplier:${normalize(name)}`, name);
    party.purchases.push(purchase);
    attachAlias(party, name);
  });
  return [...parties.values()].map((party, index) => {
    const outstanding = party.bills.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
    const collectible = party.bills.reduce((sum, bill) => sum + (bill.delivery_status === "DELIVERED" ? billOutstandingAmount(bill) : 0), 0);
    const payable = party.purchases.reduce((sum, p) => sum + purchaseOutstanding(p), 0);
    const lastBill = party.bills.slice().sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || Number(b.id) - Number(a.id))[0];
    const role = party.customer?.party_role || (party.purchases.length && party.bills.length ? "BOTH" : party.purchases.length ? "SUPPLIER" : "CUSTOMER");
    return {
      ...party,
      index,
      outstanding,
      collectible,
      payable,
      role,
      lastBill,
      type: party.customer?.customer_type || (party.client || party.bills.some((bill) => bill.bill_type === "B2B") ? "B2B" : "B2C"),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

export function openPartyWorkspace(encodedKey) {
  state.partySelectedKey = decodeURIComponent(encodedKey);
  state.partyDetailTab = "transactions";
  triggerRender();
}

export function createInvoiceForParty(encodedKey) {
  const party = getPartyRegister().find((entry) => entry.key === decodeURIComponent(encodedKey));
  if (!party) {
    openCreateBillModal("B2C");
    return;
  }
  const source = party.customer || party.client || {};
  const gstin = source.gstin || party.lastBill?.customer_gstin || "";
  const billType = gstin || party.type === "B2B" ? "B2B" : "B2C";
  openCreateBillModal(billType);
  draftBillForm.customer_id = party.customer?.id ? String(party.customer.id) : "";
  draftBillForm.customer_name = party.name;
  draftBillForm.customer_phone = source.phone || party.lastBill?.customer_phone || "";
  draftBillForm.customer_gstin = gstin;
  draftBillForm.customer_address = source.address || party.lastBill?.customer_address || "";
  draftBillForm.customer_state = source.state || party.lastBill?.customer_state || state.settings.business_state || "Haryana";
  renderCreateBillModal();
}

export function setPartyDetailTab(tab) {
  state.partyDetailTab = tab;
  triggerRender();
}

function partyMatchesFilter(party) {
  if (state.partyFilter === "TO_COLLECT") return party.collectible > 0;
  if (state.partyFilter === "TO_PAY") return party.payable > 0;
  if (state.partyFilter === "SUPPLIERS") return party.role === "SUPPLIER" || party.role === "BOTH" || party.purchases.length > 0;
  return true;
}

export function renderPartyWorkspace(parties, party) {
  const query = state.partySearch.trim().toLocaleLowerCase();
  const filtered = parties.filter((item) => {
    const matchesSearch = !query || [item.name, item.customer?.phone, item.client?.phone, item.customer?.gstin, item.client?.gstin].join(" ").toLocaleLowerCase().includes(query);
    return matchesSearch && partyMatchesFilter(item);
  });
  const listRows = filtered.map((item) => `
    <button class="party-list-row ${item.key === party.key ? "active" : ""}" onclick="openPartyWorkspace('${encodeURIComponent(item.key)}')">
      <span><strong>${esc(item.name)}</strong><small>${esc(item.role)} · ${esc(item.type)}${item.lastBill ? ` · ${esc(item.lastBill.bill_number)}` : ""}</small></span>
      <strong>${item.payable > 0 && item.outstanding === 0 ? `Pay ${fmtINR(item.payable)}` : fmtINR(item.outstanding)}</strong>
    </button>`).join("");
  const tabs = [["transactions", "Transactions"], ["profile", "Profile"], ["ledger", "Ledger"], ["items", "Item Wise Report"]];
  let detail = "";
  if (state.partyDetailTab === "profile") {
    const source = party.customer || party.client || {};
    detail = `<div class="party-profile-grid">
      <div><small>PARTY ROLE</small><strong>${esc(party.role)} (${esc(party.type)})</strong></div>
      <div><small>PHONE</small><strong>${esc(source.phone || "—")}</strong></div>
      <div><small>EMAIL</small><strong>${esc(source.email || "—")}</strong></div>
      <div><small>GSTIN</small><strong>${esc(source.gstin || "Non-GSTIN")}</strong></div>
      <div class="party-profile-wide"><small>ADDRESS</small><strong>${esc(source.address || "—")}</strong></div>
      ${party.client ? `<div><small>PORTAL LOGIN</small><strong>${esc(party.client.username)} · ${party.client.is_active ? "Active" : "Inactive"}</strong></div>` : `<div><small>PORTAL LOGIN</small><strong>No client login linked</strong></div>`}
    </div>`;
  } else if (state.partyDetailTab === "items") {
    const itemTotals = new Map();
    party.bills.forEach((bill) => (bill.items || []).forEach((item) => {
      const name = item.item_name || item.name || "Item";
      const key = `${item.sku || ""}|${name}`;
      const current = itemTotals.get(key) || { name, sku: item.sku || "—", qty: 0, total: 0 };
      current.qty += Number(item.qty ?? item.quantity ?? 0);
      current.total += Number(item.line_total || 0);
      itemTotals.set(key, current);
    }));
    const rows = [...itemTotals.values()].map((item) => `<tr><td><strong>${esc(item.name)}</strong><br><small class="muted">${esc(item.sku)}</small></td><td>${item.qty}</td><td class="num">${fmtINR(item.total)}</td></tr>`).join("");
    detail = `<div class="table-wrap"><table><thead><tr><th>Item</th><th>Qty Sold</th><th class="num">Sales Value</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="party-empty">No item transactions for this party.</td></tr>`}</tbody></table></div>`;
  } else if (state.partyDetailTab === "ledger") {
    let runningBalance = 0;
    const ledgerRows = party.bills.slice().sort((a, b) => String(a.bill_date).localeCompare(String(b.bill_date)) || Number(a.id) - Number(b.id)).map((bill) => {
      runningBalance += billOutstandingAmount(bill);
      return `<tr><td>${esc(formatBillDate(bill.bill_date))}</td><td>Sales Invoice</td><td><button class="party-invoice-link" onclick="openBillDetail(${bill.id})">${esc(bill.bill_number)}</button></td><td>${esc(bill.payment_mode || "—")}</td><td class="num">${fmtINR(Number(bill.amount_received || 0))}</td><td class="num">${fmtINR(bill.grand_total)}</td><td class="num">${fmtINR(runningBalance)}</td><td>${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</td></tr>`;
    }).reverse().join("");
    const totalSales = party.bills.reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
    const totalReceived = party.bills.reduce((sum, bill) => sum + Number(bill.amount_received || 0), 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const overdue = party.bills.filter((bill) => bill.due_date && new Date(`${bill.due_date}T00:00:00`) < today).reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
    detail = `<div class="party-ledger-summary-grid"><div><span>Total Receivable</span><strong>${fmtINR(party.outstanding)}</strong></div><div><span>Overdue</span><strong>${fmtINR(overdue)}</strong></div><div><span>Total Sales</span><strong>${fmtINR(totalSales)}</strong></div><div><span>Total Received</span><strong>${fmtINR(totalReceived)}</strong></div></div><div class="party-report-toolbar"><span>Transactions · all dates</span><div><button class="btn btn-sm btn-outline" onclick="window.print()">Print PDF</button></div></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Voucher</th><th>Sr No</th><th>Payment Mode</th><th class="num">Credit</th><th class="num">Debit</th><th class="num">Balance</th><th>Due Date</th></tr></thead><tbody>${ledgerRows || `<tr><td colspan="8" class="party-empty">No ledger entries yet.</td></tr>`}</tbody></table></div>`;
  } else {
    const sortedBills = party.bills.slice().sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || Number(b.id) - Number(a.id));
    const billRows = sortedBills.map((bill) => `<tr><td>${esc(formatBillDate(bill.bill_date))}</td><td>Sales Invoice</td><td><button class="party-invoice-link" onclick="openBillDetail(${bill.id})">${esc(bill.bill_number)}</button></td><td><span class="badge ${bill.payment_status === "PAID" ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${bill.payment_status === "PARTIAL" ? "Partially Paid" : bill.payment_status}</span></td><td class="num">${fmtINR(bill.grand_total)}</td><td class="num">${fmtINR(billOutstandingAmount(bill))}</td></tr>`).join("");
    const purchaseRows = party.purchases.map((p) => `<tr><td>${esc(formatBillDate(p.purchase_date))}</td><td>Purchase Invoice</td><td><button class="party-invoice-link" onclick="openEditPurchaseModal(${p.id})">${esc(p.purchase_number)}</button></td><td><span class="badge ${p.payment_status === "PAID" ? "badge-paid" : p.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${esc(p.payment_status)}</span></td><td class="num">${fmtINR(p.grand_total)}</td><td class="num">${fmtINR(purchaseOutstanding(p))}</td></tr>`).join("");
    detail = `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Number</th><th>Status</th><th class="num">Amount</th><th class="num">Balance</th></tr></thead><tbody>${billRows}${purchaseRows}${!billRows && !purchaseRows ? `<tr><td colspan="6" class="party-empty">No transactions for this party yet.</td></tr>` : ""}</tbody></table></div>`;
  }
  return `<div class="party-workspace">
    <aside class="party-workspace-list"><div class="party-workspace-list-head"><button class="btn btn-sm btn-outline" onclick="state.partySelectedKey='';renderApp()">← All Parties</button><input type="search" placeholder="Search parties" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></div><div class="party-workspace-list-scroll">${listRows || `<div class="party-empty">No parties match this search.</div>`}</div></aside>
    <section class="party-workspace-detail"><div class="party-detail-heading"><div><small>${esc(party.role)} · ${esc(party.type)}</small><h2>${esc(party.name)}</h2><span>${esc(party.customer?.phone || party.client?.phone || "No phone number")}</span></div><div class="party-detail-actions"><div class="party-balance-chip"><small>${party.payable > 0 ? "PAYABLE" : "RECEIVABLE"}</small><strong>${fmtINR(party.payable > 0 && party.outstanding === 0 ? party.payable : party.outstanding)}</strong></div>${party.customer ? `<button class="btn btn-outline" onclick="openEditPartyModal(${party.customer.id})">Edit Party</button>` : ""}<button class="btn btn-primary" onclick="createInvoiceForParty('${encodeURIComponent(party.key)}')">Create Sales Invoice</button></div></div>
      <div class="party-detail-tabs">${tabs.map(([key, label]) => `<button class="${state.partyDetailTab === key ? "active" : ""}" onclick="setPartyDetailTab('${key}')">${label}</button>`).join("")}</div>${detail}</section>
    </div>`;
}

export function renderCustomers() {
  const parties = getPartyRegister();
  const selected = parties.find((party) => party.key === state.partySelectedKey);
  if (selected) return renderPartyWorkspace(parties, selected);
  const query = state.partySearch.trim().toLocaleLowerCase();
  const filtered = parties.filter((party) => {
    const matchesSearch = !query || [party.name, party.customer?.phone, party.client?.phone, party.customer?.gstin, party.client?.gstin].join(" ").toLocaleLowerCase().includes(query);
    return matchesSearch && partyMatchesFilter(party);
  });
  const collectTotal = parties.reduce((sum, party) => sum + party.collectible, 0);
  const payTotal = parties.reduce((sum, party) => sum + party.payable, 0);
  const rows = filtered.map((party) => `<tr class="party-row" onclick="openPartyWorkspace('${encodeURIComponent(party.key)}')"><td><strong>${esc(party.name)}</strong>${party.client ? `<br><small class="muted">Client portal enabled</small>` : ""}</td><td>${esc(party.customer?.customer_type || party.type)}</td><td>${esc(party.customer?.phone || party.client?.phone || "—")}</td><td>${party.client ? "Portal" : esc(party.role)}</td><td class="num">${party.payable > 0 ? `<span class="muted">Pay</span> ${fmtINR(party.payable)}` : fmtINR(party.outstanding)}</td></tr>`).join("");
  const clientRows = state.clients.map((client) => `<tr><td><code>${esc(client.username)}</code></td><td><strong>${esc(client.company_name || client.full_name)}</strong></td><td>${esc(client.phone)}</td><td>${esc(client.gstin || "—")}</td><td>${client.is_active ? "Active" : "Inactive"}</td></tr>`).join("");
  return `<div class="topbar"><h2>Parties (${parties.length})</h2><div style="display:flex;gap:8px;flex-wrap:wrap;"><button class="btn btn-outline" onclick="openAddClientLoginModal()">Client Portal Logins</button><button class="btn btn-primary" onclick="openAddCustomerModal()">+ Create Party</button></div></div>
    <div class="party-summary-tabs four-col"><button class="${state.partyFilter === "ALL" ? "active" : ""}" onclick="state.partyFilter='ALL';renderApp()"><span>All Parties</span><strong>${parties.length}</strong></button><button class="${state.partyFilter === "SUPPLIERS" ? "active" : ""}" onclick="state.partyFilter='SUPPLIERS';renderApp()"><span>Suppliers</span><strong>${parties.filter((p) => p.role === "SUPPLIER" || p.role === "BOTH" || p.purchases.length > 0).length}</strong></button><button class="${state.partyFilter === "TO_COLLECT" ? "active" : ""}" onclick="state.partyFilter='TO_COLLECT';renderApp()"><span>To Collect</span><strong>${fmtINR(collectTotal)}</strong></button><button class="${state.partyFilter === "TO_PAY" ? "active" : ""}" onclick="state.partyFilter='TO_PAY';renderApp()"><span>To Pay</span><strong>${fmtINR(payTotal)}</strong></button></div>
    <div class="card party-register-card"><div class="party-register-tools"><label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search party name, phone, GSTIN" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></label></div><div class="table-wrap"><table class="party-register-table"><thead><tr><th>Party Name</th><th>Category</th><th>Mobile Number</th><th>Role</th><th class="num">Balance</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="party-empty">No parties match this filter.</td></tr>`}</tbody></table></div></div>
    <details class="card party-portal-accounts"><summary>Client portal accounts (${state.clients.length})</summary><div class="table-wrap"><table><thead><tr><th>Username</th><th>Company / Name</th><th>Phone</th><th>GSTIN</th><th>Status</th></tr></thead><tbody>${clientRows || `<tr><td colspan="5" class="party-empty">No client portal accounts yet.</td></tr>`}</tbody></table></div></details>`;
}

export function openAddCustomerModal() {
  openModal("Add Party", `<form onsubmit="submitCustomer(event)"><div class="form-grid"><div class="field"><label>Name *</label><input id="cu-name" required /></div><div class="field"><label>Role</label><select id="cu-role"><option value="CUSTOMER">Customer</option><option value="SUPPLIER">Supplier</option><option value="BOTH">Both</option></select></div><div class="field"><label>Phone</label><input id="cu-phone" /></div><div class="field"><label>GSTIN (Optional — auto-marks B2B)</label><input id="cu-gstin" /></div><div class="field"><label>State</label><input id="cu-state" value="${esc(state.settings.business_state || "Haryana")}" /></div><div class="field"><label>Address</label><input id="cu-addr" /></div></div><button class="btn btn-primary" type="submit">Save Party</button></form>`);
}

export function openEditPartyModal(id) {
  const c = state.customers.find((x) => Number(x.id) === Number(id));
  if (!c) return;
  openModal(`Edit Party — ${c.company_name || c.name}`, `<form onsubmit="submitEditParty(event, ${c.id})"><div class="form-grid"><div class="field"><label>Name *</label><input id="cu-name" required value="${esc(c.company_name || c.name)}" /></div><div class="field"><label>Role</label><select id="cu-role"><option value="CUSTOMER" ${c.party_role === "CUSTOMER" ? "selected" : ""}>Customer</option><option value="SUPPLIER" ${c.party_role === "SUPPLIER" ? "selected" : ""}>Supplier</option><option value="BOTH" ${c.party_role === "BOTH" ? "selected" : ""}>Both</option></select></div><div class="field"><label>Phone</label><input id="cu-phone" value="${esc(c.phone || "")}" /></div><div class="field"><label>GSTIN</label><input id="cu-gstin" value="${esc(c.gstin || "")}" /></div><div class="field"><label>State</label><input id="cu-state" value="${esc(c.state || "Haryana")}" /></div><div class="field"><label>Address</label><input id="cu-addr" value="${esc(c.address || "")}" /></div></div><button class="btn btn-primary" type="submit">Update Party</button></form>`);
}

export async function submitEditParty(e, id) {
  e.preventDefault();
  const gstin = document.getElementById("cu-gstin").value.trim();
  await api(`/api/customers/${id}`, {
    method: "PUT",
    body: JSON.stringify({
      name: document.getElementById("cu-name").value,
      party_role: document.getElementById("cu-role").value,
      customer_type: gstin ? "B2B" : "B2C",
      phone: document.getElementById("cu-phone").value,
      gstin,
      state: document.getElementById("cu-state").value,
      address: document.getElementById("cu-addr").value,
    }),
  });
  closeModal();
  toast("Party updated!");
  await triggerLoadAll();
  triggerRender();
}

export async function submitCustomer(e) {
  e.preventDefault();
  const gstin = document.getElementById("cu-gstin").value.trim();
  const payload = {
    name: document.getElementById("cu-name").value,
    party_role: document.getElementById("cu-role").value,
    customer_type: gstin ? "B2B" : "B2C",
    phone: document.getElementById("cu-phone").value,
    gstin,
    state: document.getElementById("cu-state").value,
    address: document.getElementById("cu-addr").value,
  };
  try {
    await api("/api/customers", { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    toast("Party saved!");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    if (isNetworkError(err)) {
      await queueOfflineMutation("CREATE_PARTY", "", payload);
      closeModal();
      toast("Party saved offline — will sync to Mac.");
      triggerRender();
      return;
    }
    toast(err.message, true);
  }
}

export function openAddClientLoginModal() {
  openModal("Create Client Portal Login", `<form onsubmit="submitClientLogin(event)"><div class="form-grid"><div class="field"><label>Username *</label><input id="cl-user" required /></div><div class="field"><label>Password *</label><input id="cl-pass" type="password" required /></div><div class="field"><label>Full Name *</label><input id="cl-name" required /></div><div class="field"><label>Company</label><input id="cl-comp" /></div><div class="field"><label>Phone</label><input id="cl-phone" /></div><div class="field"><label>GSTIN</label><input id="cl-gstin" /></div></div><button class="btn btn-primary" type="submit">Create Client Account</button></form>`);
}

export async function submitClientLogin(e) {
  e.preventDefault();
  try {
    await api("/api/clients", { method: "POST", body: JSON.stringify({ username: document.getElementById("cl-user").value, password: document.getElementById("cl-pass").value, full_name: document.getElementById("cl-name").value, company_name: document.getElementById("cl-comp").value, phone: document.getElementById("cl-phone").value, gstin: document.getElementById("cl-gstin").value }) });
    closeModal();
    toast("Client login created!");
    await triggerLoadAll();
    triggerRender();
  } catch (err) { toast(err.message, true); }
}

export { openEditPurchaseModal };
