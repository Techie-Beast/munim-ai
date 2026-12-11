/* Parties register (Customers & Suppliers), split workspace, ledger, and client portal logins */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate } from "../print.js";
import { draftBillForm, openCreateBillModal, renderCreateBillModal } from "./sales.js";
import { openEditPurchaseModal, purchaseOutstanding } from "./purchases.js";
import { isNetworkError, queueOfflineMutation } from "../sync.js";

export function getPartyRegister() {
  const parties = new Map();
  const normalize = (value) => String(value || "").trim().toLocaleLowerCase();
  const aliases = new Map();
  const ensure = (key, name) => {
    if (!parties.has(key)) parties.set(key, { key, name: name || "Unnamed party", customer: null, client: null, bills: [], purchases: [], paymentsIn: [], paymentsOut: [] });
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
  (state.paymentsIn || []).forEach((pi) => {
    const name = pi.customer_name || "Unnamed party";
    let party = pi.customer_id ? parties.get(`customer:${pi.customer_id}`) : null;
    party = party || aliases.get(normalize(name));
    if (!party) party = ensure(`name:${normalize(name)}`, name);
    party.paymentsIn.push(pi);
    attachAlias(party, name);
  });
  (state.paymentsOut || []).forEach((po) => {
    const name = po.supplier_name || "Unnamed supplier";
    let party = po.supplier_id ? parties.get(`customer:${po.supplier_id}`) : null;
    party = party || aliases.get(normalize(name));
    if (!party) party = ensure(`supplier:${normalize(name)}`, name);
    party.paymentsOut.push(po);
    attachAlias(party, name);
  });
  return [...parties.values()].map((party, index) => {
    const activeBills = party.bills.filter((bill) => (bill.status || "ACTIVE") !== "CANCELLED");
    const outstanding = activeBills.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
    const collectible = outstanding;
    const payable = party.purchases.reduce((sum, p) => sum + purchaseOutstanding(p), 0);
    const lastBill = party.bills.slice().sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || Number(b.id) - Number(a.id))[0];
    const role = party.customer?.party_role || (party.purchases.length && party.bills.length ? "BOTH" : party.purchases.length ? "SUPPLIER" : "CUSTOMER");
    const portalEnabled = Boolean(party.customer ? party.customer.portal_enabled : party.client?.is_active);
    const portalUsername = party.customer?.portal_username || party.client?.username || "";
    const ob = Number(party.customer?.opening_balance || 0);
    const obCollect = party.customer?.opening_balance_type === "TO_PAY" ? 0 : ob;
    const obPay = party.customer?.opening_balance_type === "TO_PAY" ? ob : 0;
    const totCollect = Number((collectible + obCollect).toFixed(2));
    const totPay = Number((payable + obPay).toFixed(2));
    const netBalance = Number((totCollect - totPay).toFixed(2));
    return {
      ...party,
      index,
      outstanding,
      collectible: totCollect,
      payable: totPay,
      netBalance,
      role,
      lastBill,
      portalEnabled,
      portalUsername,
      type: party.customer?.customer_type || (party.client || party.bills.some((bill) => bill.bill_type === "B2B") ? "B2B" : "B2C"),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function renderPartyBalanceChipHTML(party) {
  const isPay = Number(party.netBalance || 0) < 0;
  const label = isPay ? "Payable" : "Receivable";
  const amt = Math.abs(Number(party.netBalance || 0));
  return `<div class="party-balance-chip ${isPay ? "is-payable" : ""}"><span>${label}</span><strong>${fmtINR(amt)}</strong></div>`;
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
  const cat = state.partyCategory || "ALL";
  if (cat !== "ALL" && (party.customer?.category || "Uncategorized") !== cat) return false;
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
      <div><small>PARTY ROLE &amp; CATEGORY</small><strong>${esc(party.role)} (${esc(party.type)})${source.category ? ` · ${esc(source.category)}` : ""}</strong></div>
      <div><small>PHONE</small><strong>${esc(source.phone || "—")}</strong></div>
      <div><small>EMAIL</small><strong>${esc(source.email || "—")}</strong></div>
      <div><small>GSTIN / PAN</small><strong>${esc(source.gstin || "Non-GSTIN")}${source.pan ? ` · PAN: ${esc(source.pan)}` : ""}</strong></div>
      <div><small>CREDIT TERMS &amp; LIMIT</small><strong>${Number(source.credit_period_days ?? 30)} Days · Limit ${Number(source.credit_limit || 0) > 0 ? fmtINR(source.credit_limit) : "Unlimited"}</strong></div>
      <div><small>OPENING BALANCE</small><strong>${fmtINR(source.opening_balance || 0)} (${esc(source.opening_balance_type === "TO_PAY" ? "To Pay" : "To Collect")})</strong></div>
      <div class="party-profile-wide"><small>BILLING ADDRESS</small><strong>${esc([source.address, source.city, source.state, source.pincode].filter(Boolean).join(", ") || "—")}</strong></div>
      ${source.bank_account_no || source.upi_id ? `<div class="party-profile-wide"><small>PARTY BANK / UPI</small><strong>${esc([source.bank_name, source.bank_account_no ? `A/c ${source.bank_account_no}` : "", source.bank_ifsc ? `IFSC ${source.bank_ifsc}` : "", source.upi_id ? `UPI ${source.upi_id}` : ""].filter(Boolean).join(" · "))}</strong></div>` : ""}
      ${source.contact_person ? `<div><small>CONTACT PERSON</small><strong>${esc(source.contact_person)}${source.contact_dob ? ` (DOB ${esc(source.contact_dob)})` : ""}</strong></div>` : ""}
      ${party.client ? `<div><small>PORTAL LOGIN</small><strong>${esc(party.client.username)} · ${party.client.is_active ? "Active" : "Inactive"}</strong></div>` : `<div><small>PORTAL LOGIN</small><strong>No client login linked</strong></div>`}
    </div>`;
  } else if (state.partyDetailTab === "items") {
    const pPeriod = state.partyItemsPeriod || "ALL";
    const pItemQ = (state.partyItemsSearch || "").trim().toLocaleLowerCase();
    const itemTotals = new Map();
    party.bills.filter((b) => (b.status || "ACTIVE") !== "CANCELLED" && dateMatchesPeriod(b.bill_date, pPeriod, state.partyItemsCustomStart, state.partyItemsCustomEnd)).forEach((bill) => (bill.items || []).forEach((item) => {
      const name = item.item_name || item.name || "Item";
      const key = `${item.sku || ""}|${name}`;
      const current = itemTotals.get(key) || { name, sku: item.sku || "—", sQty: 0, sTotal: 0, pQty: 0, pTotal: 0 };
      current.sQty += Number(item.qty ?? item.quantity ?? 0);
      current.sTotal += Number(item.line_total || 0);
      itemTotals.set(key, current);
    }));
    party.purchases.filter((p) => dateMatchesPeriod(p.purchase_date, pPeriod, state.partyItemsCustomStart, state.partyItemsCustomEnd)).forEach((pur) => (pur.items || []).forEach((item) => {
      const name = item.item_name || item.name || "Item";
      const key = `${item.sku || ""}|${name}`;
      const current = itemTotals.get(key) || { name, sku: item.sku || "—", sQty: 0, sTotal: 0, pQty: 0, pTotal: 0 };
      current.pQty += Number(item.qty ?? 0);
      current.pTotal += Number(item.line_total || 0);
      itemTotals.set(key, current);
    }));
    const itemList = [...itemTotals.values()].filter((it) => !pItemQ || [it.name, it.sku].join(" ").toLocaleLowerCase().includes(pItemQ));
    const rows = itemList.map((item) => `<tr><td><strong>${esc(item.name)}</strong><br><small class="muted">${esc(item.sku)}</small></td><td class="num">${item.sQty}</td><td class="num">${fmtINR(item.sTotal)}</td><td class="num">${item.pQty}</td><td class="num">${fmtINR(item.pTotal)}</td></tr>`).join("");
    detail = `<div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search item name or SKU" value="${esc(state.partyItemsSearch || "")}" oninput="state.partyItemsSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(pPeriod, "state.partyItemsPeriod=this.value;renderApp()", "Item report date range")}
      ${pPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.partyItemsCustomStart)}" onchange="state.partyItemsCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.partyItemsCustomEnd)}" onchange="state.partyItemsCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">${itemList.length} item${itemList.length === 1 ? "" : "s"}</span>
    </div><div class="table-wrap"><table><thead><tr><th>Item</th><th class="num">Sales Qty</th><th class="num">Sales Amt</th><th class="num">Purchase Qty</th><th class="num">Purchase Amt</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="party-empty">No item transactions for this party in the selected filter.</td></tr>`}</tbody></table></div>`;
  } else if (state.partyDetailTab === "ledger") {
    const lPeriod = state.partyLedgerPeriod || "ALL";
    const allocByBillId = new Map();
    party.paymentsIn.forEach((pi) => {
      (pi.allocations || []).forEach((a) => {
        const bid = Number(a.bill_id);
        allocByBillId.set(bid, (allocByBillId.get(bid) || 0) + Number(a.amount_applied || 0) + Number(a.discount_applied || 0));
      });
    });
    const events = [];
    party.bills.filter((b) => (b.status || "ACTIVE") !== "CANCELLED").forEach((bill) => {
      events.push({
        date: bill.bill_date || "",
        sortId: Number(bill.id || 0),
        voucher: "Sales Invoice",
        srNo: bill.bill_number,
        linkHtml: `<button class="party-invoice-link" onclick="openBillDetail(${bill.id})">${esc(bill.bill_number)}</button>`,
        mode: bill.payment_mode || "—",
        credit: Math.max(0, Number(bill.amount_received || 0) + Number(bill.settlement_discount || 0) - (allocByBillId.get(Number(bill.id)) || 0)),
        debit: Number(bill.grand_total || 0),
        due: bill.due_date ? formatBillDate(bill.due_date) : "—",
      });
    });
    party.paymentsIn.forEach((pi) => {
      events.push({
        date: pi.payment_date || "",
        sortId: 100000 + Number(pi.id || 0),
        voucher: "Payment In",
        srNo: pi.payment_number,
        linkHtml: `<button class="party-invoice-link" onclick="openPaymentInDetailModal(${pi.id})">${esc(pi.payment_number)}</button>`,
        mode: pi.payment_mode || "Cash",
        credit: Number(pi.total_settled ?? pi.amount_received ?? 0),
        debit: 0,
        due: "—",
      });
    });
    party.purchases.forEach((p) => {
      events.push({
        date: p.purchase_date || "",
        sortId: 200000 + Number(p.id || 0),
        voucher: "Purchase Invoice",
        srNo: p.purchase_number,
        linkHtml: `<button class="party-invoice-link" onclick="openEditPurchaseModal(${p.id})">${esc(p.purchase_number)}</button>`,
        mode: p.payment_mode || "—",
        credit: Number(p.grand_total || 0),
        debit: Number(p.amount_paid || 0),
        due: p.due_date ? formatBillDate(p.due_date) : "—",
      });
    });
    events.sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.sortId - b.sortId);
    let runningBalance = Number(party.customer?.opening_balance || 0) * (party.customer?.opening_balance_type === "TO_PAY" ? -1 : 1);
    const computedLedger = events.map((ev) => {
      runningBalance += ev.debit - ev.credit;
      return { ...ev, balance: runningBalance };
    });
    const visibleLedger = computedLedger.filter((ev) => dateMatchesPeriod(ev.date, lPeriod, state.partyLedgerCustomStart, state.partyLedgerCustomEnd));
    const ledgerRows = visibleLedger.map((ev) => `<tr><td>${esc(formatBillDate(ev.date))}</td><td>${esc(ev.voucher)}</td><td>${ev.linkHtml}</td><td>${esc(ev.mode)}</td><td class="num">${ev.credit > 0 ? fmtINR(ev.credit) : "—"}</td><td class="num">${ev.debit > 0 ? fmtINR(ev.debit) : "—"}</td><td class="num"><strong>${fmtINR(ev.balance)}</strong></td><td>${esc(ev.due)}</td></tr>`).reverse().join("");
    const periodBills = party.bills.filter((b) => (b.status || "ACTIVE") !== "CANCELLED" && dateMatchesPeriod(b.bill_date, lPeriod, state.partyLedgerCustomStart, state.partyLedgerCustomEnd));
    const totalSales = periodBills.reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
    const totalReceived = periodBills.reduce((sum, bill) => sum + Number(bill.amount_received || 0), 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const overdue = periodBills.filter((bill) => bill.due_date && new Date(`${bill.due_date}T00:00:00`) < today).reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
    detail = `<div class="party-ledger-summary-grid"><div><span>Net Receivable</span><strong>${fmtINR(Math.max(0, party.netBalance))}</strong></div><div><span>Overdue</span><strong>${fmtINR(overdue)}</strong></div><div><span>Total Sales</span><strong>${fmtINR(totalSales)}</strong></div><div><span>Total Received</span><strong>${fmtINR(totalReceived)}</strong></div></div><div class="invoice-toolbar" style="margin-bottom:8px;">${renderPeriodSelectHTML(lPeriod, "state.partyLedgerPeriod=this.value;renderApp()", "Ledger date range")}${lPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.partyLedgerCustomStart)}" onchange="state.partyLedgerCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.partyLedgerCustomEnd)}" onchange="state.partyLedgerCustomEnd=this.value;renderApp()" />` : ""}<div class="invoice-toolbar-spacer"></div><span class="list-count-pill">${visibleLedger.length} entries</span><button class="btn btn-sm btn-outline" onclick="window.print()">Print PDF</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Voucher</th><th>Sr No</th><th>Payment Mode</th><th class="num">Credit</th><th class="num">Debit</th><th class="num">Balance</th><th>Due Date</th></tr></thead><tbody>${ledgerRows || `<tr><td colspan="8" class="party-empty">No ledger entries match this date range.</td></tr>`}</tbody></table></div>`;
  } else {
    const txPeriod = state.partyTxPeriod || "ALL";
    const txType = state.partyTxType || "ALL";
    const txStatus = state.partyTxStatus || "ALL";
    const txQ = (state.partyTxSearch || "").trim().toLocaleLowerCase();
    const rawTx = [
      ...party.bills.map((bill) => {
        const isCanc = (bill.status || "ACTIVE") === "CANCELLED";
        const st = isCanc ? "CANCELLED" : bill.payment_status || "UNPAID";
        return {
          date: bill.bill_date || "",
          kind: "Sales Invoice",
          num: bill.bill_number,
          statusKey: st,
          idOrder: Number(bill.id || 0),
          html: `<tr><td>${esc(formatBillDate(bill.bill_date))}</td><td>Sales Invoice</td><td><button class="party-invoice-link" onclick="openBillDetail(${bill.id})">${esc(bill.bill_number)}</button></td><td><span class="badge ${st === "PAID" ? "badge-paid" : st === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${st === "PARTIAL" ? "Partially Paid" : st === "CANCELLED" ? "Cancelled" : st}</span></td><td class="num">${fmtINR(bill.grand_total)}</td><td class="num">${fmtINR(billOutstandingAmount(bill))}</td></tr>`,
        };
      }),
      ...party.paymentsIn.map((pi) => ({
        date: pi.payment_date || "",
        kind: "Payment In",
        num: pi.payment_number,
        statusKey: "PAID",
        idOrder: 100000 + Number(pi.id || 0),
        html: `<tr><td>${esc(formatBillDate(pi.payment_date))}</td><td>Payment In</td><td><button class="party-invoice-link" onclick="openPaymentInDetailModal(${pi.id})">${esc(pi.payment_number)}</button></td><td><span class="badge badge-paid">${esc(pi.payment_mode || "Cash")}</span></td><td class="num">${fmtINR(pi.amount_received)}</td><td class="num">${pi.discount_amount > 0 ? `Disc ${fmtINR(pi.discount_amount)}` : "Settled"}</td></tr>`,
      })),
      ...party.purchases.map((p) => ({
        date: p.purchase_date || "",
        kind: "Purchase Invoice",
        num: p.purchase_number,
        statusKey: p.payment_status || "UNPAID",
        idOrder: 200000 + Number(p.id || 0),
        html: `<tr><td>${esc(formatBillDate(p.purchase_date))}</td><td>Purchase Invoice</td><td><button class="party-invoice-link" onclick="openEditPurchaseModal(${p.id})">${esc(p.purchase_number)}</button></td><td><span class="badge ${p.payment_status === "PAID" ? "badge-paid" : p.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${esc(p.payment_status)}</span></td><td class="num">${fmtINR(p.grand_total)}</td><td class="num">${fmtINR(purchaseOutstanding(p))}</td></tr>`,
      })),
      ...party.paymentsOut.map((po) => ({
        date: po.payment_date || "",
        kind: "Payment Out",
        num: po.payment_number,
        statusKey: "PAID",
        idOrder: 300000 + Number(po.id || 0),
        html: `<tr><td>${esc(formatBillDate(po.payment_date))}</td><td>Payment Out</td><td><strong>${esc(po.payment_number)}</strong></td><td><span class="badge badge-sent">${esc(po.payment_mode || "Bank")}</span></td><td class="num">${fmtINR(po.amount)}</td><td class="num">Paid</td></tr>`,
      })),
    ].sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.idOrder - a.idOrder);
    const filteredTx = rawTx.filter((tx) => {
      const dtOk = dateMatchesPeriod(tx.date, txPeriod, state.partyTxCustomStart, state.partyTxCustomEnd);
      const typeOk = txType === "ALL" || tx.kind === txType;
      const stOk = txStatus === "ALL" || tx.statusKey === txStatus;
      const qOk = !txQ || [tx.kind, tx.num, tx.statusKey, tx.date].join(" ").toLocaleLowerCase().includes(txQ);
      return dtOk && typeOk && stOk && qOk;
    });
    detail = `<div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search txn #, type..." value="${esc(state.partyTxSearch || "")}" oninput="state.partyTxSearch=this.value;renderApp()" /></label>
      ${renderPeriodSelectHTML(txPeriod, "state.partyTxPeriod=this.value;renderApp()", "Transaction date range")}
      <select aria-label="Transaction type" class="invoice-filter" onchange="state.partyTxType=this.value;renderApp()">
        <option value="ALL">All Types</option>
        ${["Sales Invoice", "Payment In", "Purchase Invoice", "Payment Out"].map((t) => `<option value="${t}" ${txType === t ? "selected" : ""}>${t}</option>`).join("")}
      </select>
      <select aria-label="Transaction status" class="invoice-filter" onchange="state.partyTxStatus=this.value;renderApp()">
        <option value="ALL">All Statuses</option>
        <option value="PAID" ${txStatus === "PAID" ? "selected" : ""}>Paid</option>
        <option value="PARTIAL" ${txStatus === "PARTIAL" ? "selected" : ""}>Partially Paid</option>
        <option value="UNPAID" ${txStatus === "UNPAID" ? "selected" : ""}>Unpaid</option>
        <option value="CANCELLED" ${txStatus === "CANCELLED" ? "selected" : ""}>Cancelled</option>
      </select>
      ${txPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.partyTxCustomStart)}" onchange="state.partyTxCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.partyTxCustomEnd)}" onchange="state.partyTxCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <span class="list-count-pill">Showing ${filteredTx.length} of ${rawTx.length}</span>
    </div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Number</th><th>Status</th><th class="num">Amount</th><th class="num">Balance / Note</th></tr></thead><tbody>${filteredTx.map((x) => x.html).join("") || `<tr><td colspan="6" class="party-empty">No transactions match these filters.</td></tr>`}</tbody></table></div>`;
  }
  const canEdit = hasPerm("parties");
  return `<div class="party-workspace">
    <aside class="party-workspace-list"><div class="party-workspace-list-head"><button class="btn btn-sm btn-outline" onclick="state.partySelectedKey='';renderApp()">← All Parties</button><input type="search" placeholder="Search parties" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></div><div class="party-workspace-list-scroll">${listRows || `<div class="party-empty">No parties match this search.</div>`}</div></aside>
    <section class="party-workspace-detail"><div class="party-detail-heading"><div><small>${esc(party.role)} · ${esc(party.type)}</small><h2>${esc(party.name)}</h2><span>${esc(party.customer?.phone || party.client?.phone || "No phone number")}</span></div><div class="party-detail-actions">${renderPartyBalanceChipHTML(party)}${canEdit && (party.customer || party.client) ? `<button class="btn btn-outline" onclick="handlePartyPortalToggle(${party.customer?.id || "null"}, ${party.client?.id || "null"}, ${!party.portalEnabled}, '${esc(party.name)}')">${party.portalEnabled ? "Disable Portal" : "Enable Portal"}</button>` : ""}${party.customer ? `<button class="btn btn-outline" onclick="openEditPartyModal(${party.customer.id})">Edit Party</button>` : ""}${hasPerm("sales") ? `<button class="btn btn-primary" onclick="createInvoiceForParty('${encodeURIComponent(party.key)}')">Create Sales Invoice</button>` : ""}</div></div>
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
  const canEditParties = hasPerm("parties");
  const rows = filtered.map((party) => {
    const custId = party.customer?.id || null;
    const clientId = party.client?.id || null;
    const phoneDisplay = party.customer?.phone || party.client?.phone || "—";
    const portalCell = (custId || clientId) && canEditParties
      ? `<td onclick="event.stopPropagation()">
           <label class="portal-toggle" title="${party.portalEnabled ? `Portal Active (${party.portalUsername}) — click to disable` : "Enable Client Portal for this party"}">
             <input type="checkbox" ${party.portalEnabled ? "checked" : ""} onchange="handlePartyPortalToggle(${custId}, ${clientId}, this.checked, '${esc(party.name)}')" />
             <span class="portal-toggle-slider"></span>
             <span class="portal-toggle-label">${party.portalEnabled ? "On" : "Off"}</span>
           </label>
         </td>`
      : `<td><span class="badge ${party.portalEnabled ? "badge-paid" : "badge-pending"}">${party.portalEnabled ? "On" : "Off"}</span></td>`;
    return `<tr class="party-row" onclick="openPartyWorkspace('${encodeURIComponent(party.key)}')">
      <td><strong>${esc(party.name)}</strong>${party.portalUsername ? `<br><small class="muted">Portal: ${esc(party.portalUsername)}</small>` : ""}</td>
      <td>${esc(party.customer?.customer_type || party.type)}</td>
      <td>${esc(phoneDisplay)}</td>
      <td>${esc(party.role)}</td>
      ${portalCell}
      <td class="num">${party.netBalance < 0 ? `<span class="muted">Pay</span> ${fmtINR(Math.abs(party.netBalance))}` : fmtINR(party.netBalance)}</td>
    </tr>`;
  }).join("");

  const categories = [...new Set((state.customers || []).map((c) => c.category).filter(Boolean))].sort();
  return `<div class="topbar"><h2>All Parties (${parties.length})</h2><div class="invoice-top-actions"><button class="btn btn-sm btn-outline" onclick="switchTab('shared_ledger')">SharedLedger</button>${hasPerm("reports") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>` : ""}${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}<button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button></div></div>
    <div class="party-summary-tabs four-col"><button class="${state.partyFilter === "ALL" ? "active" : ""}" onclick="state.partyFilter='ALL';renderApp()"><span>All Parties</span><strong>${parties.length}</strong></button><button class="${state.partyFilter === "SUPPLIERS" ? "active" : ""}" onclick="state.partyFilter='SUPPLIERS';renderApp()"><span>Suppliers</span><strong>${parties.filter((p) => p.role === "SUPPLIER" || p.role === "BOTH" || p.purchases.length > 0).length}</strong></button><button class="${state.partyFilter === "TO_COLLECT" ? "active" : ""}" onclick="state.partyFilter='TO_COLLECT';renderApp()"><span>To Collect</span><strong>${fmtINR(collectTotal)}</strong></button><button class="${state.partyFilter === "TO_PAY" ? "active" : ""}" onclick="state.partyFilter='TO_PAY';renderApp()"><span>To Pay</span><strong>${fmtINR(payTotal)}</strong></button></div>
    <div class="card party-register-card">
      <div class="party-register-tools" style="justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search party name, phone, GSTIN" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></label>
          <select class="invoice-filter" onchange="state.partyCategory=this.value;renderApp()">
            <option value="ALL">All Categories</option>
            ${categories.map((cat) => `<option value="${esc(cat)}" ${state.partyCategory === cat ? "selected" : ""}>${esc(cat)}</option>`).join("")}
          </select>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <span class="list-count-pill">Showing ${filtered.length} of ${parties.length} parties</span>
          ${canEditParties ? `<button class="btn btn-primary" onclick="openAddCustomerModal()">+ Create Party</button>` : ""}
        </div>
      </div>
      <div class="table-wrap"><table class="party-register-table"><thead><tr><th>Party Name</th><th>Type / Category</th><th>Mobile Number</th><th>Role</th><th>Client Portal</th><th class="num">Balance</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="party-empty">No parties match this filter.</td></tr>`}</tbody></table></div>
    </div>`;
}

export function renderSharedLedger() {
  const parties = getPartyRegister();
  const rawSelKey = state.sharedLedgerKey ? decodeURIComponent(String(state.sharedLedgerKey)) : "";
  const party = parties.find((p) => p.key === rawSelKey) || parties[0];
  const q = (state.partySearch || "").trim().toLocaleLowerCase();
  const list = parties.filter((p) => !q || p.name.toLocaleLowerCase().includes(q));
  const listHTML = list.map((p) => `
    <button class="party-list-row ${party && p.key === party.key ? "active" : ""}" onclick="state.sharedLedgerKey='${encodeURIComponent(p.key)}';renderApp()">
      <span><strong>${esc(p.name)}</strong><small>${esc(p.role)} · ${esc(p.type)}</small></span>
      <strong>${p.netBalance < 0 ? `Pay ${fmtINR(Math.abs(p.netBalance))}` : fmtINR(p.netBalance)}</strong>
    </button>`).join("");
  const slPeriod = state.sharedLedgerPeriod || "ALL";
  const slType = state.sharedLedgerType || "ALL";
  const rawTx = party ? [
    ...party.bills.map((b) => ({ dt: b.bill_date, kind: "Sales Invoice", num: b.bill_number, amt: b.grand_total, st: b.payment_status })),
    ...party.paymentsIn.map((pi) => ({ dt: pi.payment_date, kind: "Payment In", num: pi.payment_number, amt: pi.amount_received, st: pi.payment_mode || "Cash" })),
    ...party.purchases.map((p) => ({ dt: p.purchase_date, kind: "Purchase Invoice", num: p.purchase_number, amt: p.grand_total, st: p.payment_status })),
    ...party.paymentsOut.map((po) => ({ dt: po.payment_date, kind: "Payment Out", num: po.payment_number, amt: po.amount, st: po.payment_mode || "Bank" })),
  ].sort((a, b) => String(b.dt).localeCompare(String(a.dt))) : [];
  const txRows = rawTx.filter((t) => dateMatchesPeriod(t.dt, slPeriod, state.sharedLedgerCustomStart, state.sharedLedgerCustomEnd) && (slType === "ALL" || t.kind === slType));
  return `
    <div class="topbar">
      <h2>SharedLedger (${parties.length} Parties)</h2>
      <div class="invoice-top-actions">
        <span class="view-only-pill">👁 View Only Mode</span>
        <button class="btn btn-sm btn-outline" onclick="switchTab('customers')">← All Parties</button>
      </div>
    </div>
    <div class="party-workspace">
      <aside class="party-workspace-list">
        <div class="party-workspace-list-head"><input type="search" placeholder="Search parties" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></div>
        <div class="party-workspace-list-scroll">${listHTML || `<div class="party-empty">No parties found.</div>`}</div>
      </aside>
      <section class="party-workspace-detail">
        ${party ? `
          <div class="party-detail-heading">
            <div><small>SHARED PARTY LEDGER · VIEW ONLY</small><h2>${esc(party.name)}</h2><span>${esc(party.customer?.phone || party.client?.phone || "No phone")} · ${esc(party.role)}</span></div>
            <div class="party-detail-actions">
              ${renderPartyBalanceChipHTML(party)}
              <button class="btn btn-outline" onclick="window.print()">Print Ledger</button>
            </div>
          </div>
          <div class="invoice-toolbar">
            ${renderPeriodSelectHTML(slPeriod, "state.sharedLedgerPeriod=this.value;renderApp()", "SharedLedger date range")}
            <select aria-label="SharedLedger transaction type" class="invoice-filter" onchange="state.sharedLedgerType=this.value;renderApp()">
              <option value="ALL">All Types</option>
              ${["Sales Invoice", "Payment In", "Purchase Invoice", "Payment Out"].map((t) => `<option value="${t}" ${slType === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
            ${slPeriod === "CUSTOM" ? `<input class="invoice-filter" type="date" value="${esc(state.sharedLedgerCustomStart)}" onchange="state.sharedLedgerCustomStart=this.value;renderApp()" /><input class="invoice-filter" type="date" value="${esc(state.sharedLedgerCustomEnd)}" onchange="state.sharedLedgerCustomEnd=this.value;renderApp()" />` : ""}
            <div class="invoice-toolbar-spacer"></div>
            <span class="list-count-pill">Showing ${txRows.length} of ${rawTx.length}</span>
          </div>
          <div class="table-wrap"><table><thead><tr><th>Date</th><th>Transaction Type</th><th>Transaction #</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>${txRows.map((t) => `<tr><td>${esc(formatBillDate(t.dt))}</td><td>${esc(t.kind)}</td><td><strong>${esc(t.num)}</strong></td><td class="num"><strong>${fmtINR(t.amt)}</strong></td><td><span class="badge ${t.st === "PAID" ? "badge-paid" : t.st === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${esc(t.st)}</span></td></tr>`).join("") || `<tr><td colspan="5" class="party-empty">No transactions match this filter.</td></tr>`}</tbody></table></div>
        ` : `<div class="party-empty">Select a party to view its read-only SharedLedger.</div>`}
      </section>
    </div>`;
}

export async function handlePartyPortalToggle(customerId, clientId, enable, partyName = "") {
  const cid = customerId && customerId !== "null" ? Number(customerId) : null;
  const uid = clientId && clientId !== "null" ? Number(clientId) : null;
  if (!cid && uid) {
    try {
      await api(`/api/clients/${uid}/portal-toggle`, { method: "POST", body: JSON.stringify({ enabled: Boolean(enable) }) });
      toast(`Client Portal ${enable ? "enabled" : "disabled"} for ${partyName || "party"}`);
      await triggerLoadAll();
      triggerRender();
    } catch (err) {
      toast(err.message, true);
      triggerRender();
    }
    return;
  }
  const customer = state.customers.find((c) => Number(c.id) === Number(cid));
  if (!customer) { toast("Save this party to Parties register first before enabling portal.", true); triggerRender(); return; }
  if (!enable) {
    try {
      await api(`/api/parties/${cid}/portal-toggle`, { method: "POST", body: JSON.stringify({ enabled: false }) });
      toast(`Client Portal disabled for ${customer.name}`);
      await triggerLoadAll();
      triggerRender();
    } catch (err) {
      toast(err.message, true);
      triggerRender();
    }
    return;
  }
  if (customer.portal_user_id) {
    try {
      await api(`/api/parties/${cid}/portal-toggle`, { method: "POST", body: JSON.stringify({ enabled: true }) });
      toast(`Client Portal enabled (${customer.portal_username})`);
      await triggerLoadAll();
      triggerRender();
    } catch (err) {
      toast(err.message, true);
      triggerRender();
    }
    return;
  }
  const phoneDigits = String(customer.phone || "").replace(/\D+/g, "");
  const suggestedUser = phoneDigits.length >= 7 ? phoneDigits.slice(-10) : String(customer.name || "client").toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 14) || `party${cid}`;
  openModal(
    `Enable Client Portal — ${partyName || customer.name}`,
    `<form onsubmit="submitEnablePartyPortal(event, ${cid})">
       <p style="font-size:13px;color:#475569;margin-top:0;">Create portal login credentials so <strong>${esc(customer.name)}</strong> can sign in with their phone or username and place orders directly.</p>
       <div class="form-grid">
         <div class="field"><label>Portal Username</label><input id="pt-user" required value="${esc(suggestedUser)}" /></div>
         <div class="field"><label>Portal Password (min 6 chars)</label><input id="pt-pass" type="password" minlength="6" required placeholder="Set initial password" /></div>
       </div>
       <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
         <button type="button" class="btn btn-outline" onclick="closeModal();triggerRender()">Cancel</button>
         <button type="submit" class="btn btn-primary">Enable Client Portal</button>
       </div>
     </form>`
  );
}

