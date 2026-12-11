/* Phase 3C Business & GST Reports: Directory, GSTR-1/2/3B, P&L, Balance Sheet, Daybook, Bill Profit, HSN, Stock & Party Outstanding */
import { api, closeModal, dateMatchesPeriod, esc, fmtINR, hasPerm, openModal, renderPeriodSelectHTML, state, toast, triggerLoadAll, triggerRender } from "../state.js";
import { billOutstandingAmount, formatBillDate } from "../print.js";
import { getPartyRegister } from "./parties.js";

let activeReportTab = "sales_gst";
let reportDirFilter = "ALL";
let reportDirSearch = "";
let gstr1SubTab = "sales";
let gstr1PortalView = false;
let gstr2SubTab = "purchases";
let daybookType = "ALL";
let daybookSearch = "";
let partyOutTab = "ALL";
let partyOutCategory = "ALL";
let profitSearch = "";
let stockSearch = "";

const REPORT_CARDS = [
  ["sales_gst", "Sales Summary", "GST", "Invoice totals, B2B/B2C split & CSV export"],
  ["gstr1", "GSTR-1 (Sales)", "GST", "B2B, B2C, Credit/Debit Notes & GSTR-1 JSON"],
  ["gstr2", "GSTR-2 (Purchase)", "GST", "Purchases, Purchase Returns & Input Tax Credit"],
  ["gstr3b", "GSTR-3B Summary", "GST", "Tables 3.1, 3.2, 4 Eligible ITC & 5 Exempt"],
  ["hsn_summary", "HSN Wise Sales", "Item", "HSN code wise Qty, Taxable Value & CGST/SGST/IGST"],
  ["profit_loss", "Profit & Loss", "Financials", "Gross Profit, Operating Expenses & Net Profit"],
  ["balance_sheet", "Balance Sheet", "Financials", "Receivables, Cash/Bank, Inventory vs Liabilities"],
  ["daybook", "Daybook", "Transaction", "Chronological register of all money in/out & bills"],
  ["bill_profit", "Bill Wise Profit", "Transaction", "Per-invoice sales, COGS, operating cost & margin %"],
  ["purchases_expenses", "Purchases & Expenses", "Transaction", "Supplier bills, GST ITC & expense breakdown"],
  ["stock_summary", "Stock Summary", "Item", "Live valuation & quantity movements by SKU"],
  ["party_outstanding", "Party Wise Outstanding", "Party", "All / To Collect / To Pay balances by category"],
];

