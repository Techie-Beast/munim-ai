/* Printable tax invoice, paper delivery slip, quotation, and imported PDF views */
import { esc, fmtINR } from "./state.js";

export function numberToIndianWords(num) {
  const a = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const b = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (n) => (n < 20 ? a[n] : b[Math.floor(n / 10)] + (n % 10 ? " " + a[n % 10] : ""));
  const three = (n) => (n >= 100 ? a[Math.floor(n / 100)] + " Hundred" + (n % 100 ? " " + two(n % 100) : "") : two(n));
  const wordsForInteger = (value) => {
    if (!value) return "Zero";
    let words = "";
    let part = Math.floor(value / 10000000); value %= 10000000;
    if (part) words += two(part) + " Crore ";
    part = Math.floor(value / 100000); value %= 100000;
    if (part) words += two(part) + " Lakh ";
    part = Math.floor(value / 1000); value %= 1000;
    if (part) words += two(part) + " Thousand ";
    if (value) words += three(value);
    return words.trim();
  };
  const paiseTotal = Math.round(Math.abs(Number(num || 0)) * 100);
  const rupees = Math.floor(paiseTotal / 100);
  const paise = paiseTotal % 100;
  return `${wordsForInteger(rupees)} Rupees${paise ? ` and ${wordsForInteger(paise)} Paise` : ""} Only`;
}

export function formatBillDate(value) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

export function billOutstandingAmount(bill) {
  return Math.max(0, Number(bill.grand_total || 0) - Number(bill.amount_received || 0) - Number(bill.settlement_discount || 0));
}