export async function submitEnablePartyPortal(e, customerId) {
  e.preventDefault();
  try {
    const res = await api(`/api/parties/${customerId}/portal-toggle`, {
      method: "POST",
      body: JSON.stringify({
        enabled: true,
        username: document.getElementById("pt-user").value.trim(),
        password: document.getElementById("pt-pass").value,
      }),
    });
    closeModal();
    toast(`Client Portal active! Username: ${res.portal_username}`);
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

const PARTY_CATEGORIES = ["Retail", "Wholesale", "Distributor", "Hospitality", "Corporate", "Manufacturer", "Raw Material Vendor", "Other"];

export function setPartyModalTab(tab) {
  document.querySelectorAll("[data-party-tab-btn]").forEach((b) => b.classList.toggle("active", b.dataset.partyTabBtn === tab));
  document.querySelectorAll("[data-party-tab-panel]").forEach((p) => { p.style.display = p.dataset.partyTabPanel === tab ? "block" : "none"; });
}

function renderPartyFormModal(c = null) {
  const isEdit = Boolean(c);
  const title = isEdit ? `Edit Party — ${c.company_name || c.name}` : "Create Party";
  const partyName = c ? (c.company_name || c.name) : "";
  const catOpts = PARTY_CATEGORIES.map((cat) => `<option value="${esc(cat)}" ${c?.category === cat ? "selected" : ""}>${esc(cat)}</option>`).join("");
  openModal(title, `<form id="party-modal-form" onsubmit="submitPartyModal(event, ${c ? c.id : "null"}, false)">
    <div class="modal-tab-layout">
      <div class="modal-tab-rail">
        <button type="button" class="active" data-party-tab-btn="basic" onclick="setPartyModalTab('basic')">Basic Details *</button>
        <button type="button" data-party-tab-btn="address" onclick="setPartyModalTab('address')">Address</button>
        <button type="button" data-party-tab-btn="credit" onclick="setPartyModalTab('credit')">Credit Settings</button>
        <button type="button" data-party-tab-btn="bank" onclick="setPartyModalTab('bank')">Contact &amp; Bank</button>
      </div>
      <div class="modal-tab-body">
        <div data-party-tab-panel="basic">
          <div class="form-grid">
            <div class="field"><label>Party Name *</label><input id="cu-name" required value="${esc(partyName)}" oninput="document.getElementById('cu-save-btn').disabled=!this.value.trim();if(document.getElementById('cu-save-new'))document.getElementById('cu-save-new').disabled=!this.value.trim();" /></div>
            <div class="field"><label>Party Type</label><select id="cu-role"><option value="CUSTOMER" ${c?.party_role === "CUSTOMER" || !c ? "selected" : ""}>Customer</option><option value="SUPPLIER" ${c?.party_role === "SUPPLIER" ? "selected" : ""}>Supplier</option><option value="BOTH" ${c?.party_role === "BOTH" ? "selected" : ""}>Both</option></select></div>
            <div class="field"><label>Party Category</label><select id="cu-cat"><option value="">— Select Category —</option>${catOpts}</select></div>
            <div class="field"><label>Mobile Number</label><input id="cu-phone" value="${esc(c?.phone || "")}" /></div>
            <div class="field"><label>GSTIN (auto-marks B2B)</label><input id="cu-gstin" value="${esc(c?.gstin || "")}" /></div>
            <div class="field"><label>PAN Number</label><input id="cu-pan" value="${esc(c?.pan || "")}" /></div>
            <div class="field"><label>Email</label><input id="cu-email" type="email" value="${esc(c?.email || "")}" /></div>
            <div class="field"><label>Opening Balance (₹)</label><div style="display:flex;gap:6px;"><input id="cu-ob" type="number" step="0.01" value="${Number(c?.opening_balance || 0)}" style="flex:1;" /><select id="cu-ob-type" style="width:120px;"><option value="TO_COLLECT" ${c?.opening_balance_type !== "TO_PAY" ? "selected" : ""}>To Collect</option><option value="TO_PAY" ${c?.opening_balance_type === "TO_PAY" ? "selected" : ""}>To Pay</option></select></div></div>
          </div>
        </div>
        <div data-party-tab-panel="address" style="display:none;">
          <div class="form-grid">
            <div class="field" style="grid-column:1 / -1;"><label>Billing Address</label><input id="cu-addr" value="${esc(c?.address || "")}" /></div>
            <div class="field"><label>Pincode</label><input id="cu-pin" value="${esc(c?.pincode || "")}" /></div>
            <div class="field"><label>City</label><input id="cu-city" value="${esc(c?.city || "")}" /></div>
            <div class="field"><label>State</label><input id="cu-state" value="${esc(c?.state || state.settings.business_state || "Haryana")}" /></div>
          </div>
        </div>
        <div data-party-tab-panel="credit" style="display:none;">
          <div class="form-grid">
            <div class="field"><label>Credit Period (Days)</label><input id="cu-cp" type="number" min="0" value="${Number(c?.credit_period_days ?? 30)}" /></div>
            <div class="field"><label>Credit Limit (₹)</label><input id="cu-cl" type="number" min="0" step="0.01" value="${Number(c?.credit_limit || 0)}" /></div>
          </div>
        </div>
        <div data-party-tab-panel="bank" style="display:none;">
          <div class="form-grid">
            <div class="field"><label>Contact Person Name</label><input id="cu-cperson" value="${esc(c?.contact_person || "")}" /></div>
            <div class="field"><label>Date of Birth</label><input id="cu-dob" type="date" value="${esc(c?.contact_dob || "")}" /></div>
            <div class="field"><label>Bank Account Number</label><input id="cu-acct" value="${esc(c?.bank_account_no || "")}" /></div>
            <div class="field"><label>Re-Enter Account Number</label><input id="cu-acct2" value="${esc(c?.bank_account_no || "")}" /></div>
            <div class="field"><label>IFSC Code</label><input id="cu-ifsc" value="${esc(c?.bank_ifsc || "")}" /></div>
            <div class="field"><label>Account Holder Name</label><input id="cu-holder" value="${esc(c?.bank_holder_name || "")}" /></div>
            <div class="field"><label>Bank Name</label><input id="cu-bname" value="${esc(c?.bank_name || "")}" /></div>
            <div class="field"><label>Branch Name</label><input id="cu-branch" value="${esc(c?.bank_branch || "")}" /></div>
            <div class="field"><label>UPI ID</label><input id="cu-upi" value="${esc(c?.upi_id || "")}" /></div>
          </div>
        </div>
      </div>
    </div>
    <div style="display:flex;justify-content:space-between;gap:8px;margin-top:14px;flex-wrap:wrap;">
      ${isEdit ? `<button type="button" class="btn btn-danger" onclick="deleteParty(${c.id})">Delete Party</button>` : `<span></span>`}
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        ${!isEdit ? `<button id="cu-save-new" type="button" class="btn btn-outline" ${!partyName ? "disabled" : ""} onclick="submitPartyModal(event, null, true)">Save &amp; New</button>` : ""}
        <button id="cu-save-btn" class="btn btn-primary" type="submit" ${!partyName ? "disabled" : ""}>${isEdit ? "Update Party" : "Save Party"}</button>
      </div>
    </div>
  </form>`);
}

export function openAddCustomerModal() {
  renderPartyFormModal(null);
}

export function openEditPartyModal(id) {
  const c = state.customers.find((x) => Number(x.id) === Number(id));
  if (!c) return;
  renderPartyFormModal(c);
}

export async function submitPartyModal(e, id = null, saveAndNew = false) {
  e?.preventDefault?.();
  const gstin = document.getElementById("cu-gstin").value.trim();
  const acct = document.getElementById("cu-acct").value.trim();
  const acct2 = document.getElementById("cu-acct2").value.trim();
  if (acct && acct !== acct2) {
    toast("Bank Account Number and Re-Entered Account Number must match.", true);
    setPartyModalTab("bank");
    return;
  }
  const payload = {
    name: document.getElementById("cu-name").value.trim(),
    party_role: document.getElementById("cu-role").value,
    category: document.getElementById("cu-cat").value,
    customer_type: gstin ? "B2B" : "B2C",
    phone: document.getElementById("cu-phone").value.trim(),
    email: document.getElementById("cu-email").value.trim(),
    gstin,
    pan: document.getElementById("cu-pan").value.trim(),
    opening_balance: parseFloat(document.getElementById("cu-ob").value || 0),
    opening_balance_type: document.getElementById("cu-ob-type").value,
    address: document.getElementById("cu-addr").value.trim(),
    pincode: document.getElementById("cu-pin").value.trim(),
    city: document.getElementById("cu-city").value.trim(),
    state: document.getElementById("cu-state").value.trim(),
    credit_period_days: parseInt(document.getElementById("cu-cp").value || 30, 10),
    credit_limit: parseFloat(document.getElementById("cu-cl").value || 0),
    contact_person: document.getElementById("cu-cperson").value.trim(),
    contact_dob: document.getElementById("cu-dob").value,
    bank_account_no: acct,
    confirm_bank_account_no: acct2,
    bank_ifsc: document.getElementById("cu-ifsc").value.trim(),
    bank_holder_name: document.getElementById("cu-holder").value.trim(),
    bank_name: document.getElementById("cu-bname").value.trim(),
    bank_branch: document.getElementById("cu-branch").value.trim(),
    upi_id: document.getElementById("cu-upi").value.trim(),
  };
  try {
    if (id) {
      await api(`/api/customers/${id}`, { method: "PUT", body: JSON.stringify(payload) });
      closeModal();
      toast("Party updated!");
    } else {
      await api("/api/customers", { method: "POST", body: JSON.stringify(payload) });
      toast("Party saved!");
      if (saveAndNew) {
        await triggerLoadAll();
        renderPartyFormModal(null);
        return;
      }
      closeModal();
    }
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
    if (!id && isNetworkError(err)) {
      await queueOfflineMutation("CREATE_PARTY", "", payload);
      closeModal();
      toast("Party saved offline — will sync to Mac.");
      triggerRender();
      return;
    }
    toast(err.message, true);
  }
}

export async function deleteParty(id) {
  if (!window.confirm("Delete this party? Parties with existing invoices cannot be deleted.")) return;
  try {
    await api(`/api/customers/${id}`, { method: "DELETE" });
    closeModal();
    state.partySelectedKey = "";
    toast("Party deleted.");
    await triggerLoadAll();
    triggerRender();
  } catch (err) {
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