export function setReportTab(tab) { activeReportTab = tab; triggerRender(); }
export function setReportDirFilter(cat) { reportDirFilter = cat; triggerRender(); }
export function setReportDirSearch(val) { reportDirSearch = val; triggerRender(); }
export function setGstr1SubTab(tab) { gstr1SubTab = tab; triggerRender(); }
export function setGstr1PortalView(v) { gstr1PortalView = Boolean(v); triggerRender(); }
export function setGstr2SubTab(tab) { gstr2SubTab = tab; triggerRender(); }
export function setDaybookFilter(type, search) {
  if (type !== null) daybookType = type;
  if (search !== null) daybookSearch = search;
  triggerRender();
}
export function setPartyOutFilter(tab, cat) {
  if (tab !== null) partyOutTab = tab;
  if (cat !== null) partyOutCategory = cat;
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
  const rq = reportDirSearch.trim().toLocaleLowerCase();
  const visibleCards = REPORT_CARDS.filter(([, title, cat, desc]) =>
    (reportDirFilter === "ALL" || cat === reportDirFilter) &&
    (!rq || `${title} ${cat} ${desc}`.toLocaleLowerCase().includes(rq))
  );

  let tabContent = "";
  if (activeReportTab === "gstr1") {
    const g1 = r?.gstr1 || { sales: [], credit_notes: [], debit_notes: [], hsn_summary: [] };
    const activeRows = gstr1SubTab === "cn" ? (g1.credit_notes || []) : gstr1SubTab === "dn" ? (g1.debit_notes || []) : (g1.sales || []);
    const renderG1Row = (row) => {
      const gstin = row.customer_gstin || row.supplier_gstin || "Unregistered";
      const party = row.customer_name || row.supplier_name || "—";
      const pos = row.customer_state || row.supplier_state || "Haryana";
      const num = row.bill_number || row.voucher_number;
      const dt = row.bill_date || row.voucher_date;
      const taxable = Number(row.subtotal || 0);
      const cgst = Number(row.cgst_total || 0);
      const sgst = Number(row.sgst_total || 0);
      const igst = Number(row.igst_total || 0);
      const taxTot = Number(row.gst_total || 0);
      const grand = Number(row.grand_total || 0);
      return `<tr>
        <td>${esc(gstin)}</td>
        <td><strong>${esc(party)}</strong></td>
        <td>${esc(pos)}</td>
        <td><strong>${esc(num)}</strong></td>
        <td>${esc(formatBillDate(dt))}</td>
        <td class="num">${fmtINR(taxable)}</td>
        <td class="num">${fmtINR(cgst)}</td>
        <td class="num">${fmtINR(sgst)}</td>
        <td class="num">${fmtINR(igst)}</td>
        <td class="num"><strong>${fmtINR(taxTot)}</strong></td>
        <td class="num"><strong>${fmtINR(grand)}</strong></td>
      </tr>`;
    };
    let bodyHTML = "";
    if (gstr1PortalView) {
      const salesAll = g1.sales || [];
      const b2bSales = salesAll.filter((x) => (x.customer_gstin || "").trim() || x.bill_type === "B2B");
      const b2cSales = salesAll.filter((x) => !(x.customer_gstin || "").trim() && x.bill_type !== "B2B");
      const notesAll = [...(g1.credit_notes || []), ...(g1.debit_notes || [])];
      const hsnAll = g1.hsn_summary || [];
      const sumBucket = (arr, k) => arr.reduce((a, x) => a + Number(x[k] || 0), 0);
      const portalSections = [
        ["4A, 4B, 6B, 6C — B2B Invoices", b2bSales.length, sumBucket(b2bSales, "subtotal"), sumBucket(b2bSales, "cgst_total"), sumBucket(b2bSales, "sgst_total"), sumBucket(b2bSales, "igst_total"), sumBucket(b2bSales, "gst_total"), sumBucket(b2bSales, "grand_total")],
        ["7 — B2C (Others) Supplies", b2cSales.length, sumBucket(b2cSales, "subtotal"), sumBucket(b2cSales, "cgst_total"), sumBucket(b2cSales, "sgst_total"), sumBucket(b2cSales, "igst_total"), sumBucket(b2cSales, "gst_total"), sumBucket(b2cSales, "grand_total")],
        ["9B — Credit / Debit Notes", notesAll.length, sumBucket(notesAll, "subtotal"), sumBucket(notesAll, "cgst_total"), sumBucket(notesAll, "sgst_total"), sumBucket(notesAll, "igst_total"), sumBucket(notesAll, "gst_total"), sumBucket(notesAll, "grand_total")],
        ["12 — HSN-wise Summary", hsnAll.length, sumBucket(hsnAll, "taxable"), sumBucket(hsnAll, "cgst"), sumBucket(hsnAll, "sgst"), sumBucket(hsnAll, "igst"), sumBucket(hsnAll, "cgst") + sumBucket(hsnAll, "sgst") + sumBucket(hsnAll, "igst"), sumBucket(hsnAll, "total")],
      ];
      const sectionRows = portalSections.map(([secName, cnt, tx, c, sg, ig, totTax, totVal]) => `
        <tr>
          <td><strong>${esc(secName)}</strong></td>
          <td class="num">${cnt}</td>
          <td class="num">${fmtINR(tx)}</td>
          <td class="num">${fmtINR(c)}</td>
          <td class="num">${fmtINR(sg)}</td>
          <td class="num">${fmtINR(ig)}</td>
          <td class="num"><strong>${fmtINR(totTax)}</strong></td>
          <td class="num"><strong>${fmtINR(totVal)}</strong></td>
        </tr>`).join("");
      const detailRows = activeRows.map(renderG1Row).join("");
      bodyHTML = `
        <div class="table-wrap" style="margin-bottom:12px;">
          <table>
            <thead><tr><th>GST Portal Table</th><th class="num">Records</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total Tax</th><th class="num">Total Value</th></tr></thead>
            <tbody>${sectionRows}</tbody>
          </table>
        </div>
        ${detailRows ? `<div class="table-wrap"><table><thead><tr><th>GSTIN</th><th>Party Name</th><th>Place of Supply</th><th>Invoice #</th><th>Date</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total Tax</th><th class="num">Invoice Value</th></tr></thead><tbody>${detailRows}</tbody></table></div>` : ""}`;
    } else {
      const tableRows = activeRows.map(renderG1Row).join("");
      bodyHTML = `<div class="table-wrap"><table><thead><tr><th>GSTIN</th><th>Party Name</th><th>Place of Supply</th><th>Invoice #</th><th>Date</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total Tax</th><th class="num">Invoice Value</th></tr></thead><tbody>${tableRows || `<tr><td colspan="11" class="invoice-empty">No GSTR-1 records in this period.</td></tr>`}</tbody></table></div>`;
    }
    tabContent = `
      <div class="card">
        <div class="card-header">
          <div>
            <h3>GSTR-1 (Outward Supplies &amp; Notes)</h3>
            <small class="muted">${gstr1PortalView ? "GST Portal View (Tables 4A/4B B2B, 7 B2C Others, 9B Notes &amp; 12 HSN)" : "Invoice View"}</small>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <select class="invoice-filter" onchange="setGstr1PortalView(this.value==='portal')">
              <option value="invoice" ${!gstr1PortalView ? "selected" : ""}>Invoice View</option>
              <option value="portal" ${gstr1PortalView ? "selected" : ""}>GST Portal View</option>
            </select>
            <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('gstr1_json')">Download JSON</button>
            <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('csv')">Export CSV</button>
          </div>
        </div>
        <div class="tabs" style="margin-bottom:10px;">
          <button class="tab-btn ${gstr1SubTab === "sales" ? "active" : ""}" onclick="setGstr1SubTab('sales')">Sales (${(g1.sales || []).length})</button>
          <button class="tab-btn ${gstr1SubTab === "cn" ? "active" : ""}" onclick="setGstr1SubTab('cn')">Sales Return / Credit Note (${(g1.credit_notes || []).length})</button>
          <button class="tab-btn ${gstr1SubTab === "dn" ? "active" : ""}" onclick="setGstr1SubTab('dn')">Purchase Return / Debit Note (${(g1.debit_notes || []).length})</button>
        </div>
        ${bodyHTML}
      </div>`;
  } else if (activeReportTab === "gstr2") {
    const g2 = r?.gstr2 || { purchases: [], purchase_returns: [] };
    const rows = (gstr2SubTab === "returns" ? (g2.purchase_returns || []) : (g2.purchases || [])).map((row) => `
      <tr>
        <td>${esc(row.supplier_gstin || "Unregistered")}</td>
        <td><strong>${esc(row.supplier_name)}</strong></td>
        <td><strong>${esc(row.purchase_number || row.voucher_number)}</strong>${row.supplier_invoice_no ? `<br><small class="muted">Orig: ${esc(row.supplier_invoice_no)}</small>` : ""}</td>
        <td>${esc(formatBillDate(row.purchase_date || row.voucher_date))}</td>
        <td class="num">${fmtINR(row.subtotal)}</td>
        <td class="num">${fmtINR(row.cgst_total)}</td>
        <td class="num">${fmtINR(row.sgst_total)}</td>
        <td class="num">${fmtINR(row.igst_total)}</td>
        <td class="num"><strong>${fmtINR(row.gst_total)}</strong></td>
        <td class="num"><strong>${fmtINR(row.grand_total)}</strong></td>
      </tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header">
          <h3>GSTR-2 (Inward Purchases &amp; ITC)</h3>
          <button class="btn btn-sm btn-outline" onclick="downloadReportCSV('purchases_csv')">Export Purchases CSV</button>
        </div>
        <div class="tabs" style="margin-bottom:10px;">
          <button class="tab-btn ${gstr2SubTab === "purchases" ? "active" : ""}" onclick="setGstr2SubTab('purchases')">Purchases (${(g2.purchases || []).length})</button>
          <button class="tab-btn ${gstr2SubTab === "returns" ? "active" : ""}" onclick="setGstr2SubTab('returns')">Purchase Return / DN (${(g2.purchase_returns || []).length})</button>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Supplier GSTIN</th><th>Supplier</th><th>Voucher / Orig #</th><th>Date</th><th class="num">Taxable</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total ITC</th><th class="num">Total</th></tr></thead><tbody>${rows || `<tr><td colspan="10" class="invoice-empty">No GSTR-2 purchase records in this period.</td></tr>`}</tbody></table></div>
      </div>`;
  } else if (activeReportTab === "gstr3b") {
    const g3 = r?.gstr3b || {};
    tabContent = `
      <div class="card">
        <div class="card-header"><h3>GSTR-3B Monthly Tax Summary</h3><button class="btn btn-sm btn-outline" onclick="window.print()">Print PDF</button></div>
        <div class="table-wrap"><table>
          <thead><tr><th>GSTR-3B Section</th><th>Particulars</th><th class="num">Taxable / Base Value</th><th class="num">Tax Amount</th></tr></thead>
          <tbody>
            <tr><td><strong>3.1 Outward Supplies</strong></td><td>Outward Taxable Supplies (other than zero/nil rated)</td><td class="num">${fmtINR(g3.outward_taxable)}</td><td class="num"><strong>${fmtINR(g3.outward_gst)}</strong></td></tr>
            <tr><td><strong>3.2 Inter-State Unregistered</strong></td><td>Supplies made to Unregistered / B2C Outside State</td><td class="num">${fmtINR(g3.interstate_unregistered)}</td><td class="num">—</td></tr>
            <tr><td><strong>4. Eligible ITC (A)</strong></td><td>All Other Input Tax Credit (Purchases + Eligible Expenses)</td><td class="num">—</td><td class="num" style="color:#15803d;"><strong>${fmtINR(g3.itc_available)}</strong></td></tr>
            <tr><td><strong>4. Ineligible ITC (D)</strong></td><td>Blocked / Ineligible Expense GST</td><td class="num">—</td><td class="num" style="color:#dc2626;">${fmtINR(g3.itc_ineligible)}</td></tr>
            <tr><td><strong>5. Exempt / Nil-Rated</strong></td><td>Zero-tax Outward Supplies</td><td class="num">${fmtINR(g3.outward_exempt)}</td><td class="num">₹0.00</td></tr>
            <tr><th colspan="3">Estimated Net GST Payable (Output Tax − Eligible ITC)</th><th class="num" style="font-size:15px;">${fmtINR(g3.net_gst_payable)}</th></tr>
          </tbody>
        </table></div>
      </div>`;
  } else if (activeReportTab === "hsn_summary") {
    const hRows = (r?.gstr1?.hsn_summary || []).map((h) => `<tr>
      <td><strong>${esc(h.hsn_code)}</strong></td>
      <td>${esc(h.description)}</td>
      <td class="num">${h.gst_rate}%</td>
      <td class="num">${h.qty}</td>
      <td class="num">${fmtINR(h.taxable)}</td>
      <td class="num">${fmtINR(h.cgst)}</td>
      <td class="num">${fmtINR(h.sgst)}</td>
      <td class="num">${fmtINR(h.igst)}</td>
      <td class="num"><strong>${fmtINR(h.total)}</strong></td>
    </tr>`).join("");
    tabContent = `<div class="card"><div class="card-header"><h3>HSN Wise Sales Summary (${(r?.gstr1?.hsn_summary || []).length} groups)</h3></div><div class="table-wrap"><table><thead><tr><th>HSN / SAC</th><th>Item Sample</th><th class="num">GST %</th><th class="num">Qty</th><th class="num">Taxable Value</th><th class="num">CGST</th><th class="num">SGST</th><th class="num">IGST</th><th class="num">Total Value</th></tr></thead><tbody>${hRows || `<tr><td colspan="9" class="invoice-empty">No HSN itemized sales in this period.</td></tr>`}</tbody></table></div></div>`;
  } else if (activeReportTab === "profit_loss") {
    const pl = r?.profit_loss || {};
    const expCats = (pl.expenses_by_category || []).map((ec) => `<tr><td style="padding-left:28px;" class="muted">· ${esc(ec.category)}</td><td class="num" style="color:#dc2626;">− ${fmtINR(ec.amount)}</td></tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header"><h3>Profit &amp; Loss Statement (${esc(r?.start_date)} to ${esc(r?.end_date)})</h3><button class="btn btn-sm btn-outline" onclick="window.print()">Print PDF</button></div>
        <div class="table-wrap"><table>
          <thead><tr><th>Particulars</th><th class="num">Amount</th></tr></thead>
          <tbody>
            <tr><td><strong>Sale (+)</strong></td><td class="num" style="color:#15803d;">${fmtINR(pl.sales)}</td></tr>
            <tr><td>Credit Note / Sales Return (−)</td><td class="num" style="color:#dc2626;">− ${fmtINR(pl.sales_returns)}</td></tr>
            <tr><td>Purchase (−)</td><td class="num" style="color:#dc2626;">− ${fmtINR(pl.purchases)}</td></tr>
            <tr><td>Debit Note / Purchase Return (+)</td><td class="num" style="color:#15803d;">+ ${fmtINR(pl.purchase_returns)}</td></tr>
            <tr><td>Tax Payable (−)</td><td class="num">− ${fmtINR(pl.tax_payable)}</td></tr>
            <tr><td>Tax Receivable / ITC (+)</td><td class="num">+ ${fmtINR(pl.tax_receivable)}</td></tr>
            <tr><td>Closing Inventory Valuation (Memo)</td><td class="num muted">${fmtINR(pl.closing_stock)}</td></tr>
            <tr style="background:#f8fafc;"><th>Gross Profit</th><th class="num" style="color:${Number(pl.gross_profit || 0) >= 0 ? "#15803d" : "#dc2626"};">${fmtINR(pl.gross_profit)}</th></tr>
            <tr><td><strong>Indirect Expenses (−)</strong></td><td class="num" style="color:#dc2626;">− ${fmtINR(pl.expenses)}</td></tr>
            ${expCats}
            <tr style="background:#eef2ff;"><th>Net Profit</th><th class="num" style="font-size:15px;color:${Number(pl.net_profit || 0) >= 0 ? "#15803d" : "#dc2626"};">${fmtINR(pl.net_profit)}</th></tr>
          </tbody>
        </table></div>
      </div>`;
  } else if (activeReportTab === "balance_sheet") {
    const bs = r?.balance_sheet || { liabilities: {}, assets: {} };
    const l = bs.liabilities || {};
    const a = bs.assets || {};
    tabContent = `
      <div class="dash-split">
        <div class="card">
          <div class="card-header"><h3>Liabilities</h3><strong>${fmtINR(l.total)}</strong></div>
          <div class="table-wrap"><table><tbody>
            <tr><td>Accounts Payable (Suppliers)</td><td class="num">${fmtINR(l.accounts_payable)}</td></tr>
            <tr><td>Output Tax Payable</td><td class="num">${fmtINR(l.tax_payable)}</td></tr>
            <tr><td>Net Income (Period Retained)</td><td class="num">${fmtINR(l.net_income)}</td></tr>
            <tr><th>Total Liabilities</th><th class="num">${fmtINR(l.total)}</th></tr>
          </tbody></table></div>
        </div>
        <div class="card">
          <div class="card-header"><h3>Assets</h3><strong>${fmtINR(a.total)}</strong></div>
          <div class="table-wrap"><table><tbody>
            <tr><td>Cash In Hand</td><td class="num">${fmtINR(a.cash_in_hand)}</td></tr>
            <tr><td>Cash In Bank</td><td class="num">${fmtINR(a.cash_in_bank)}</td></tr>
            <tr><td>Accounts Receivable (To Collect)</td><td class="num">${fmtINR(a.accounts_receivable)}</td></tr>
            <tr><td>Inventory In Hand</td><td class="num">${fmtINR(a.inventory)}</td></tr>
            <tr><td>Tax Receivable / Eligible ITC</td><td class="num">${fmtINR(a.tax_receivable)}</td></tr>
            <tr><th>Total Assets</th><th class="num">${fmtINR(a.total)}</th></tr>
          </tbody></table></div>
        </div>
      </div>`;
  } else if (activeReportTab === "daybook") {
    const dq = daybookSearch.trim().toLocaleLowerCase();
    const list = (r?.daybook || []).filter((d) =>
      (daybookType === "ALL" || d.txn_type === daybookType) &&
      (!dq || [d.party_name, d.txn_no, d.txn_type].join(" ").toLocaleLowerCase().includes(dq))
    );
    const inTot = list.reduce((s2, d) => s2 + Number(d.money_in || 0), 0);
    const outTot = list.reduce((s2, d) => s2 + Number(d.money_out || 0), 0);
    const dTypes = [...new Set((r?.daybook || []).map((d) => d.txn_type))].sort();
    const rows = list.map((d) => `<tr>
      <td>${esc(formatBillDate(d.date))}</td>
      <td><span class="badge badge-b2b">${esc(d.txn_type)}</span></td>
      <td><strong>${esc(d.txn_no)}</strong></td>
      <td>${esc(d.party_name)}</td>
      <td class="num">${fmtINR(d.total_amount)}</td>
      <td class="num" style="color:#15803d;">${d.money_in > 0 ? fmtINR(d.money_in) : "—"}</td>
      <td class="num" style="color:#dc2626;">${d.money_out > 0 ? fmtINR(d.money_out) : "—"}</td>
      <td class="num">${fmtINR(d.balance)}</td>
    </tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header"><h3>Daybook (Net Flow: ${fmtINR(inTot - outTot)})</h3><span class="list-count-pill">In ${fmtINR(inTot)} · Out ${fmtINR(outTot)}</span></div>
        <div class="invoice-toolbar">
          <label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search party, txn #..." value="${esc(daybookSearch)}" oninput="setDaybookFilter(null, this.value)" /></label>
          <select class="invoice-filter" onchange="setDaybookFilter(this.value, null)">
            <option value="ALL">All Transaction Types</option>
            ${dTypes.map((t) => `<option value="${esc(t)}" ${daybookType === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
          </select>
          <div class="invoice-toolbar-spacer"></div>
          <span class="list-count-pill">${list.length} entries</span>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Txn #</th><th>Party Name</th><th class="num">Total</th><th class="num">Money In</th><th class="num">Money Out</th><th class="num">Balance</th></tr></thead><tbody>${rows || `<tr><td colspan="8" class="invoice-empty">No daybook entries match this filter.</td></tr>`}</tbody></table></div>
      </div>`;
  } else if (activeReportTab === "bill_profit") {
    const pq = profitSearch.trim().toLocaleLowerCase();
    const list = (r?.bill_profit || []).filter((b) => !pq || [b.bill_number, b.customer_name].join(" ").toLocaleLowerCase().includes(pq));
    const rows = list.map((b) => `<tr>
      <td>${esc(formatBillDate(b.bill_date))}</td>
      <td><button class="party-invoice-link" onclick="openBillDetail(${b.id})">${esc(b.bill_number)}</button></td>
      <td>${esc(b.customer_name)}</td>
      <td class="num">${fmtINR(b.sales_amount)}</td>
      <td class="num">${fmtINR(b.cogs_amount)}</td>
      <td class="num">${fmtINR(b.operating_costs)}</td>
      <td class="num" style="color:${b.net_profit >= 0 ? "#15803d" : "#dc2626"};"><strong>${fmtINR(b.net_profit)}</strong></td>
      <td class="num">${b.margin_pct}%</td>
    </tr>`).join("");
    tabContent = `<div class="card"><div class="card-header"><h3>Bill Wise Profit (${list.length} invoices)</h3><label class="invoice-search" style="max-width:260px;"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search invoice #, party..." value="${esc(profitSearch)}" oninput="setProfitSearch(this.value)" /></label></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice #</th><th>Party</th><th class="num">Sales (Ex Tax)</th><th class="num">COGS</th><th class="num">Deliv/Label</th><th class="num">Net Profit</th><th class="num">Margin</th></tr></thead><tbody>${rows || `<tr><td colspan="8" class="invoice-empty">No bill profit rows in this period.</td></tr>`}</tbody></table></div></div>`;
  } else if (activeReportTab === "purchases_expenses") {
    const pRows = (r?.purchases || []).map((p) => `<tr><td>${esc(formatBillDate(p.purchase_date))}</td><td><strong>${esc(p.purchase_number)}</strong></td><td>${esc(p.supplier_name)}</td><td class="num">${fmtINR(p.gst_total)}</td><td class="num"><strong>${fmtINR(p.grand_total)}</strong></td><td><span class="badge ${p.payment_status === "PAID" ? "badge-paid" : "badge-unpaid"}">${esc(p.payment_status)}</span></td></tr>`).join("");
    const eRows = (r?.expenses || []).map((e) => `<tr><td>${esc(formatBillDate(e.expense_date))}</td><td><strong>${esc(e.expense_number)}</strong></td><td>${esc(e.category)}</td><td>${esc(e.party_name || "—")}</td><td class="num">${fmtINR(e.gst_amount)}</td><td class="num"><strong>${fmtINR(e.total_amount)}</strong></td></tr>`).join("");
    tabContent = `
      <div class="card"><div class="card-header"><h3>Purchase Invoices (${(r?.purchases || []).length})</h3><button class="btn btn-sm btn-outline" onclick="downloadReportCSV('purchases_csv')">Export Purchases CSV</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Purchase #</th><th>Supplier</th><th class="num">Input GST</th><th class="num">Total</th><th>Status</th></tr></thead><tbody>${pRows || `<tr><td colspan="6" class="invoice-empty">No purchases in this period.</td></tr>`}</tbody></table></div></div>
      <div class="card"><div class="card-header"><h3>Expenses (${(r?.expenses || []).length})</h3><button class="btn btn-sm btn-outline" onclick="downloadReportCSV('expenses_csv')">Export Expenses CSV</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Expense #</th><th>Category</th><th>Vendor</th><th class="num">GST Input</th><th class="num">Total</th></tr></thead><tbody>${eRows || `<tr><td colspan="6" class="invoice-empty">No expenses in this period.</td></tr>`}</tbody></table></div></div>`;
  } else if (activeReportTab === "stock_summary") {
    const sq = stockSearch.trim().toLocaleLowerCase();
    const prods = state.products.filter((p) => !sq || [p.sku, p.name, p.hsn_code, p.batch_no].join(" ").toLocaleLowerCase().includes(sq));
    const valRows = prods.map((p) => {
      const price = Number(p.b2c_price || p.b2b_price || 0);
      const val = Number(p.stock_qty || 0) * price;
      return `<tr><td><strong>${esc(p.sku)}</strong></td><td>${esc(p.name)}</td><td>${esc(p.hsn_code || "—")}</td><td class="num">${p.stock_qty}</td><td class="num">${p.reserved_qty}</td><td class="num">${p.available_qty}</td><td class="num">${fmtINR(price)}</td><td class="num"><strong>${fmtINR(val)}</strong></td></tr>`;
    }).join("");
    const totalStockVal = prods.reduce((sum, p) => sum + Number(p.stock_qty || 0) * Number(p.b2c_price || p.b2b_price || 0), 0);
    const totalUnits = prods.reduce((sum, p) => sum + Number(p.stock_qty || 0), 0);
    tabContent = `
      <div class="kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr));"><div class="kpi-card"><div class="label">Total Physical Units</div><div class="value">${totalUnits}</div></div><div class="kpi-card"><div class="label">Estimated Inventory Value</div><div class="value">${fmtINR(totalStockVal)}</div></div></div>
      <div class="card"><div class="card-header"><h3>Live Stock Valuation (${prods.length})</h3><label class="invoice-search" style="max-width:250px;"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search item / SKU..." value="${esc(stockSearch)}" oninput="setStockSearch(this.value)" /></label></div><div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>HSN</th><th class="num">Physical</th><th class="num">Reserved</th><th class="num">Available</th><th class="num">Selling Price</th><th class="num">Value</th></tr></thead><tbody>${valRows || `<tr><td colspan="8" class="invoice-empty">No products match.</td></tr>`}</tbody></table></div></div>`;
  } else if (activeReportTab === "party_outstanding") {
    const allP = getPartyRegister();
    const cats = [...new Set(allP.map((p) => p.customer?.category).filter(Boolean))].sort();
    const parties = allP.filter((p) => {
      const catOk = partyOutCategory === "ALL" || (p.customer?.category || "Uncategorized") === partyOutCategory;
      const tabOk = partyOutTab === "COLLECT" ? p.collectible > 0 : partyOutTab === "PAY" ? p.payable > 0 : (p.collectible > 0 || p.payable > 0);
      return catOk && tabOk;
    });
    const rows = parties.map((p) => `<tr><td><strong>${esc(p.name)}</strong></td><td>${esc(p.customer?.category || "—")}</td><td>${esc(p.customer?.phone || p.client?.phone || "—")}</td><td class="num">${p.collectible > 0 ? fmtINR(p.collectible) : "—"}</td><td class="num">${p.payable > 0 ? fmtINR(p.payable) : "—"}</td><td class="num"><strong>${p.netBalance < 0 ? `Pay ${fmtINR(Math.abs(p.netBalance))}` : fmtINR(p.netBalance)}</strong></td></tr>`).join("");
    tabContent = `
      <div class="card">
        <div class="card-header"><h3>Party Wise Outstanding (${parties.length})</h3></div>
        <div class="invoice-toolbar">
          <div class="tabs" style="margin:0;">
            <button class="tab-btn ${partyOutTab === "ALL" ? "active" : ""}" onclick="setPartyOutFilter('ALL', null)">All</button>
            <button class="tab-btn ${partyOutTab === "COLLECT" ? "active" : ""}" onclick="setPartyOutFilter('COLLECT', null)">To Collect</button>
            <button class="tab-btn ${partyOutTab === "PAY" ? "active" : ""}" onclick="setPartyOutFilter('PAY', null)">To Pay</button>
          </div>
          <select class="invoice-filter" onchange="setPartyOutFilter(null, this.value)">
            <option value="ALL">All Categories</option>
            ${cats.map((c) => `<option value="${esc(c)}" ${partyOutCategory === c ? "selected" : ""}>${esc(c)}</option>`).join("")}
          </select>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Party</th><th>Category</th><th>Phone</th><th class="num">To Collect</th><th class="num">To Pay</th><th class="num">Closing Net</th></tr></thead><tbody>${rows || `<tr><td colspan="6" class="invoice-empty">No outstanding receivables or payables match this filter.</td></tr>`}</tbody></table></div>
      </div>`;
  } else {
    const billRows = (r?.bills || []).map((b) => `<tr><td>${esc(formatBillDate(b.bill_date))}</td><td><strong>${esc(b.bill_number)}</strong></td><td><span class="badge ${b.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(b.bill_type)}</span></td><td>${esc(b.customer_name)}</td><td class="num">${fmtINR(b.gst_total)}</td><td class="num"><strong>${fmtINR(b.grand_total)}</strong></td><td class="num">${fmtINR(billOutstandingAmount(b))}</td></tr>`).join("");
    tabContent = `<div class="card"><div class="card-header"><h3>Sales &amp; GST Register (${(r?.bills || []).length} invoices${s.imported_sales_count ? ` · ${s.imported_sales_count} historical: ${fmtINR(s.imported_sales_total)}` : ""})</h3><button class="btn btn-sm btn-outline" onclick="downloadReportCSV('csv')">Export Sales CSV</button></div><div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice #</th><th>Type</th><th>Party</th><th class="num">GST</th><th class="num">Total</th><th class="num">Balance</th></tr></thead><tbody>${billRows || `<tr><td colspan="7" class="invoice-empty">No sales invoices in this period.</td></tr>`}</tbody></table></div></div>`;
  }

  return `
    <div class="topbar">
      <h2>Business &amp; GST Reports</h2>
      <div class="invoice-top-actions">
        <a class="btn btn-sm btn-outline" href="/api/reports?period=${esc(r?.period || "monthly")}&start_date=${esc(r?.start_date || "")}&end_date=${esc(r?.end_date || "")}&export=csv" onclick="event.preventDefault();downloadReportCSV('csv')">Export Sales CSV</a>
        <button class="btn btn-sm btn-outline" onclick="window.print()">Print Report</button>
        ${hasPerm("settings") ? `<button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>` : ""}
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="tabs">
      ${[["weekly", "Weekly"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["half_yearly", "Half-Yearly"], ["yearly", "Yearly"], ["all", "All Time"]]
        .map(([k, lbl]) => `<button class="tab-btn ${r?.period === k ? "active" : ""}" onclick="fetchReport('${k}')">${lbl}</button>`)
        .join("")}
    </div>
    <div class="card">
      <div class="invoice-toolbar" style="margin-bottom:10px;">
        <div class="field" style="margin:0;"><label>Custom Start</label><input id="rep-start" type="date" value="${esc(r?.start_date || "")}" /></div>
        <div class="field" style="margin:0;"><label>Custom End</label><input id="rep-end" type="date" value="${esc(r?.end_date || "")}" /></div>
        <button class="btn btn-primary" onclick="fetchReport('custom', document.getElementById('rep-start').value, document.getElementById('rep-end').value)">Apply Custom Range</button>
        <div class="invoice-toolbar-spacer"></div>
        <label class="invoice-search" style="max-width:260px;"><span aria-hidden="true">⌕</span><input type="search" placeholder="Find Report (GSTR-1, P&amp;L, Daybook...)" value="${esc(reportDirSearch)}" oninput="setReportDirSearch(this.value)" /></label>
      </div>
      <div class="tabs" style="margin-bottom:10px;">
        ${["ALL", "GST", "Financials", "Transaction", "Item", "Party"].map((cat) => `<button class="tab-btn ${reportDirFilter === cat ? "active" : ""}" onclick="setReportDirFilter('${cat}')">${cat === "ALL" ? "All Reports" : cat}</button>`).join("")}
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;">
        ${visibleCards.map(([id, title, cat, desc]) => `
          <button type="button" class="invoice-stat ${activeReportTab === id ? "selected" : ""}" style="min-height:66px;" onclick="setReportTab('${id}')">
            <span>${esc(cat)}</span>
            <strong style="font-size:13.5px;">${esc(title)}</strong>
            <small class="stat-count">${esc(desc)}</small>
          </button>`).join("")}
      </div>
    </div>
    <div class="kpi-grid">
      <div class="kpi-card"><div class="label">Total Revenue (${esc(r?.start_date)} to ${esc(r?.end_date)})</div><div class="value">${fmtINR(s.total_revenue)}</div></div>
      <div class="kpi-card"><div class="label">Purchases (${s.purchases_count || 0} bills)</div><div class="value">${fmtINR(s.purchases_total)}</div></div>
      <div class="kpi-card"><div class="label">Expenses (${s.expenses_count || 0})</div><div class="value">${fmtINR(s.expenses_total)}</div></div>
      <div class="kpi-card"><div class="label">Net GST (Out ${fmtINR(s.gst_collected)} − ITC ${fmtINR((s.purchase_gst_itc || 0) + (s.expense_gst_itc || 0))})</div><div class="value">${fmtINR(s.net_gst_liability)}</div></div>
    </div>
    ${tabContent}`;
}

export function setProfitSearch(val) { profitSearch = val; triggerRender(); }
export function setStockSearch(val) { stockSearch = val; triggerRender(); }

export async function downloadReportCSV(exportKind = "csv") {
  const r = state.report;
  const qs = new URLSearchParams({ period: r.period, start_date: r.start_date, end_date: r.end_date, export: exportKind });
  const res = await fetch(`/api/reports?${qs}`, { headers: { Authorization: `Bearer ${state.token}` } });
  const blob = await res.blob();
  const ext = exportKind === "gstr1_json" ? "json" : "csv";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `billeez_${exportKind}_${r.start_date}_to_${r.end_date}.${ext}`;
  a.click();
}

export function renderMfgCosts() {
  const rows = state.mfgCosts.map((c) => `<tr><td>${esc(c.cost_date)}</td><td><strong>${esc(c.manufacturer_name)}</strong><br><small>Inv: ${esc(c.invoice_number || "-")}</small></td><td>${esc(c.description)}</td><td class="num"><strong>${fmtINR(c.amount)}</strong></td><td>${esc(c.client_name || "-")}</td><td><span class="badge ${c.billed_to_client ? "badge-paid" : "badge-pending"}">${c.billed_to_client ? "Billed to Client" : "Unbilled"}</span></td></tr>`).join("");
  return `
    <div class="topbar">
      <h2>Manufacturer Label Printing Costs (${state.mfgCosts.length})</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('expenses')">Expenses</button>
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-toolbar">
      <div class="invoice-toolbar-spacer"></div>
      <button class="btn btn-primary" onclick="openMfgCostModal()">+ Log Manufacturer Invoice</button>
    </div>
    <div class="card"><div class="table-wrap"><table><thead><tr><th>Date</th><th>Manufacturer / Inv #</th><th>Description</th><th class="num">Amount</th><th>Client</th><th>Status</th></tr></thead><tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No manufacturer label costs logged yet.</td></tr>`}</tbody></table></div></div>`;
}

export function openMfgCostModal() {
  openModal("Log Manufacturer Label Printing Cost", `<form onsubmit="submitMfgCost(event)"><div class="form-grid"><div class="field"><label>Manufacturer Name *</label><input id="m-name" required /></div><div class="field"><label>Manufacturer Invoice #</label><input id="m-inv" /></div><div class="field"><label>Amount (₹) *</label><input id="m-amt" type="number" step="0.01" required /></div><div class="field"><label>Date</label><input id="m-date" type="date" value="${new Date().toISOString().slice(0, 10)}" /></div><div class="field"><label>Client Name (if pass-through)</label><input id="m-client" /></div><div class="field"><label>Already Billed to Client?</label><select id="m-billed"><option value="0">No</option><option value="1">Yes</option></select></div></div><div class="field"><label>Description *</label><input id="m-desc" required placeholder="e.g. Custom 200ml & 250ml cylinder / label setup" /></div><button class="btn btn-primary" type="submit">Save Manufacturer Cost</button></form>`);
}

export async function submitMfgCost(e) {
  e.preventDefault();
  try {
    await api("/api/manufacturer-costs", { method: "POST", body: JSON.stringify({ manufacturer_name: document.getElementById("m-name").value, invoice_number: document.getElementById("m-inv").value, amount: parseFloat(document.getElementById("m-amt").value), cost_date: document.getElementById("m-date").value, client_name: document.getElementById("m-client").value, billed_to_client: document.getElementById("m-billed").value === "1", description: document.getElementById("m-desc").value }) });
    closeModal();
    toast("Manufacturer cost logged!");
    await triggerLoadAll();
    triggerRender();
  } catch (err) { toast(err.message, true); }
}