export function renderPrintableBillHTML(bill, biz, internal = false) {
  const rows = (bill.items || [])
    .map(
      (it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(it.item_name)}</strong><br><small style="color:#64748b">${esc(it.sku)} ${it.hsn_code ? "| HSN: " + esc(it.hsn_code) : ""}</small></td>
        <td class="num">${it.qty} ${esc(it.unit)}</td>
        <td class="num">${fmtINR(it.unit_price)}</td>
        <td class="num">${it.gst_rate}% (${fmtINR(it.gst_amount)})</td>
        <td class="num"><strong>${fmtINR(it.line_total)}</strong></td>
      </tr>`
    )
    .join("");

  const fullAddr = [biz.business_address, biz.business_city, biz.business_state, biz.business_pincode].filter(Boolean).join(", ");
  let pOpts = { show_party_balance: true, show_hsn: true, show_phone: true, show_signature: true, show_bank: true, show_qr: true };
  try { pOpts = { ...pOpts, ...JSON.parse(biz.invoice_print_options_json || "{}") }; } catch {}
  const themeAccent = biz.invoice_theme_color || "#0369a1";
  const sigImg = biz.signature_data && pOpts.show_signature !== false
    ? `<img src="${biz.signature_data}" alt="Signature" style="max-height:52px;display:block;margin:4px 0 4px auto;" />`
    : `<div style="height:40px;"></div>`;
  const totalQty = (bill.items || []).reduce((acc, i) => acc + Number(i.qty || 0), 0);
  const receivedAmt = Number(bill.amount_received || (bill.payment_status === "PAID" ? bill.grand_total : 0));
  const balanceAmt = Math.max(0, Number(bill.grand_total || 0) - Number(receivedAmt || 0));
  const termsLines = (biz.terms_conditions || "1. Goods once sold will not be taken back or exchanged\n2. All disputes are subject to Faridabad jurisdiction only")
    .split(/\r?\n/)
    .map((l) => `<div>${esc(l)}</div>`)
    .join("");
  const upiStr = `upi://pay?pa=${encodeURIComponent(biz.upi_id || "8510802777@hdfcbank")}&pn=${encodeURIComponent(biz.business_name || "Vanya Traders")}&am=${balanceAmt}&cu=INR`;

  const taxRows = (bill.items || [])
    .map(
      (it) => `
      <tr>
        <td><strong>${esc(it.item_name)}</strong>${it.sku ? `<br><small style="color:#64748b">${esc(it.sku)}${it.hsn_code ? " | HSN: " + esc(it.hsn_code) : ""}</small>` : ""}</td>
        <td class="num">${it.qty} ${esc(it.unit || "PCS")}</td>
        <td class="num">${Number(it.unit_price).toFixed(2)}</td>
        <td class="num">${Number(it.gst_amount).toFixed(2)}<br><small style="color:#64748b">(${it.gst_rate}%)</small></td>
        <td class="num"><strong>${fmtINR(it.line_total)}</strong></td>
      </tr>`
    )
    .join("");

  return `
    <div class="doc-sheet">
      ${internal ? "" : `<div class="no-print" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" onclick="window.location.hash=''; init();">Back to App</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${bill.delivery_status !== "DELIVERED" ? `<button class="btn btn-success" onclick="confirmDeliveryFromPublic('${esc(bill.public_token)}')">Mark as Delivered</button>` : `<span class="badge badge-delivered" style="align-self:center;padding:7px 10px;">Delivery Confirmed</span>`}
          <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='block';document.getElementById('paper-slip-view').style.display='none';">Tax Invoice View</button>
          <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='none';document.getElementById('paper-slip-view').style.display='block';">Paper Delivery Slip</button>
          <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
        </div>
      </div>`}

      <div id="tax-inv-view">
        <div style="display:flex;align-items:center;gap:18px;margin-bottom:14px;">
          <div style="width:60px;height:60px;border-radius:50%;border:2px solid #0f172a;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:18px;flex-shrink:0;">VT</div>
          <div>
            <h2 style="margin:0;color:${esc(themeAccent)};font-size:22px;">${esc(biz.business_name || "Vanya Traders")}</h2>
            <div style="font-size:12px;color:#334155;margin-top:2px;">${esc(fullAddr)}</div>
            <div style="font-size:12px;color:#0f172a;margin-top:2px;">
              ${pOpts.show_phone !== false ? `<strong>Mobile:</strong> ${esc(biz.business_phone || "")} &nbsp;&nbsp;` : ""}
              ${biz.business_gstin ? `<strong>GSTIN:</strong> ${esc(biz.business_gstin)} &nbsp;&nbsp;` : ""}
              ${biz.business_pan ? `<strong>PAN Number:</strong> ${esc(biz.business_pan)}` : ""}
            </div>
            <div style="font-size:12px;color:#334155;"><strong>Email:</strong> ${esc(biz.business_email || "")}</div>
          </div>
        </div>

        <div style="border-top:4px solid ${esc(themeAccent)};background:#e2e8f0;padding:8px 14px;display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:14px;">
          <div><strong>Invoice No.:</strong> ${esc(bill.bill_number)} <span class="badge ${bill.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}" style="margin-left:6px;">${esc(bill.bill_type)}</span></div>
          <div><strong>Invoice Date:</strong> ${esc(bill.bill_date)}</div>
        </div>

        <div style="display:flex;justify-content:space-between;margin-bottom:14px;gap:16px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11px;font-weight:700;color:#475569;text-transform:uppercase;">BILL TO</div>
            <strong style="font-size:14px;">${esc(bill.customer_name)}</strong><br>
            <span style="font-size:12px;color:#475569;">
              ${bill.customer_address ? esc(bill.customer_address) + "<br>" : ""}
              ${bill.customer_phone ? "Phone: " + esc(bill.customer_phone) + " | " : ""}
              ${bill.customer_gstin ? "GSTIN: " + esc(bill.customer_gstin) : "Unregistered / Non-GSTIN"}
            </span>
          </div>
          <div style="text-align:right;font-size:12px;">
            <div>Delivery: <strong>${esc(bill.delivery_status)}</strong></div>
            ${bill.delivery_status === "DELIVERED"
              ? `<small>Confirmed via ${esc(bill.delivery_confirmation_method)}</small>`
              : `<small>Awaiting customer confirmation</small>`}
          </div>
        </div>

        <div class="table-wrap"><table style="border-top:2px solid ${esc(themeAccent)};border-bottom:2px solid ${esc(themeAccent)};">
          <thead>
            <tr><th>ITEMS</th><th class="num">QTY.</th><th class="num">RATE</th><th class="num">TAX</th><th class="num">AMOUNT</th></tr>
          </thead>
          <tbody>
            ${taxRows}
            <tr style="border-top:2px solid ${esc(themeAccent)};font-weight:700;background:#f8fafc;">
              <td>SUBTOTAL</td>
              <td class="num">${totalQty}</td>
              <td></td>
              <td class="num">${fmtINR(bill.gst_total)}</td>
              <td class="num">${fmtINR(bill.grand_total)}</td>
            </tr>
          </tbody>
        </table></div>

        <div class="doc-footer-grid">
          <div style="font-size:12px;">
            ${pOpts.show_bank !== false ? `
              <div style="font-weight:700;margin-bottom:4px;">BANK DETAILS</div>
              <table style="width:100%;font-size:12px;">
                <tr><td style="border:none;padding:2px 0;color:#475569;">Name:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_account_name || biz.business_name || "Vanya Traders")}</td></tr>
                <tr><td style="border:none;padding:2px 0;color:#475569;">IFSC Code:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_ifsc || "HDFC0003465")}</td></tr>
                <tr><td style="border:none;padding:2px 0;color:#475569;">Account No:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_account_no || "50200095425586")}</td></tr>
                <tr><td style="border:none;padding:2px 0;color:#475569;">Bank:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_name || "BHOPANI")}</td></tr>
              </table>` : ""}
            ${pOpts.show_qr !== false ? `
              <div style="margin-top:12px;">
                <div style="font-weight:700;">PAYMENT QR CODE / UPI</div>
                <div style="color:#475569;margin-top:2px;">UPI ID: <strong>${esc(biz.upi_id || "8510802777@hdfcbank")}</strong></div>
                <div style="font-size:11px;color:#64748b;">PhonePe • GPay • Paytm • UPI</div>
                <div style="font-size:10.5px;color:#64748b;word-break:break-all;margin-top:2px;">${esc(upiStr)}</div>
              </div>` : ""}
            <div style="margin-top:12px;">
              <div style="font-weight:700;margin-bottom:3px;">TERMS AND CONDITIONS</div>
              <div style="color:#334155;">${termsLines}</div>
            </div>
          </div>

          <div style="font-size:12.5px;">
            <table style="width:100%;">
              <tr><td style="border:none;padding:3px 0;">Taxable Amount</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.subtotal)}</td></tr>
              ${bill.cgst_total > 0 ? `<tr><td style="border:none;padding:3px 0;">CGST</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.cgst_total)}</td></tr><tr><td style="border:none;padding:3px 0;">SGST</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.sgst_total)}</td></tr>` : ""}
              ${bill.igst_total > 0 ? `<tr><td style="border:none;padding:3px 0;">IGST</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.igst_total)}</td></tr>` : ""}
              ${bill.delivery_cost > 0 ? `<tr><td style="border:none;padding:3px 0;">Delivery Charges</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.delivery_cost)}</td></tr>` : ""}
              ${bill.label_printing_cost > 0 ? `<tr><td style="border:none;padding:3px 0;">Label Printing Cost</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(bill.label_printing_cost)}</td></tr>` : ""}
              ${bill.discount_amount > 0 ? `<tr><td style="border:none;padding:3px 0;">Discount</td><td class="num" style="border:none;padding:3px 0;">-${fmtINR(bill.discount_amount)}</td></tr>` : ""}
              <tr style="border-top:1px solid #cbd5e1;border-bottom:1px solid #cbd5e1;"><th>Total Amount</th><th class="num">${fmtINR(bill.grand_total)}</th></tr>
              <tr><td style="border:none;padding:3px 0;">Received Amount</td><td class="num" style="border:none;padding:3px 0;">${fmtINR(receivedAmt)}</td></tr>
              <tr><td style="border:none;padding:3px 0;"><strong>Balance</strong></td><td class="num" style="border:none;padding:3px 0;"><strong>${fmtINR(balanceAmt)}</strong></td></tr>
            </table>
            <div style="text-align:right;margin-top:12px;">
              <div style="font-weight:700;font-size:12px;">Total Amount (in words)</div>
              <div style="font-size:12px;color:#334155;">${esc(numberToIndianWords(bill.grand_total))}</div>
            </div>
            <div style="text-align:right;margin-top:20px;">
              ${sigImg}
              <div style="font-size:11.5px;font-weight:700;">AUTHORISED SIGNATORY FOR</div>
              <div style="font-size:12px;">${esc(biz.business_name || "Vanya Traders")}</div>
            </div>
          </div>
        </div>
      </div>

      <div id="paper-slip-view" style="display:none;">
        <div style="display:flex;justify-content:space-between;font-size:12px;font-weight:600;margin-bottom:6px;">
          <span>${biz.business_gstin ? "GSTIN: " + esc(biz.business_gstin) : ""}</span>
          <span>Mob. No.: ${esc(biz.business_phone || "")}</span>
        </div>
        <div class="doc-head" style="align-items:center;">
          <div>
            <h2 style="margin:0;">VT ${esc((biz.business_name || "VANYA TRADERS").toUpperCase())}</h2>
            <div style="font-size:12px;color:#475569;">${esc(fullAddr)} | E-mail: ${esc(biz.business_email || "")}</div>
          </div>
          <div style="text-align:right;">
            <strong>S. No. ${esc(bill.bill_number)}</strong><br>
            <small>Date: ${esc(bill.bill_date)}</small>
          </div>
        </div>
        <div style="margin-bottom:10px;font-size:12.5px;">
          <strong>M/s.</strong> ${esc(bill.customer_name)}<br>
          <em>Please receive the following goods in good condition.</em>
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>#</th><th>Particulars</th><th class="num">Quantity</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Remarks / Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        <div style="display:flex;justify-content:flex-end;margin-top:12px;">
          <table style="width:min(320px,100%);">
            <tr><td>Current Bill</td><td class="num">${fmtINR(bill.grand_total)}</td></tr>
            <tr><td>Back Bal (Previous Balance)</td><td class="num">${fmtINR(bill.previous_balance || 0)}</td></tr>
            <tr><td>Received</td><td class="num">${fmtINR(receivedAmt)}</td></tr>
            <tr><th>Balance Due</th><th class="num">${fmtINR(balanceAmt)}</th></tr>
          </table>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:18px;margin-top:28px;">
          <div>___________________________<br><strong>Customer's Signature</strong></div>
          <div style="text-align:right;">${sigImg}<strong>For ${esc((biz.business_name || "VANYA TRADERS").toUpperCase())}</strong></div>
        </div>
      </div>
    </div>`;
}

export function renderPrintableQuoteHTML(q, biz) {
  const rows = (q.items || [])
    .map(
      (it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><strong>${esc(it.item_name)}</strong> ${it.sku ? `<br><small style="color:#64748b">${esc(it.sku)}</small>` : ""}</td>
        <td class="num">${it.qty} ${esc(it.unit)}</td>
        <td class="num">${fmtINR(it.unit_price)}</td>
        <td class="num">${it.gst_rate}% (${fmtINR(it.gst_amount)})</td>
        <td class="num"><strong>${fmtINR(it.line_total)}</strong></td>
      </tr>`
    )
    .join("");

  return `
    <div class="doc-sheet">
      <div class="no-print" style="display:flex;justify-content:space-between;margin-bottom:16px;">
        <button class="btn btn-outline" onclick="window.location.hash=''; init();">Back to App</button>
        <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
      </div>
      <div class="doc-head">
        <div>
          <h2 style="margin:0;color:#c81d11;">${esc(biz.business_name || "VanyaTraders")} (${esc(biz.brand_name || "VanyaSure")})</h2>
          <div style="font-size:12.5px;color:#475569;margin-top:4px;">
            ${esc(biz.business_address || "")}<br>
            Phone: ${esc(biz.business_phone || "")} | Email: ${esc(biz.business_email || "")}
          </div>
        </div>
        <div style="text-align:right;">
          <span class="badge badge-sent">QUOTATION (${esc(q.quote_type)})</span>
          <h3 style="margin:6px 0 2px;">${esc(q.quote_number)}</h3>
          <div style="font-size:12.5px;color:#475569;">Date: ${esc(q.quote_date)} ${q.valid_until ? "| Valid Until: " + esc(q.valid_until) : ""}</div>
        </div>
      </div>
      <div style="margin-bottom:16px;">
        <div style="font-size:11px;text-transform:uppercase;color:#64748b;font-weight:700;">Prepared For</div>
        <strong>${esc(q.customer_company || q.customer_name)}</strong><br>
        ${q.customer_phone ? "Phone: " + esc(q.customer_phone) + "<br>" : ""}
        ${q.customer_address ? esc(q.customer_address) + "<br>" : ""}
        ${q.customer_gstin ? "GSTIN: " + esc(q.customer_gstin) : ""}
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Total</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div style="display:flex;justify-content:flex-end;margin-top:16px;">
        <table style="width:min(320px,100%);">
          <tr><td>Subtotal</td><td class="num">${fmtINR(q.subtotal)}</td></tr>
          <tr><td>GST</td><td class="num">${fmtINR(q.gst_total)}</td></tr>
          ${q.delivery_cost > 0 ? `<tr><td>Delivery Charges</td><td class="num">${fmtINR(q.delivery_cost)}</td></tr>` : ""}
          ${q.label_printing_cost > 0 ? `<tr><td>One-Time Label Printing Cost</td><td class="num">${fmtINR(q.label_printing_cost)}</td></tr>` : ""}
          <tr><th>Estimated Total</th><th class="num" style="font-size:16px;">${fmtINR(q.grand_total)}</th></tr>
        </table>
      </div>
      ${q.notes ? `<p style="margin-top:14px;font-size:12.5px;color:#475569;"><strong>Terms &amp; Notes:</strong> ${esc(q.notes)}</p>` : ""}
    </div>`;
}

export function renderImportedInvoiceDocument(bill) {
  const details = bill.invoice_details || {};
  const seller = details.seller || {};
  const buyer = details.buyer || {};
  const taxes = details.taxes || {};
  const totals = details.totals || {};
  const items = Array.isArray(details.items) ? details.items : [];
  const itemRows = items.map((item, index) => `<tr>
    <td>${index + 1}</td><td><strong>${esc(item.name || "—")}</strong>${item.description ? `<small>${esc(item.description)}</small>` : ""}</td>
    <td>${esc(item.hsn_code || "—")}</td><td>${esc(item.quantity ?? "—")} ${esc(item.unit || "")}</td>
    <td>${fmtINR(item.unit_price || 0)}</td><td>${fmtINR(item.tax_amount || 0)}${item.gst_rate ? `<small>${esc(item.gst_rate)}%</small>` : ""}</td><td>${fmtINR(item.line_total || 0)}</td>
  </tr>`).join("");
  const taxRows = [
    ["Taxable amount", taxes.taxable_amount],
    [taxes.cgst_rate ? `CGST @${taxes.cgst_rate}%` : "CGST", taxes.cgst_amount],
    [taxes.sgst_rate ? `SGST @${taxes.sgst_rate}%` : "SGST", taxes.sgst_amount],
    [taxes.igst_rate ? `IGST @${taxes.igst_rate}%` : "IGST", taxes.igst_amount],
  ].filter(([, value]) => value !== null && value !== undefined).map(([label, value]) => `<div><span>${esc(label)}</span><strong>${fmtINR(value)}</strong></div>`).join("");
  const subtotalRows = [
    details.subtotal_quantity !== null && details.subtotal_quantity !== undefined ? `<div><span>Total quantity</span><strong>${esc(details.subtotal_quantity)}</strong></div>` : "",
    details.subtotal_tax !== null && details.subtotal_tax !== undefined ? `<div><span>Item tax total</span><strong>${fmtINR(details.subtotal_tax)}</strong></div>` : "",
  ].join("");
  const terms = (details.terms_and_conditions || []).map((term) => `<li>${esc(term)}</li>`).join("");
  const bank = details.bank_details || {};
  const businessContact = [seller.phone, seller.email, seller.gstin ? `GSTIN ${seller.gstin}` : ""].filter(Boolean).map(esc).join(" · ");
  return `<section class="doc-sheet historical-invoice-document">
    <div class="historical-invoice-masthead"><div><small>TAX INVOICE · IMPORTED PDF</small><h2>${esc(seller.name || "Vanya Traders")}</h2><p>${esc(seller.address || "")}</p><p>${businessContact}</p></div><div class="historical-invoice-number"><small>Invoice No.</small><strong>${esc(bill.bill_number)}</strong><small>Date</small><strong>${esc(formatBillDate(details.invoice_date || bill.bill_date))}</strong><small>Due date</small><strong>${esc(formatBillDate(details.due_date || bill.due_date) || "—")}</strong></div></div>
    <div class="historical-invoice-parties"><div><small>BILL TO</small><strong>${esc(buyer.name || bill.customer_name)}</strong>${buyer.gstin ? `<span>GSTIN: ${esc(buyer.gstin)}</span>` : ""}${buyer.place_of_supply ? `<span>Place of supply: ${esc(buyer.place_of_supply)}</span>` : ""}</div>${buyer.ship_to ? `<div><small>SHIP TO</small><strong>${esc(buyer.ship_to)}</strong></div>` : ""}</div>
    <div class="historical-invoice-table-wrap"><table class="historical-invoice-items"><thead><tr><th>No.</th><th>Items</th><th>HSN</th><th>Qty.</th><th>Rate</th><th>Tax</th><th>Total</th></tr></thead><tbody>${itemRows || `<tr><td colspan="7">No item lines were extracted from this PDF.</td></tr>`}</tbody></table></div>
    <div class="historical-invoice-total-block"><div class="historical-invoice-total-meta">${subtotalRows}</div><div class="historical-invoice-totals">${taxRows}<div class="grand"><span>Total amount</span><strong>${fmtINR(totals.invoice_amount ?? bill.grand_total)}</strong></div><div><span>Received in summary</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div><div><span>Balance in summary</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div></div></div>
    ${totals.amount_in_words ? `<p class="historical-invoice-words"><small>Amount in words</small><strong>${esc(totals.amount_in_words)}</strong></p>` : ""}
    ${(bank.ifsc || bank.account_number || bank.bank_name || details.upi_id || terms) ? `<div class="historical-invoice-footer">${(bank.ifsc || bank.account_number || bank.bank_name || details.upi_id) ? `<div><small>PAYMENT DETAILS</small><span>${esc([bank.name, bank.bank_name, bank.ifsc ? `IFSC ${bank.ifsc}` : "", bank.account_number ? `A/c ${bank.account_number}` : "", details.upi_id ? `UPI ${details.upi_id}` : ""].filter(Boolean).join(" · "))}</span></div>` : ""}${terms ? `<div><small>TERMS AND CONDITIONS</small><ol>${terms}</ol></div>` : ""}</div>` : ""}
  </section>`;
}

const VOUCHER_TITLES = {
  SALES_RETURN: "SALES RETURN",
  CREDIT_NOTE: "CREDIT NOTE",
  DELIVERY_CHALLAN: "DELIVERY CHALLAN",
  PROFORMA: "PROFORMA INVOICE",
  PURCHASE_RETURN: "PURCHASE RETURN",
  DEBIT_NOTE: "DEBIT NOTE",
  PURCHASE_ORDER: "PURCHASE ORDER",
};

export function renderPrintableSalesVoucherHTML(v, biz = {}, internal = false) {
  const title = VOUCHER_TITLES[v.voucher_type] || "VOUCHER";
  const isPurchase = ["PURCHASE_RETURN", "DEBIT_NOTE", "PURCHASE_ORDER"].includes(v.voucher_type);
  const partyLabel = isPurchase ? "Supplier / Bill From" : "Bill To";
  const pName = v.supplier_name || v.customer_name || "";
  const pPhone = v.supplier_phone || v.customer_phone || "";
  const pAddr = v.supplier_address || v.customer_address || "";
  const pGstin = v.supplier_gstin || v.customer_gstin || "";
  const refNo = v.linked_purchase_number || v.linked_bill_number || "";
  const validDt = v.valid_until || v.due_date || "";
  const rows = (v.items || []).map((it, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td><strong>${esc(it.item_name)}</strong>${it.sku ? `<br><small style="color:#64748b">${esc(it.sku)}${it.hsn_code ? " | HSN: " + esc(it.hsn_code) : ""}</small>` : ""}</td>
      <td class="num">${it.qty} ${esc(it.unit || "Unit")}</td>
      <td class="num">${fmtINR(it.unit_price)}</td>
      <td class="num">${it.discount_amount > 0 ? fmtINR(it.discount_amount) : "—"}</td>
      <td class="num">${it.gst_rate}% (${fmtINR(it.gst_amount)})</td>
      <td class="num"><strong>${fmtINR(it.line_total)}</strong></td>
    </tr>`).join("");
  return `
    <div class="doc-sheet">
      ${internal ? "" : `<div class="no-print" style="display:flex;justify-content:space-between;margin-bottom:16px;">
        <button class="btn btn-outline" onclick="window.location.hash='';init()">Back to App</button>
        <button class="btn btn-primary" onclick="window.print()">Print / Save PDF</button>
      </div>`}
      <div class="doc-head">
        <div>
          <h2 style="margin:0;color:#4c3cce;">${esc(biz.business_name || "Vanya Traders")}</h2>
          <div style="font-size:12px;color:#475569;margin-top:4px;">${esc(biz.business_address || "")}<br>Phone: ${esc(biz.business_phone || "")} ${biz.business_gstin ? "| GSTIN: " + esc(biz.business_gstin) : ""}</div>
        </div>
        <div style="text-align:right;">
          <span class="badge badge-b2b">${esc(title)}</span>
          <h3 style="margin:6px 0 2px;">${esc(v.voucher_number)}</h3>
          <div style="font-size:12px;color:#475569;">Date: ${esc(v.voucher_date)}${validDt ? ` | Valid/Due: ${esc(validDt)}` : ""}</div>
          ${refNo ? `<div style="font-size:11.5px;color:#4c3cce;">Against: <strong>${esc(refNo)}</strong></div>` : ""}
        </div>
      </div>
      <div style="margin-bottom:14px;">
        <div style="font-size:10.5px;text-transform:uppercase;color:#64748b;font-weight:700;">${partyLabel}</div>
        <strong>${esc(pName)}</strong><br>
        ${pPhone ? `Phone: ${esc(pPhone)}<br>` : ""}
        ${pAddr ? `${esc(pAddr)}<br>` : ""}
        ${pGstin ? `GSTIN: ${esc(pGstin)}` : ""}
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">Disc</th><th class="num">GST</th><th class="num">Amount</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="7">No items</td></tr>`}</tbody>
      </table></div>
      <div style="display:flex;justify-content:flex-end;margin-top:14px;">
        <table style="width:min(320px,100%);">
          <tr><td>Subtotal</td><td class="num">${fmtINR(v.subtotal)}</td></tr>
          ${v.cgst_total > 0 ? `<tr><td>CGST</td><td class="num">${fmtINR(v.cgst_total)}</td></tr>` : ""}
          ${v.sgst_total > 0 ? `<tr><td>SGST</td><td class="num">${fmtINR(v.sgst_total)}</td></tr>` : ""}
          ${v.igst_total > 0 ? `<tr><td>IGST</td><td class="num">${fmtINR(v.igst_total)}</td></tr>` : ""}
          ${v.additional_charges > 0 ? `<tr><td>${esc(v.additional_charge_label || "Additional Charges")}</td><td class="num">${fmtINR(v.additional_charges)}</td></tr>` : ""}
          ${v.discount_amount > 0 ? `<tr><td>Discount (${esc(v.discount_mode || "AFTER_TAX")})</td><td class="num">− ${fmtINR(v.discount_amount)}</td></tr>` : ""}
          ${v.round_off ? `<tr><td>Round Off</td><td class="num">${fmtINR(v.round_off)}</td></tr>` : ""}
          <tr><th>Total Amount</th><th class="num" style="font-size:15.5px;">${fmtINR(v.grand_total)}</th></tr>
        </table>
      </div>
      ${v.notes ? `<p style="margin-top:12px;font-size:12px;color:#475569;"><strong>Notes:</strong> ${esc(v.notes)}</p>` : ""}
    </div>`;
}
