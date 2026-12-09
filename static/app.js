/* VanyaBill Frontend Application */
const state = {
  token: localStorage.getItem("vb_token") || "",
  user: null,
  tab: "dashboard",
  billFilter: "ALL",
  billPaymentFilter: "TOTAL",
  billPeriod: "LAST_365",
  billCustomStart: "",
  billCustomEnd: "",
  billSearch: "",
  navigationExpanded: {},
  partyFilter: "ALL",
  partySearch: "",
  partySelectedKey: "",
  partyDetailTab: "transactions",
  products: [],
  bills: [],
  orders: [],
  quotations: [],
  customers: [],
  clients: [],
  mfgCosts: [],
  ledger: [],
  settings: {},
  dashboard: null,
  report: null,
  cart: {},
  billViewId: null,
};

const fmtINR = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toast(msg, isError = false) {
  const el = document.createElement("div");
  el.className = "toast" + (isError ? " error" : "");
  el.textContent = msg;
  document.getElementById("toast-root").appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (state.token) headers["Authorization"] = `Bearer ${state.token}`;
  const res = await fetch(path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

function openModal(title, html) {
  document.getElementById("modal-root").innerHTML = `
    <div class="modal-backdrop" onclick="if(event.target===this) closeModal()">
      <div class="modal">
        <div class="modal-header">
          <h3>${esc(title)}</h3>
          <button class="btn btn-sm btn-outline" onclick="closeModal()">Close</button>
        </div>
        ${html}
      </div>
    </div>`;
}

function closeModal() {
  document.getElementById("modal-root").innerHTML = "";
}

/* ---------------- Public Viewer (No Login Required) ---------------- */
async function renderPublicRoute() {
  const hash = window.location.hash;
  const app = document.getElementById("app");
  if (hash.startsWith("#/view/bill/")) {
    const token = hash.replace("#/view/bill/", "").trim();
    try {
      const { bill, business } = await api(`/api/public/bills/${encodeURIComponent(token)}`);
      app.innerHTML = renderPrintableBillHTML(bill, business);
    } catch (e) {
      app.innerHTML = `<div class="doc-sheet"><h2>Bill Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  if (hash.startsWith("#/view/quote/")) {
    const token = hash.replace("#/view/quote/", "").trim();
    try {
      const { quotation, business } = await api(`/api/public/quotations/${encodeURIComponent(token)}`);
      app.innerHTML = renderPrintableQuoteHTML(quotation, business);
    } catch (e) {
      app.innerHTML = `<div class="doc-sheet"><h2>Quotation Not Found</h2><p>${esc(e.message)}</p></div>`;
    }
    return true;
  }
  return false;
}

function numberToIndianWords(num) {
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

function renderPrintableBillHTML(bill, biz, internal = false) {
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
  const sigImg = biz.signature_data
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
        <div style="display:flex;gap:8px;">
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
            <h2 style="margin:0;color:#0369a1;font-size:22px;">${esc(biz.business_name || "Vanya Traders")}</h2>
            <div style="font-size:12px;color:#334155;margin-top:2px;">${esc(fullAddr)}</div>
            <div style="font-size:12px;color:#0f172a;margin-top:2px;">
              <strong>Mobile:</strong> ${esc(biz.business_phone || "")} &nbsp;&nbsp;
              ${biz.business_gstin ? `<strong>GSTIN:</strong> ${esc(biz.business_gstin)} &nbsp;&nbsp;` : ""}
              ${biz.business_pan ? `<strong>PAN Number:</strong> ${esc(biz.business_pan)}` : ""}
            </div>
            <div style="font-size:12px;color:#334155;"><strong>Email:</strong> ${esc(biz.business_email || "")}</div>
          </div>
        </div>

        <div style="border-top:4px solid #0369a1;background:#e2e8f0;padding:8px 14px;display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:14px;">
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

        <table style="border-top:2px solid #0369a1;border-bottom:2px solid #0369a1;">
          <thead>
            <tr><th>ITEMS</th><th class="num">QTY.</th><th class="num">RATE</th><th class="num">TAX</th><th class="num">AMOUNT</th></tr>
          </thead>
          <tbody>
            ${taxRows}
            <tr style="border-top:2px solid #0369a1;font-weight:700;background:#f8fafc;">
              <td>SUBTOTAL</td>
              <td class="num">${totalQty}</td>
              <td></td>
              <td class="num">${fmtINR(bill.gst_total)}</td>
              <td class="num">${fmtINR(bill.grand_total)}</td>
            </tr>
          </tbody>
        </table>

        <div style="display:grid;grid-template-columns:1.1fr 1fr;gap:24px;margin-top:16px;">
          <div style="font-size:12px;">
            <div style="font-weight:700;margin-bottom:4px;">BANK DETAILS</div>
            <table style="width:100%;font-size:12px;">
              <tr><td style="border:none;padding:2px 0;color:#475569;">Name:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_account_name || biz.business_name || "Vanya Traders")}</td></tr>
              <tr><td style="border:none;padding:2px 0;color:#475569;">IFSC Code:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_ifsc || "HDFC0003465")}</td></tr>
              <tr><td style="border:none;padding:2px 0;color:#475569;">Account No:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_account_no || "50200095425586")}</td></tr>
              <tr><td style="border:none;padding:2px 0;color:#475569;">Bank:</td><td style="border:none;padding:2px 0;">${esc(biz.bank_name || "BHOPANI")}</td></tr>
            </table>
            <div style="margin-top:12px;">
              <div style="font-weight:700;">PAYMENT QR CODE / UPI</div>
              <div style="color:#475569;margin-top:2px;">UPI ID: <strong>${esc(biz.upi_id || "8510802777@hdfcbank")}</strong></div>
              <div style="font-size:11px;color:#64748b;">PhonePe • GPay • Paytm • UPI</div>
              <div style="font-size:10.5px;color:#64748b;word-break:break-all;margin-top:2px;">${esc(upiStr)}</div>
            </div>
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
        <table>
          <thead><tr><th>#</th><th>Particulars</th><th class="num">Quantity</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Remarks / Total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
        <div style="display:flex;justify-content:flex-end;margin-top:12px;">
          <table style="width:320px;">
            <tr><td>Current Bill</td><td class="num">${fmtINR(bill.grand_total)}</td></tr>
            <tr><td>Back Bal (Previous Balance)</td><td class="num">${fmtINR(bill.previous_balance || 0)}</td></tr>
            <tr><td>Received</td><td class="num">${fmtINR(receivedAmt)}</td></tr>
            <tr><th>Balance Due</th><th class="num">${fmtINR(balanceAmt)}</th></tr>
          </table>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:28px;">
          <div>___________________________<br><strong>Customer's Signature</strong></div>
          <div style="text-align:right;">${sigImg}<strong>For ${esc((biz.business_name || "VANYA TRADERS").toUpperCase())}</strong></div>
        </div>
      </div>
    </div>`;
}

function renderPrintableQuoteHTML(q, biz) {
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
      <table>
        <thead><tr><th>#</th><th>Item</th><th class="num">Qty</th><th class="num">Rate</th><th class="num">GST</th><th class="num">Total</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="display:flex;justify-content:flex-end;margin-top:16px;">
        <table style="width:320px;">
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

/* ---------------- Auth ---------------- */
function renderLogin() {
  document.getElementById("app").innerHTML = `
    <div class="auth-wrap">
      <div class="auth-card">
        <span class="brand-badge">VanyaBill Local</span>
        <h1>Sign in to VanyaBill</h1>
        <p class="sub">Local-first B2B &amp; B2C billing, live inventory reservation, quotations &amp; client portal.</p>
        <form onsubmit="handleLogin(event)">
          <div class="field">
            <label>Username</label>
            <input id="login-user" required placeholder="Enter username" />
          </div>
          <div class="field">
            <label>Password</label>
            <input id="login-pass" type="password" required placeholder="Enter password" />
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:6px;" type="submit">Sign In</button>
        </form>
        <div class="demo-box">
          <strong>Quick Demo Accounts:</strong>
          <div class="demo-row">
            <span>Admin: <code>admin</code> / <code>admin123</code></span>
            <button class="btn btn-sm btn-outline" onclick="fillLogin('admin','admin123')">Fill Admin</button>
          </div>
          <div class="demo-row">
            <span>Client Portal: <code>client1</code> / <code>client123</code></span>
            <button class="btn btn-sm btn-outline" onclick="fillLogin('client1','client123')">Fill Client</button>
          </div>
        </div>
      </div>
    </div>`;
}

function fillLogin(u, p) {
  document.getElementById("login-user").value = u;
  document.getElementById("login-pass").value = p;
}

async function handleLogin(e) {
  e.preventDefault();
  try {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        username: document.getElementById("login-user").value,
        password: document.getElementById("login-pass").value,
      }),
    });
    state.token = res.token;
    state.user = res.user;
    localStorage.setItem("vb_token", res.token);
    state.tab = res.user.role === "client" ? "client_catalog" : "dashboard";
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

async function logout() {
  try { await api("/api/auth/logout", { method: "POST" }); } catch (_) {}
  state.token = "";
  state.user = null;
  localStorage.removeItem("vb_token");
  renderLogin();
}

/* ---------------- Data Loading ---------------- */
async function loadAll() {
  if (!state.user) return;
  const p = await api("/api/products");
  state.products = p.products;
  const o = await api("/api/orders");
  state.orders = o.orders;
  if (state.user.role === "admin") {
    const [d, b, q, c, cl, mc, st] = await Promise.all([
      api("/api/dashboard"),
      api("/api/bills"),
      api("/api/quotations"),
      api("/api/customers"),
      api("/api/clients"),
      api("/api/manufacturer-costs"),
      api("/api/settings"),
    ]);
    state.dashboard = d;
    state.bills = b.bills;
    state.quotations = q.quotations;
    state.customers = c.customers;
    state.clients = cl.clients;
    state.mfgCosts = mc.costs;
    state.settings = st.settings;
  }
}

async function switchTab(tab) {
  state.tab = tab;
  const groupForTab = { customers: "parties", inventory: "items", bills: "sales", quotations: "sales" };
  if (groupForTab[tab]) state.navigationExpanded[groupForTab[tab]] = true;
  if (tab === "inventory") {
    const l = await api("/api/stock-ledger");
    state.ledger = l.ledger;
  }
  if (tab === "reports" && !state.report) {
    await fetchReport("monthly");
  }
  renderApp();
}

/* ---------------- Main Shell ---------------- */
let showCreateMenu = false;
let activeCreateMenuId = null;
function toggleCreateMenu(id = "create-dd-sidebar") {
  const el = document.getElementById(id);
  const wasOpen = activeCreateMenuId === id && el?.style.display !== "none";
  document.querySelectorAll(".create-dropdown").forEach((menu) => { menu.style.display = "none"; });
  showCreateMenu = !wasOpen;
  activeCreateMenuId = showCreateMenu ? id : null;
  if (el) el.style.display = showCreateMenu ? "block" : "none";
}

function createInvoiceDirect() {
  closeCreateMenus();
  openCreateBillModal("B2B");
}

function closeCreateMenus() {
  showCreateMenu = false;
  activeCreateMenuId = null;
  document.querySelectorAll(".create-dropdown").forEach((menu) => { menu.style.display = "none"; });
}

function renderCreateDropdown(id) {
  return `<div id="${id}" class="create-dropdown" style="display:none;max-height:70vh;overflow-y:auto;">
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">GENERAL</div>
    <button onclick="closeCreateMenus();openAddCustomerModal()">Create Party</button>
    <button onclick="closeCreateMenus();openAddSkuModal(false)">Create Item</button>
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">SALES TRANSACTIONS</div>
    <button onclick="closeCreateMenus();openCreateBillModal('B2B')">B2B Sales Invoice</button>
    <button onclick="closeCreateMenus();openCreateBillModal('B2C')">B2C Sales Invoice</button>
    <button onclick="closeCreateMenus();openCreateQuoteModal()">Quotation</button>
    <button onclick="closeCreateMenus();openCreateBillModal('B2C')">Delivery Challan / Paper Bill</button>
    <div style="padding:6px 12px;font-size:10px;font-weight:700;color:#64748b;background:#f8fafc;">PURCHASE &amp; COSTS</div>
    <button onclick="closeCreateMenus();openMfgCostModal()">Label Printing Cost / Expense</button>
  </div>`;
}

function toggleNavGroup(group) {
  state.navigationExpanded[group] = !state.navigationExpanded[group];
  renderApp();
}

function openUnbuiltModule(label) {
  toast(`${label} is in the reference menu and will be matched in a later step.`);
}

function renderApp() {
  const isAdmin = state.user.role === "admin";
  const pendingCount = state.orders.filter((o) => o.status === "PENDING").length;
  const bizName = state.settings.business_name || "Vanya Traders";
  const bizPhone = state.settings.business_phone || "+91 7011588082";
  const initials = bizName.split(/\s+/).map((w) => w[0] || "").join("").slice(0, 2).toUpperCase() || "VT";

  let navHTML = "";
  if (isAdmin) {
    const navIcon = (glyph) => `<span class="nav-icon" aria-hidden="true">${glyph}</span>`;
    const groupActive = {
      parties: state.tab === "customers",
      items: state.tab === "inventory",
      sales: state.tab === "bills" || state.tab === "bill_view" || state.tab === "quotations",
      purchases: false,
      staff: false,
    };
    const directItem = (id, label, glyph, badge = 0) => {
      const pending = id.startsWith("module_");
      const action = pending ? `openUnbuiltModule('${esc(label)}')` : `switchTab('${id}')`;
      return `<button class="nav-btn ${state.tab === id ? "active" : ""}" onclick="${action}">${navIcon(glyph)}<span class="nav-label">${esc(label)}</span>${badge > 0 ? `<span class="nav-pill">${badge}</span>` : ""}</button>`;
    };
    const childItem = (id, label) => {
      const isBuilt = Boolean(id);
      const active = isBuilt && (state.tab === id || (id === "bills" && state.tab === "bill_view"));
      return `<button class="nav-sub-btn ${active ? "active" : ""}" onclick="${isBuilt ? `switchTab('${id}')` : `openUnbuiltModule('${esc(label)}')`}"><span class="nav-sub-dot"></span><span>${esc(label)}</span></button>`;
    };
    const navGroup = (id, label, glyph, children) => {
      const open = state.navigationExpanded[id] ?? groupActive[id];
      const childMarkup = children.map(([route, childLabel]) => childItem(route, childLabel)).join("");
      return `<div class="nav-group ${open ? "expanded" : ""}"><button class="nav-btn nav-group-toggle ${groupActive[id] ? "active-parent" : ""}" aria-expanded="${open}" onclick="toggleNavGroup('${id}')">${navIcon(glyph)}<span class="nav-label">${esc(label)}</span><span class="nav-chevron">${open ? "⌄" : "›"}</span></button>${open ? `<div class="nav-submenu">${childMarkup}</div>` : ""}</div>`;
    };

    navHTML = `<div class="nav-section">GENERAL</div>
      ${directItem("dashboard", "Dashboard", "▦")}
      ${navGroup("parties", "Parties", "♙", [["customers", "All Parties"], [null, "SharedLedger"]])}
      ${navGroup("items", "Items", "◇", [["inventory", "Inventory"], [null, "Godown (Warehouse)"]])}
      ${navGroup("sales", "Sales", "▤", [["bills", "Sales Invoices"], ["quotations", "Quotation / Estimate"], [null, "Payment In"], [null, "Sales Return"], [null, "Credit Note"], [null, "Delivery Challan"], [null, "Proforma Invoice"]])}
      ${navGroup("purchases", "Purchases", "▧", [[null, "Purchase Invoices"], [null, "Payment Out"], [null, "Purchase Return"], [null, "Debit Note"], [null, "Purchase Orders"]])}
      ${directItem("reports", "Reports", "▥")}
      <div class="nav-section">ACCOUNTING SOLUTIONS</div>
      ${directItem("module_cash_bank", "Cash & Bank", "▣")}
      ${directItem("module_einvoice", "E-Invoicing", "▤")}
      ${directItem("module_automated_bills", "Automated Bills", "◷")}
      ${directItem("module_expenses", "Expenses", "▧")}
      ${directItem("module_pos", "POS Billing", "▣")}
      <div class="nav-section">BUSINESS TOOLS</div>
      ${navGroup("staff", "Staff Management", "♧", [[null, "Attendance & Payroll"], [null, "Activity"], [null, "Manage User"]])}
      ${directItem("module_sms", "SMS Marketing", "▣")}
      <div class="nav-section">VANYABILL ENHANCEMENTS</div>
      ${directItem("orders", "Client Orders", "♧", pendingCount)}
      ${directItem("mfg_costs", "Label Printing Costs", "◷")}`;
  } else {
    navHTML = [
      ["client_catalog", "Catalog & Place Order", "▦"],
      ["client_orders", "My Orders & OTP", "▤"],
    ]
      .map(([id, label, glyph]) => `<button class="nav-btn ${state.tab === id ? "active" : ""}" onclick="switchTab('${id}')"><span class="nav-icon" aria-hidden="true">${glyph}</span><span class="nav-label">${esc(label)}</span></button>`)
      .join("");
  }

  let bodyHTML = "";
  if (isAdmin) {
    if (state.tab === "dashboard") bodyHTML = renderDashboard();
    else if (state.tab === "bills") bodyHTML = renderBills();
    else if (state.tab === "bill_view") bodyHTML = renderBillDetail();
    else if (state.tab === "inventory") bodyHTML = renderInventory();
    else if (state.tab === "orders") bodyHTML = renderAdminOrders();
    else if (state.tab === "quotations") bodyHTML = renderQuotations();
    else if (state.tab === "mfg_costs") bodyHTML = renderMfgCosts();
    else if (state.tab === "reports") bodyHTML = renderReports();
    else if (state.tab === "customers") bodyHTML = renderCustomers();
    else if (state.tab === "settings") bodyHTML = renderSettings();
  } else {
    if (state.tab === "client_catalog") bodyHTML = renderClientCatalog();
    else bodyHTML = renderClientOrders();
  }

  document.getElementById("app").innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="sidebar-brand">
          <div class="brand-avatar">${esc(initials)}</div>
          <div>
            <div class="title">${esc(bizName)}</div>
            <div class="role-tag">${esc(isAdmin ? bizPhone : state.user.full_name)}</div>
          </div>
        </div>
        ${isAdmin ? `
          <div class="create-invoice-wrap">
            <div class="create-invoice-split">
              <button class="create-invoice-btn" onclick="createInvoiceDirect()">+ Create Sales Invoice</button>
              <button class="create-invoice-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-sidebar')">▾</button>
            </div>
            ${renderCreateDropdown("create-dd-sidebar")}
          </div>` : ""}
        ${navHTML}
        <div class="sidebar-footer">
          ${isAdmin ? `<button class="nav-btn ${state.tab === "settings" ? "active" : ""}" onclick="switchTab('settings')"><span class="nav-icon" aria-hidden="true">⚙</span><span class="nav-label">Settings</span></button>` : ""}
          <button class="nav-btn signout-btn" onclick="logout()"><span class="nav-icon" aria-hidden="true">↪</span><span class="nav-label">Sign Out</span></button>
          <div class="sidebar-trust">Local data • SQLite</div>
        </div>
      </aside>
      <main class="main">${bodyHTML}</main>
    </div>`;
}

/* ---------------- Admin Views ---------------- */
async function refreshDashboard() {
  await loadAll();
  renderApp();
  toast("Dashboard refreshed");
}

function renderDashboard() {
  const d = state.dashboard || {};
  const bills = state.bills || [];
  const unpaidBills = bills.filter((bill) => ["UNPAID", "PARTIAL"].includes(String(bill.payment_status || "").toUpperCase()));
  const deliveredUnpaidBills = unpaidBills.filter((bill) => String(bill.delivery_status || "").toUpperCase() === "DELIVERED");
  const paidBills = bills.filter((bill) => String(bill.payment_status || "").toUpperCase() === "PAID");
  const toCollect = deliveredUnpaidBills.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
  const deliveredToCollect = deliveredUnpaidBills.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
  const totalCollected = moneyTotal(paidBills);
  const b2bRevenue = moneyTotal(bills.filter((bill) => bill.bill_type === "B2B"));
  const b2cRevenue = moneyTotal(bills.filter((bill) => bill.bill_type === "B2C"));
  const txns = bills.slice(0, 6);
  const txnRows = txns
    .map(
      (t) => `
      <tr style="cursor:pointer;" onclick="${t.is_imported_summary ? `openBillDetail(${t.id})` : `window.location.hash='#/view/bill/${esc(t.public_token)}'`}">
        <td>${esc(t.bill_date)}</td>
        <td><span class="badge ${t.is_imported_summary ? "badge-pending" : t.bill_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${t.is_imported_summary ? "Imported summary" : `${esc(t.bill_type)} Invoice`}</span></td>
        <td><strong>${esc(t.bill_number)}</strong></td>
        <td>${esc(t.customer_name)}</td>
        <td class="num"><strong>${fmtINR(t.grand_total)}</strong></td>
      </tr>`
    )
    .join("");

  const lowItems = d.low_stock_items || [];
  const lowHTML = lowItems.length
    ? lowItems.map((p) => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid #f1f5f9;font-size:12.5px;"><span><strong>${esc(p.sku)}</strong> — ${esc(p.name)}</span><span class="badge badge-low">${p.available_qty} left</span></div>`).join("")
    : `<p style="color:#64748b;font-size:12.5px;margin:0;">All SKUs are well stocked.</p>`;

  return `
    <div class="topbar">
      <h2>Dashboard</h2>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-outline" onclick="switchTab('orders')">Client Orders (${d.pending_orders || 0})</button>
        <button class="btn btn-sm btn-primary" onclick="openCreateBillModal('B2B')">+ B2B Bill</button>
        <button class="btn btn-sm btn-accent" onclick="openCreateBillModal('B2C')">+ B2C Bill</button>
      </div>
    </div>

    <div class="promo-grid">
      <div class="promo-card">
        <div>
          <h4>Live Inventory &amp; On-the-Fly Stock</h4>
          <p>Track physical vs. reserved stock. Replenish SKUs even mid-invoice.</p>
          <button class="promo-link orange" onclick="switchTab('inventory')">Manage Inventory Now →</button>
        </div>
        <div class="promo-icon" style="background:#fff7ed;color:#ea580c;">📦</div>
      </div>
      <div class="promo-card">
        <div>
          <h4>Client Portal &amp; Instant Reservation</h4>
          <p>Clients order directly; stock reserves immediately until you accept.</p>
          <button class="promo-link blue" onclick="switchTab('orders')">Review Client Orders (${d.pending_orders || 0}) →</button>
        </div>
        <div class="promo-icon" style="background:#eff6ff;color:#2563eb;">🛒</div>
      </div>
    </div>

    <div class="section-bar">
      <h3>Business Overview</h3>
      <div class="last-updated">
        <span>Last updated: ${esc(d.last_updated || "Just now")}</span>
        <button class="btn btn-sm btn-outline" onclick="refreshDashboard()">↻ Refresh</button>
      </div>
    </div>

    <div class="overview-grid">
      <div class="ov-card ov-collect" onclick="state.billFilter='ALL';switchTab('bills')">
        <div class="ov-label">↓ To Collect (Delivered, Unpaid)</div>
        <div class="ov-value">${fmtINR(toCollect)}</div>
        <div class="ov-sub">Delivered outstanding: ${fmtINR(deliveredToCollect)} • B2B sales: ${fmtINR(b2bRevenue)} • B2C sales: ${fmtINR(b2cRevenue)}</div>
      </div>
      <div class="ov-card ov-pay" onclick="switchTab('mfg_costs')">
        <div class="ov-label">↑ To Pay (Unbilled Label Costs)</div>
        <div class="ov-value">${fmtINR(d.to_pay)}</div>
        <div class="ov-sub">Manufacturer label printing invoices</div>
      </div>
      <div class="ov-card ov-bank" onclick="switchTab('reports')">
        <div class="ov-label">🏛 Total Collected (Paid)</div>
        <div class="ov-value">${fmtINR(totalCollected)}</div>
        <div class="ov-sub">${paidBills.length} invoices marked paid</div>
      </div>
    </div>

    <div class="dash-split">
      <div class="card" style="margin-bottom:0;">
        <div class="card-header">
          <h3>Latest Transactions</h3>
          <button class="btn btn-sm btn-outline" onclick="switchTab('bills')">See All Transactions →</button>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Date</th><th>Type</th><th>Txn No</th><th>Party Name</th><th class="num">Amount</th></tr></thead>
            <tbody>${txnRows || `<tr><td colspan="5" style="color:#64748b;">No bills created yet. Use "+ Create Sales Invoice" to start.</td></tr>`}</tbody>
          </table>
        </div>
      </div>

      <div class="card" style="margin-bottom:0;">
        <div class="card-header"><h3>Quick Create &amp; Alerts</h3></div>
        <div class="quick-box">
          <div style="font-weight:700;margin-bottom:6px;">Create Bill or Custom Quote</div>
          <div style="font-size:12px;color:#64748b;margin-bottom:12px;">Generate shareable public links &amp; OTP/paper delivery slips</div>
          <div style="display:flex;gap:6px;justify-content:center;flex-wrap:wrap;">
            <button class="btn btn-sm btn-primary" onclick="openCreateBillModal('B2B')">+ B2B Bill</button>
            <button class="btn btn-sm btn-accent" onclick="openCreateBillModal('B2C')">+ B2C Bill</button>
            <button class="btn btn-sm btn-outline" onclick="openCreateQuoteModal()">+ Quote</button>
          </div>
        </div>
        <div style="margin-top:14px;">
          <div style="font-size:12.5px;font-weight:700;margin-bottom:6px;">Low Stock Alerts</div>
          ${lowHTML}
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px;">
      <div class="card-header">
        <h3>Sales Report Snapshot</h3>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm btn-outline" onclick="fetchReport('weekly').then(()=>switchTab('reports'))">Weekly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('monthly').then(()=>switchTab('reports'))">Monthly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('quarterly').then(()=>switchTab('reports'))">Quarterly</button>
          <button class="btn btn-sm btn-outline" onclick="fetchReport('yearly').then(()=>switchTab('reports'))">Yearly</button>
        </div>
      </div>
      <div style="display:flex;gap:24px;flex-wrap:wrap;font-size:13px;">
        <div>B2B Sales: <strong>${fmtINR(b2bRevenue)}</strong></div>
        <div>B2C Sales: <strong>${fmtINR(b2cRevenue)}</strong></div>
        <div>Total Sales: <strong>${fmtINR(b2bRevenue + b2cRevenue)}</strong></div>
      </div>
    </div>`;
}

function billPeriodStart(period) {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const monday = (date) => {
    const value = new Date(date);
    value.setDate(value.getDate() - ((value.getDay() + 6) % 7));
    return value;
  };
  if (period === "YESTERDAY") start.setDate(start.getDate() - 1);
  else if (period === "THIS_WEEK") return monday(start);
  else if (period === "LAST_WEEK") { const lastMonday = monday(start); lastMonday.setDate(lastMonday.getDate() - 7); return lastMonday; }
  else if (period === "LAST_7") start.setDate(start.getDate() - 6);
  else if (period === "THIS_MONTH") start.setDate(1);
  else if (period === "PREVIOUS_MONTH") { start.setDate(1); start.setMonth(start.getMonth() - 1); }
  else if (period === "30D") start.setDate(start.getDate() - 29);
  else if (period === "THIS_QUARTER") start.setMonth(Math.floor(start.getMonth() / 3) * 3, 1);
  else if (period === "PREVIOUS_QUARTER") { start.setMonth(Math.floor(start.getMonth() / 3) * 3 - 3, 1); }
  else if (period === "THIS_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() : start.getFullYear() - 1, 3, 1);
  else if (period === "LAST_FY") start.setFullYear(start.getMonth() >= 3 ? start.getFullYear() - 1 : start.getFullYear() - 2, 3, 1);
  else if (period === "LAST_365") start.setDate(start.getDate() - 364);
  else if (period === "CUSTOM") return state.billCustomStart ? new Date(`${state.billCustomStart}T00:00:00`) : null;
  else if (period === "TODAY") return start;
  else return null;
  return start;
}

function getBillListBase() {
  const start = billPeriodStart(state.billPeriod);
  const today = new Date();
  today.setHours(23, 59, 59, 999);
  let end = new Date(9999, 11, 31);
  if (state.billPeriod === "TODAY") end = today;
  else if (state.billPeriod === "YESTERDAY") { end = new Date(start); end.setHours(23, 59, 59, 999); }
  else if (state.billPeriod === "THIS_WEEK") { end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(23, 59, 59, 999); }
  else if (state.billPeriod === "LAST_WEEK") { end = new Date(start); end.setDate(end.getDate() + 6); end.setHours(23, 59, 59, 999); }
  else if (state.billPeriod === "PREVIOUS_MONTH") end = new Date(start.getFullYear(), start.getMonth() + 1, 0, 23, 59, 59, 999);
  else if (state.billPeriod === "THIS_QUARTER") end = new Date(start.getFullYear(), start.getMonth() + 3, 0, 23, 59, 59, 999);
  else if (state.billPeriod === "PREVIOUS_QUARTER") end = new Date(start.getFullYear(), start.getMonth() + 3, 0, 23, 59, 59, 999);
  else if (state.billPeriod === "LAST_FY") end = new Date(start.getFullYear() + 1, 2, 31, 23, 59, 59, 999);
  else if (state.billPeriod === "CUSTOM") end = state.billCustomEnd ? new Date(`${state.billCustomEnd}T23:59:59`) : new Date(9999, 11, 31);
  else if (start && !["30D", "LAST_7", "LAST_365"].includes(state.billPeriod)) end = today;
  return state.bills.filter((bill) => {
    const date = new Date(`${bill.bill_date}T00:00:00`);
    const typeMatches = state.billFilter === "ALL" || bill.bill_type === state.billFilter;
    return typeMatches && (!start || (date >= start && date <= end));
  });
}

function getVisibleBills() {
  const base = getBillListBase();
  const search = (state.billSearch || "").trim().toLocaleLowerCase();
  return base.filter((bill) => {
    const payMatches = state.billPaymentFilter === "TOTAL" ||
      (state.billPaymentFilter === "UNPAID" ? !["PAID", "CANCELLED"].includes(bill.payment_status) : bill.payment_status === state.billPaymentFilter);
    const text = [bill.bill_number, bill.customer_name, bill.customer_phone, bill.customer_gstin, bill.bill_type, bill.payment_status, bill.delivery_status].join(" ").toLocaleLowerCase();
    return payMatches && (!search || text.includes(search));
  });
}

function moneyTotal(bills) {
  return bills.reduce((sum, bill) => sum + Number(bill.grand_total || 0), 0);
}

function billOutstandingAmount(bill) {
  return Math.max(0, Number(bill.grand_total || 0) - Number(bill.amount_received || 0));
}

function formatBillDueIn(bill) {
  if (!bill.due_date) return "—";
  const due = new Date(`${bill.due_date}T00:00:00`);
  if (Number.isNaN(due.getTime())) return "—";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((due.getTime() - today.getTime()) / 86400000);
  if (days === 0) return "Due today";
  if (days > 0) return `${days} day${days === 1 ? "" : "s"}`;
  return `${Math.abs(days)} day${days === -1 ? "" : "s"} overdue`;
}

function formatBillDate(value) {
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric" }).format(date);
}

function openBillDetail(id) {
  state.billViewId = Number(id);
  state.tab = "bill_view";
  state.navigationExpanded.sales = true;
  renderApp();
}

function openKeyboardShortcutPanel() {
  const shortcuts = [
    ["Alt + S", "Create Sales Invoice"], ["Alt + B", "POS Billing"],
    ["Alt + P", "Purchase Invoice"], ["Alt + I", "Payment In"],
    ["Alt + O", "Payment Out"], ["Alt + C", "Sales Return"],
    ["Alt + R", "Purchase Return"], ["Alt + Q", "Quotation"],
    ["Alt + E", "Expense"], ["Alt + Y", "Party"],
    ["Alt + M", "Item"], ["Alt + H", "Customer Support"],
  ];
  openModal("Keyboard shortcuts", `<p class="shortcut-panel-hint">Press <kbd>Alt</kbd> to open or close the shortcuts panel.</p><div class="shortcut-panel-list">${shortcuts.map(([keys, label]) => `<div class="shortcut-panel-row"><span>${esc(label)}</span><kbd>${esc(keys)}</kbd></div>`).join("")}</div>`);
}

function handleGlobalShortcut(event) {
  if (event.key === "Alt" && !event.repeat && state.user?.role === "admin") {
    event.preventDefault();
    if (document.querySelector(".shortcut-panel-list")) closeModal();
    else if (!document.querySelector(".modal-backdrop")) openKeyboardShortcutPanel();
    return;
  }
  if (!event.altKey || event.ctrlKey || event.metaKey || state.user?.role !== "admin" || event.repeat) return;
  if (event.target?.closest?.("input, textarea, select, [contenteditable='true']") || document.querySelector(".modal-backdrop")) return;
  const actions = {
    s: createInvoiceDirect,
    b: () => openUnbuiltModule("POS Billing"),
    p: () => openUnbuiltModule("Purchase Invoice"),
    i: () => openUnbuiltModule("Payment In"),
    o: () => openUnbuiltModule("Payment Out"),
    c: () => openUnbuiltModule("Sales Return"),
    r: () => openUnbuiltModule("Purchase Return"),
    q: openCreateQuoteModal,
    e: () => openUnbuiltModule("Expense"),
    y: openAddCustomerModal,
    m: () => openAddSkuModal(false),
    h: () => openUnbuiltModule("Customer Support"),
  };
  const action = actions[event.key.toLowerCase()];
  if (action) {
    event.preventDefault();
    action();
  }
}

function backToBills() {
  state.billViewId = null;
  state.tab = "bills";
  renderApp();
}

function renderImportedInvoiceDocument(bill) {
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
    <div class="historical-invoice-parties"><div><small>BILL TO</small><strong>${esc(buyer.name || bill.customer_name)}</strong>${buyer.place_of_supply ? `<span>Place of supply: ${esc(buyer.place_of_supply)}</span>` : ""}</div>${buyer.ship_to ? `<div><small>SHIP TO</small><strong>${esc(buyer.ship_to)}</strong></div>` : ""}</div>
    <div class="historical-invoice-table-wrap"><table class="historical-invoice-items"><thead><tr><th>No.</th><th>Items</th><th>HSN</th><th>Qty.</th><th>Rate</th><th>Tax</th><th>Total</th></tr></thead><tbody>${itemRows || `<tr><td colspan="7">No item lines were extracted from this PDF.</td></tr>`}</tbody></table></div>
    <div class="historical-invoice-total-block"><div class="historical-invoice-total-meta">${subtotalRows}</div><div class="historical-invoice-totals">${taxRows}<div class="grand"><span>Total amount</span><strong>${fmtINR(totals.invoice_amount ?? bill.grand_total)}</strong></div><div><span>Received in summary</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div><div><span>Balance in summary</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div></div></div>
    ${totals.amount_in_words ? `<p class="historical-invoice-words"><small>Amount in words</small><strong>${esc(totals.amount_in_words)}</strong></p>` : ""}
    ${(bank.ifsc || bank.account_number || bank.bank_name || details.upi_id || terms) ? `<div class="historical-invoice-footer">${(bank.ifsc || bank.account_number || bank.bank_name || details.upi_id) ? `<div><small>PAYMENT DETAILS</small><span>${esc([bank.name, bank.bank_name, bank.ifsc ? `IFSC ${bank.ifsc}` : "", bank.account_number ? `A/c ${bank.account_number}` : "", details.upi_id ? `UPI ${details.upi_id}` : ""].filter(Boolean).join(" · "))}</span></div>` : ""}${terms ? `<div><small>TERMS AND CONDITIONS</small><ol>${terms}</ol></div>` : ""}</div>` : ""}
  </section>`;
}

function renderBillDetail() {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(state.billViewId));
  if (!bill) return `<div class="topbar"><h2>Invoice not found</h2><button class="btn btn-outline" onclick="backToBills()">Back to Sales Invoices</button></div>`;
  if (bill.is_imported_summary) {
    const statusLabel = bill.payment_status === "PAID" ? "Paid" : bill.payment_status === "PARTIAL" ? "Partially Paid" : "Unpaid";
    let sourceInvoiceLink = "";
    try {
      const sourceUrl = new URL(bill.source_invoice_link);
      if (sourceUrl.protocol === "https:" && ["mybillbook.in", "www.mybillbook.in"].includes(sourceUrl.hostname)) sourceInvoiceLink = sourceUrl.href;
    } catch {}
    const hasPdfDetails = bill.has_imported_pdf_details && bill.invoice_details;
    return `<div class="bill-detail-page">
      <div class="bill-detail-header no-print"><button class="btn btn-outline" onclick="backToBills()">← Sales Invoices</button>
        <div class="bill-detail-heading"><div><small>IMPORTED SALES SUMMARY</small><h2>${esc(bill.bill_number)}</h2></div><span class="badge ${bill.payment_status === "PAID" ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${statusLabel}</span></div>
      </div>
      <div class="bill-detail-layout"><div class="bill-detail-document">${hasPdfDetails ? renderImportedInvoiceDocument(bill) : `<section class="doc-sheet"><h2>${esc(bill.customer_name)}</h2><p>Invoice date: ${esc(formatBillDate(bill.bill_date))}</p><p>Due date: ${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</p><hr><div class="bill-history-stat"><span>Invoice amount</span><strong>${fmtINR(bill.grand_total)}</strong></div><div class="bill-history-stat"><span>Amount received</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div><div class="bill-history-total"><span>Balance amount</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div></section>`}</div>
        <aside class="bill-payment-history"><div class="bill-payment-history-head"><div><small>IMPORTED FROM MYBILLBOOK</small><h3>${hasPdfDetails ? "Original invoice details" : "Historical summary"}</h3></div><span class="badge badge-pending">Delivery unknown</span></div><p class="muted">${hasPdfDetails ? "Invoice items, tax, business details, and totals were extracted from the original PDF. Payment status is retained from the summary export. This record is read-only, and its balance stays outside To Collect because delivery cannot be confirmed." : "The source export did not include item lines, tax breakdown, customer type, or delivery status. This record is read-only. Its unpaid balance is excluded from To Collect because delivery cannot be confirmed from this export."}</p><div class="bill-history-meta"><span>Payment type</span><strong>${esc(bill.payment_mode || "—")}</strong><span>Source file</span><strong>${esc(bill.source_file || "—")}</strong>${hasPdfDetails ? `<span>PDF detail</span><strong>Imported ${esc(bill.invoice_details.source || "")}</strong>` : ""}</div>${sourceInvoiceLink ? `<p><a class="btn btn-outline" href="${esc(sourceInvoiceLink)}" target="_blank" rel="noopener noreferrer">Open original invoice</a></p>` : ""}</aside>
      </div></div>`;
  }
  const isPaid = String(bill.payment_status || "").toUpperCase() === "PAID";
  const isDelivered = String(bill.delivery_status || "").toUpperCase() === "DELIVERED";
  const statusLabel = bill.payment_status === "PARTIAL" ? "Partially Paid" : isPaid ? "Paid" : "Unpaid";
  return `<div class="bill-detail-page">
    <div class="bill-detail-header no-print">
      <button class="btn btn-outline" onclick="backToBills()">← Sales Invoices</button>
      <div class="bill-detail-heading"><div><small>SALES INVOICE</small><h2>${esc(bill.bill_number)}</h2></div><span class="badge ${isPaid ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${statusLabel}</span></div>
      <div class="bill-detail-actions">
        <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='block';document.getElementById('paper-slip-view').style.display='none'">Invoice</button>
        <button class="btn btn-outline" onclick="document.getElementById('tax-inv-view').style.display='none';document.getElementById('paper-slip-view').style.display='block'">Paper Slip</button>
        <button class="btn btn-outline" onclick="window.print()">Print / Save PDF</button>
        <button class="btn btn-outline" onclick="copyLink('bill','${esc(bill.public_token)}')">Copy public link</button>
        ${!isDelivered ? `<button class="btn btn-outline" onclick="openDeliveryModal(${bill.id}, '${esc(bill.bill_number)}')">Confirm delivery</button>` : `<span class="badge badge-delivered">Delivered</span>`}
        ${!isPaid ? `<button class="btn btn-outline" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
        <button class="btn btn-primary" onclick="openEditBillModal(${bill.id})">Edit Invoice</button>
      </div>
    </div>
    <div class="bill-detail-layout">
      <div class="bill-detail-document">${renderPrintableBillHTML(bill, state.settings, true)}</div>
      <aside class="bill-payment-history no-print"><div class="bill-payment-history-head"><div><small>PAYMENT HISTORY</small><h3>${esc(bill.bill_number)}</h3></div><span class="badge ${isDelivered ? "badge-delivered" : "badge-pending"}">${isDelivered ? "Delivered" : "Pending delivery"}</span></div>
        <div class="bill-history-stat"><span>Invoice amount</span><strong>${fmtINR(bill.grand_total)}</strong></div>
        <div class="bill-history-stat"><span>Amount received</span><strong>${fmtINR(bill.amount_received || 0)}</strong></div>
        <div class="bill-history-total"><span>Balance amount</span><strong>${fmtINR(billOutstandingAmount(bill))}</strong></div>
        <div class="bill-history-meta"><span>Invoice date</span><strong>${esc(formatBillDate(bill.bill_date))}</strong><span>Due date</span><strong>${esc(bill.due_date ? formatBillDate(bill.due_date) : "—")}</strong><span>Payment mode</span><strong>${esc(bill.payment_mode || "—")}</strong></div>
        ${!isPaid ? `<button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px;" onclick="openBillPaymentModal(${bill.id})">Record Payment</button>` : ""}
      </aside>
    </div>
  </div>`;
}

function renderBills() {
  const base = getBillListBase();
  const filtered = getVisibleBills();
  const paid = base.filter((b) => b.payment_status === "PAID");
  const unpaid = base.filter((b) => !["PAID", "CANCELLED"].includes(b.payment_status));
  const cancelled = base.filter((b) => b.payment_status === "CANCELLED");
  const rows = filtered
    .map((b) => {
      const paymentLabel = b.payment_status === "PARTIAL" ? "Partially Paid" : b.payment_status === "PAID" ? "Paid" : "Unpaid";
      const statusClass = b.payment_status === "PAID" ? "badge-paid" : b.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid";
      const searchText = [b.bill_number, b.customer_name, b.customer_phone, b.customer_gstin, b.bill_type, b.payment_status, b.delivery_status].join(" ").toLocaleLowerCase();
      return `
      <tr class="invoice-row-clickable" data-bill-row data-bill-id="${b.id}" data-search="${esc(searchText)}" onclick="handleBillRowClick(event, ${b.id})">
        <td class="select-cell">${b.is_imported_summary ? "—" : `<input type="checkbox" aria-label="Select invoice ${esc(b.bill_number)}" value="${b.id}" />`}</td>
        <td class="invoice-date-cell">${esc(formatBillDate(b.bill_date))}</td>
        <td><strong>${esc(b.bill_number)}</strong>${b.is_imported_summary ? `<br><small class="muted">Imported summary</small>` : ""}</td>
        <td><strong>${esc(b.customer_name)}</strong>${b.customer_gstin ? `<br><small class="muted">GSTIN: ${esc(b.customer_gstin)}</small>` : ""}</td>
        <td class="due-cell">${esc(formatBillDueIn(b))}</td>
        <td class="invoice-amount"><strong>${fmtINR(b.grand_total)}</strong>${b.payment_status !== "PAID" ? `<small>${fmtINR(billOutstandingAmount(b))} due</small>` : ""}</td>
        <td><span class="badge ${statusClass}">${paymentLabel}</span><small class="invoice-delivery ${b.delivery_status === "DELIVERED" ? "text-success" : ""}">${b.delivery_status === "DELIVERED" ? "Delivered" : b.is_imported_summary ? "Delivery unknown" : "Delivery pending"}</small></td>
        <td class="invoice-actions-cell">
          <div class="bill-actions-wrap">
            <button class="icon-action" aria-label="Actions for ${esc(b.bill_number)}" onclick="event.stopPropagation();toggleBillActions(${b.id})">⋮</button>
            <div class="bill-actions-menu" id="bill-actions-${b.id}">
              <button onclick="event.stopPropagation();openBillDetail(${b.id})">${b.is_imported_summary ? "View imported summary" : "View Invoice"}</button>
              ${!b.is_imported_summary ? `<button onclick="event.stopPropagation();openEditBillModal(${b.id})">Edit Invoice</button>
              <button onclick="event.stopPropagation();copyLink('bill','${esc(b.public_token)}')">Copy public link</button>
              ${b.delivery_status !== "DELIVERED" ? `<button onclick="event.stopPropagation();openDeliveryModal(${b.id}, '${esc(b.bill_number)}')">Confirm delivery</button>` : ""}
              ${b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();openBillPaymentModal(${b.id})">Record payment</button>` : ""}
              ${b.payment_status !== "PAID" ? `<button onclick="event.stopPropagation();markBillPaid(${b.id})">Mark as paid</button>` : ""}` : ""}
            </div>
          </div>
        </td>
      </tr>`;
    })
    .join("");

  const statCard = (key, label, amount, tone) => `<button class="invoice-stat ${tone} ${state.billPaymentFilter === key ? "selected" : ""}" onclick="state.billPaymentFilter='${key}';renderApp()"><span>${label}</span><strong>${fmtINR(amount)}</strong></button>`;
  const emptyText = state.bills.length ? "No invoices match these filters." : "No invoices created yet.";

  return `
    <div class="topbar">
      <h2>Sales Invoices</h2>
      <div class="invoice-top-actions">
        <button class="btn btn-sm btn-outline" onclick="switchTab('reports')">Reports</button>
        <button class="btn btn-sm btn-outline" onclick="switchTab('settings')">⚙ Settings</button>
        <button class="btn btn-sm btn-outline invoice-shortcut-button" title="Keyboard shortcuts" aria-label="Keyboard shortcuts" onclick="openKeyboardShortcutPanel()">⌨</button>
      </div>
    </div>
    <div class="invoice-stats-grid">
      ${statCard("TOTAL", "Total Sales", moneyTotal(base), "stat-total")}
      ${statCard("PAID", "Paid", moneyTotal(paid), "stat-paid")}
      ${statCard("UNPAID", "Unpaid", unpaid.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0), "stat-unpaid")}
      ${statCard("CANCELLED", "Cancelled", moneyTotal(cancelled), "stat-cancelled")}
    </div>
    <div class="invoice-toolbar">
      <label class="invoice-search"><span aria-hidden="true">⌕</span><input id="bill-search" type="search" placeholder="Search invoice or party" value="${esc(state.billSearch)}" oninput="state.billSearch=this.value;applyBillSearch()" /></label>
      <select aria-label="Invoice date range" class="invoice-filter" onchange="state.billPeriod=this.value;renderApp()">
        <option value="TODAY" ${state.billPeriod === "TODAY" ? "selected" : ""}>Today</option>
        <option value="YESTERDAY" ${state.billPeriod === "YESTERDAY" ? "selected" : ""}>Yesterday</option>
        <option value="THIS_WEEK" ${state.billPeriod === "THIS_WEEK" ? "selected" : ""}>This week</option>
        <option value="LAST_WEEK" ${state.billPeriod === "LAST_WEEK" ? "selected" : ""}>Last week</option>
        <option value="LAST_7" ${state.billPeriod === "LAST_7" ? "selected" : ""}>Last 7 days</option>
        <option value="THIS_MONTH" ${state.billPeriod === "THIS_MONTH" ? "selected" : ""}>This month</option>
        <option value="PREVIOUS_MONTH" ${state.billPeriod === "PREVIOUS_MONTH" ? "selected" : ""}>Previous month</option>
        <option value="30D" ${state.billPeriod === "30D" ? "selected" : ""}>Last 30 days</option>
        <option value="THIS_QUARTER" ${state.billPeriod === "THIS_QUARTER" ? "selected" : ""}>This quarter</option>
        <option value="PREVIOUS_QUARTER" ${state.billPeriod === "PREVIOUS_QUARTER" ? "selected" : ""}>Previous quarter</option>
        <option value="THIS_FY" ${state.billPeriod === "THIS_FY" ? "selected" : ""}>Current fiscal year</option>
        <option value="LAST_FY" ${state.billPeriod === "LAST_FY" ? "selected" : ""}>Previous fiscal year</option>
        <option value="LAST_365" ${state.billPeriod === "LAST_365" ? "selected" : ""}>Last 365 days</option>
        <option value="ALL" ${state.billPeriod === "ALL" ? "selected" : ""}>All dates</option>
        <option value="CUSTOM" ${state.billPeriod === "CUSTOM" ? "selected" : ""}>Custom</option>
      </select>
      <select aria-label="Invoice type" class="invoice-filter" onchange="state.billFilter=this.value;renderApp()">
        <option value="ALL" ${state.billFilter === "ALL" ? "selected" : ""}>All types</option>
        <option value="B2B" ${state.billFilter === "B2B" ? "selected" : ""}>B2B</option>
        <option value="B2C" ${state.billFilter === "B2C" ? "selected" : ""}>B2C</option>
      </select>
      <select aria-label="Invoice payment status" class="invoice-filter" onchange="state.billPaymentFilter=this.value;renderApp()">
        <option value="TOTAL" ${state.billPaymentFilter === "TOTAL" ? "selected" : ""}>All statuses</option>
        <option value="PAID" ${state.billPaymentFilter === "PAID" ? "selected" : ""}>Paid</option>
        <option value="UNPAID" ${state.billPaymentFilter === "UNPAID" ? "selected" : ""}>Unpaid</option>
        <option value="PARTIAL" ${state.billPaymentFilter === "PARTIAL" ? "selected" : ""}>Partially paid</option>
        <option value="CANCELLED" ${state.billPaymentFilter === "CANCELLED" ? "selected" : ""}>Cancelled</option>
      </select>
      ${state.billPeriod === "CUSTOM" ? `<input class="invoice-filter" aria-label="Start date" type="date" value="${esc(state.billCustomStart)}" onchange="state.billCustomStart=this.value;renderApp()" /><input class="invoice-filter" aria-label="End date" type="date" value="${esc(state.billCustomEnd)}" onchange="state.billCustomEnd=this.value;renderApp()" />` : ""}
      <div class="invoice-toolbar-spacer"></div>
      <div class="bill-bulk-wrap">
        <button class="btn btn-outline" onclick="toggleBillBulkMenu()">▤ Bulk Actions ▾</button>
        <div class="bill-bulk-menu ${showBillBulkMenu ? "open" : ""}">
          <button onclick="selectVisibleBills(true)">Select visible invoices</button>
          <button onclick="selectVisibleBills(false)">Clear selection</button>
          <button onclick="downloadSelectedBillsCsv()">Export selected as CSV</button>
        </div>
      </div>
      <div class="invoice-create-split">
        <button class="btn btn-primary invoice-create-main" onclick="createInvoiceDirect()">Create Sales Invoice</button>
        <button class="invoice-create-arrow" aria-label="Show create options" onclick="toggleCreateMenu('create-dd-top')">▾</button>
        ${renderCreateDropdown("create-dd-top")}
      </div>
    </div>
    <div class="card invoice-table-card">
      <div class="table-wrap">
        <table class="invoice-table">
          <thead><tr><th class="select-cell"><input type="checkbox" aria-label="Select all visible invoices" onchange="selectVisibleBills(this.checked)" /></th><th>Date</th><th>Invoice Number</th><th>Party Name</th><th>Due In</th><th>Amount</th><th>Status</th><th></th></tr></thead>
          <tbody>${rows || `<tr><td colspan="8" class="invoice-empty">${emptyText}</td></tr>`}</tbody>
        </table>
        <div id="bills-no-matches" class="invoice-empty" hidden>No invoices match your search.</div>
      </div>
    </div>`;
}

let showBillBulkMenu = false;
function handleBillRowClick(event, id) {
  if (event.target.closest("button, input, select, textarea, a, label")) return;
  openBillDetail(id);
}

function toggleBillActions(id) {
  document.querySelectorAll(".bill-actions-menu.open").forEach((el) => { if (el.id !== `bill-actions-${id}`) el.classList.remove("open"); });
  document.getElementById(`bill-actions-${id}`)?.classList.toggle("open");
}

function toggleBillBulkMenu() {
  showBillBulkMenu = !showBillBulkMenu;
  document.querySelector(".bill-bulk-menu")?.classList.toggle("open", showBillBulkMenu);
}

function applyBillSearch() {
  const query = (state.billSearch || "").trim().toLocaleLowerCase();
  const rows = [...document.querySelectorAll("[data-bill-row]")];
  let visible = 0;
  rows.forEach((row) => {
    const matches = !query || row.dataset.search.includes(query);
    row.hidden = !matches;
    if (matches) visible++;
  });
  const empty = document.getElementById("bills-no-matches");
  if (empty) empty.hidden = visible !== 0 || rows.length === 0;
}

function selectVisibleBills(checked) {
  document.querySelectorAll("[data-bill-row]:not([hidden]) input[type=checkbox]").forEach((el) => { el.checked = checked; });
  showBillBulkMenu = false;
  document.querySelector(".bill-bulk-menu")?.classList.remove("open");
}

function downloadSelectedBillsCsv() {
  const ids = new Set([...document.querySelectorAll("[data-bill-row] input[type=checkbox]:checked")].map((el) => Number(el.value)));
  const selected = state.bills.filter((bill) => ids.has(Number(bill.id)));
  if (!selected.length) { toast("Select one or more invoices first", true); return; }
  const columns = ["Invoice Number", "Date", "Type", "Party", "Amount", "Payment Status", "Delivery Status"];
  const lines = [columns, ...selected.map((b) => [b.bill_number, b.bill_date, b.bill_type, b.customer_name, b.grand_total, b.payment_status, b.delivery_status])]
    .map((line) => line.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(","));
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "vanyabill_invoices.csv";
  link.click();
  URL.revokeObjectURL(link.href);
  showBillBulkMenu = false;
  document.querySelector(".bill-bulk-menu")?.classList.remove("open");
}

function copyLink(type, token) {
  const url = `${window.location.origin}/#/view/${type}/${token}`;
  navigator.clipboard?.writeText(url).then(() => toast("Public link copied to clipboard!")).catch(() => prompt("Copy public link:", url));
}

async function confirmDeliveryFromPublic(token) {
  if (!window.confirm("Confirm that this invoice has been delivered?")) return;
  try {
    await api(`/api/public/bills/${encodeURIComponent(token)}/confirm-delivery`, { method: "POST", body: JSON.stringify({}) });
    toast("Delivery confirmed");
    await renderPublicRoute();
  } catch (err) {
    toast(err.message, true);
  }
}

async function markBillPaid(id) {
  await api(`/api/bills/${id}/payment`, { method: "PUT", body: JSON.stringify({ payment_status: "PAID", payment_mode: "UPI/Bank" }) });
  toast("Bill marked as PAID");
  await loadAll();
  renderApp();
}

function openBillPaymentModal(id) {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  const outstanding = billOutstandingAmount(bill);
  openModal(`Record Payment — ${bill.bill_number}`, `<form id="bill-payment-form" onsubmit="submitBillPayment(event, ${bill.id})">
    <div class="field"><label>Amount received now</label><input id="bill-payment-amount" type="number" min="0.01" max="${outstanding.toFixed(2)}" step="0.01" required value="${outstanding.toFixed(2)}" /></div>
    <div class="field"><label>Payment mode</label><select id="bill-payment-mode"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Cheque</option></select></div>
    <div class="bill-payment-preview"><span>Invoice amount <strong>${fmtINR(bill.grand_total)}</strong></span><span>Previously received <strong>${fmtINR(bill.amount_received || 0)}</strong></span><span>Balance after this payment <strong id="bill-payment-balance">${fmtINR(0)}</strong></span></div>
    <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px;"><button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button><button class="btn btn-primary" type="submit">Save Payment</button></div>
  </form>`);
  const amountInput = document.getElementById("bill-payment-amount");
  amountInput?.addEventListener("input", () => {
    const totalReceived = Number(bill.amount_received || 0) + Math.max(0, Number(amountInput.value || 0));
    const balance = document.getElementById("bill-payment-balance");
    if (balance) balance.textContent = fmtINR(Math.max(0, Number(bill.grand_total || 0) - totalReceived));
  });
}

async function submitBillPayment(event, id) {
  event.preventDefault();
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  const payment = Number(document.getElementById("bill-payment-amount").value || 0);
  const amountReceived = Math.min(Number(bill.grand_total || 0), Number(bill.amount_received || 0) + payment);
  if (payment <= 0 || payment > billOutstandingAmount(bill)) { toast("Enter an amount within the outstanding balance.", true); return; }
  const paymentStatus = amountReceived >= Number(bill.grand_total || 0) ? "PAID" : "PARTIAL";
  try {
    await api(`/api/bills/${id}/payment`, { method: "PUT", body: JSON.stringify({ payment_status: paymentStatus, amount_received: amountReceived, payment_mode: document.getElementById("bill-payment-mode").value }) });
    closeModal();
    await loadAll();
    if (state.tab === "bill_view") state.billViewId = Number(id);
    renderApp();
    toast("Payment recorded.");
  } catch (err) { toast(err.message, true); }
}

function openDeliveryModal(billId, billNumber) {
  openModal(
    `Confirm Delivery — ${billNumber}`,
    `<div class="tabs">
       <button class="tab-btn active" id="dm-otp-tab" onclick="document.getElementById('dm-otp').style.display='block';document.getElementById('dm-paper').style.display='none';">Customer OTP</button>
       <button class="tab-btn" id="dm-paper-tab" onclick="document.getElementById('dm-otp').style.display='none';document.getElementById('dm-paper').style.display='block';">Paper Bill (No Phone)</button>
     </div>
     <form id="dm-otp" onsubmit="submitDelivery(event, ${billId}, 'OTP')">
       <div class="field"><label>Enter 6-Digit Delivery OTP from Customer</label><input id="deliv-otp" required placeholder="e.g. 123456" /></div>
       <button class="btn btn-success" type="submit">Verify OTP &amp; Mark Delivered</button>
     </form>
     <form id="dm-paper" style="display:none;" onsubmit="submitDelivery(event, ${billId}, 'PAPER_BILL')">
       <div class="field"><label>Delivery Boy Name</label><input id="deliv-boy" required placeholder="Name of delivery person" /></div>
       <div class="field"><label>Paper Bill / Slip Reference #</label><input id="deliv-ref" placeholder="Signed slip or book ref #" /></div>
       <button class="btn btn-success" type="submit">Confirm Paper Bill Delivery</button>
     </form>`
  );
}

async function submitDelivery(e, billId, method) {
  e.preventDefault();
  try {
    const payload = method === "OTP"
      ? { method: "OTP", otp: document.getElementById("deliv-otp").value }
      : { method: "PAPER_BILL", delivery_boy_name: document.getElementById("deliv-boy").value, paper_bill_ref: document.getElementById("deliv-ref").value };
    await api(`/api/bills/${billId}/confirm-delivery`, { method: "POST", body: JSON.stringify(payload) });
    closeModal();
    toast("Delivery confirmed!");
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Create Bill Modal (with On-the-Fly Stock Add) ---------------- */
let draftBillItems = [];
let draftBillForm = {};
let createBillPreview = false;
let editingBillId = null;

function openCreateBillModal(billType) {
  editingBillId = null;
  draftBillItems = [];
  createBillPreview = false;
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  draftBillForm = {
    bill_type: billType,
    customer_id: "",
    customer_name: "",
    customer_phone: "",
    customer_gstin: "",
    customer_state: state.settings.business_state || "Haryana",
    customer_address: "",
    bill_date: date,
    due_date: "",
    delivery_cost: 0,
    label_printing_cost: 0,
    discount_amount: 0,
    amount_received: 0,
    payment_mode: "Cash",
    notes: "",
    mark_fully_paid: false,
  };
  renderCreateBillModal(billType);
}

function openEditBillModal(id) {
  const bill = state.bills.find((entry) => Number(entry.id) === Number(id));
  if (!bill) { toast("Invoice not found", true); return; }
  editingBillId = Number(id);
  createBillPreview = false;
  draftBillForm = {
    bill_type: bill.bill_type,
    customer_id: bill.customer_id ? String(bill.customer_id) : "",
    customer_name: bill.customer_name || "",
    customer_phone: bill.customer_phone || "",
    customer_gstin: bill.customer_gstin || "",
    customer_state: bill.customer_state || state.settings.business_state || "Haryana",
    customer_address: bill.customer_address || "",
    bill_date: bill.bill_date || "",
    due_date: bill.due_date || "",
    delivery_cost: Number(bill.delivery_cost || 0),
    label_printing_cost: Number(bill.label_printing_cost || 0),
    discount_amount: Number(bill.discount_amount || 0),
    amount_received: Number(bill.amount_received || (bill.payment_status === "PAID" ? bill.grand_total : 0)),
    payment_mode: bill.payment_mode || "Cash",
    notes: bill.notes || "",
    mark_fully_paid: bill.payment_status === "PAID",
  };
  draftBillItems = (bill.items || []).map((item) => ({
    product_id: item.product_id || "",
    sku: item.sku || "",
    item_name: item.item_name || "",
    hsn_code: item.hsn_code || "",
    unit: item.unit || "Unit",
    qty: Number(item.qty || 1),
    unit_price: Number(item.unit_price || 0),
    gst_rate: Number(item.gst_rate || 0),
  }));
  renderCreateBillModal(bill.bill_type);
}

function updateBillDraft(key, value) {
  draftBillForm[key] = value;
  if (key !== "amount_received" && key !== "mark_fully_paid") draftBillForm.mark_fully_paid = false;
  refreshBillSummary();
}

function selectBillCustomer(customerId) {
  const customer = state.customers.find((item) => String(item.id) === String(customerId));
  if (!customer) {
    draftBillForm.customer_id = "";
    refreshBillSummary();
    return;
  }
  Object.assign(draftBillForm, {
    customer_id: String(customer.id),
    customer_name: customer.company_name || customer.name,
    customer_phone: customer.phone || "",
    customer_gstin: customer.gstin || "",
    customer_state: customer.state || state.settings.business_state || "Haryana",
    customer_address: customer.address || "",
  });
  renderCreateBillModal(draftBillForm.bill_type);
}

function updateDraftBillItem(index, key, value) {
  const item = draftBillItems[index];
  if (!item) return;
  if (key === "product_id") {
    const product = state.products.find((entry) => String(entry.id) === String(value));
    item.product_id = value;
    if (product) Object.assign(item, { sku: product.sku, item_name: product.name, hsn_code: product.hsn_code, unit: product.unit, gst_rate: Number(product.gst_rate || 0), unit_price: Number(draftBillForm.bill_type === "B2B" ? product.b2b_price : product.b2c_price) });
  } else if (key === "qty") item.qty = Math.max(1, parseInt(value || 1, 10));
  else item[key] = Number(value || 0);
  refreshBillSummary();
  const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
  const lineTotal = document.getElementById(`invoice-line-total-${index}`);
  if (lineTotal) lineTotal.textContent = fmtINR(Number(item.qty || 0) * Number(item.unit_price || 0) * (1 + Number(product?.gst_rate || 0) / 100));
}

function addBillDraftItem(productId) {
  const product = state.products.find((entry) => String(entry.id) === String(productId));
  if (!product) return;
  const existing = draftBillItems.find((entry) => String(entry.product_id) === String(product.id));
  if (existing) existing.qty = Number(existing.qty || 1) + 1;
  else draftBillItems.push({ product_id: product.id, sku: product.sku, item_name: product.name, hsn_code: product.hsn_code, unit: product.unit, gst_rate: Number(product.gst_rate || 0), qty: 1, unit_price: Number(draftBillForm.bill_type === "B2B" ? product.b2b_price : product.b2c_price) });
  closeBillItemPicker();
  renderCreateBillModal(draftBillForm.bill_type);
}

function openBillItemPicker() {
  const picker = document.getElementById("bill-item-picker");
  if (!picker) return;
  picker.classList.add("open");
  const search = document.getElementById("bill-item-search");
  if (search) { search.value = ""; search.focus(); }
  renderBillItemPickerRows();
}

function closeBillItemPicker() {
  document.getElementById("bill-item-picker")?.classList.remove("open");
}

function renderBillItemPickerRows() {
  const list = document.getElementById("bill-item-list");
  if (!list) return;
  const query = (document.getElementById("bill-item-search")?.value || "").trim().toLocaleLowerCase();
  const rows = state.products.filter((product) => [product.sku, product.name, product.hsn_code, product.category].join(" ").toLocaleLowerCase().includes(query));
  list.innerHTML = rows.map((product) => {
    const price = draftBillForm.bill_type === "B2B" ? product.b2b_price : product.b2c_price;
    return `<div class="invoice-picker-row"><div><strong>${esc(product.name)}</strong><small>${esc(product.sku)} · HSN ${esc(product.hsn_code || "—")}</small></div><span>${product.available_qty} ${esc(product.unit || "units")}</span><strong>${fmtINR(price)}</strong><button type="button" class="btn btn-sm btn-outline" onclick="addBillDraftItem(${product.id})">+ Add</button></div>`;
  }).join("") || `<div class="invoice-picker-empty">No matching items.</div>`;
}

function getDraftBillTotals() {
  const subtotal = draftBillItems.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.unit_price || 0), 0);
  const tax = draftBillItems.reduce((sum, item) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    return sum + Number(item.qty || 0) * Number(item.unit_price || 0) * Number(product?.gst_rate ?? item.gst_rate ?? 0) / 100;
  }, 0);
  const discount = Number(draftBillForm.discount_amount || 0);
  const delivery = Number(draftBillForm.delivery_cost || 0);
  const labelCost = Number(draftBillForm.label_printing_cost || 0);
  return { subtotal, tax, discount, delivery, labelCost, total: Math.max(0, subtotal + tax + delivery + labelCost - discount) };
}

function refreshBillSummary() {
  const totals = getDraftBillTotals();
  const total = document.getElementById("invoice-grand-total");
  const tax = document.getElementById("invoice-tax-total");
  const subtotal = document.getElementById("invoice-subtotal");
  const balance = document.getElementById("invoice-balance");
  const received = document.getElementById("b-amount-received");
  const receivedTotal = document.getElementById("invoice-received-total");
  if (total) total.textContent = fmtINR(totals.total);
  if (tax) tax.textContent = fmtINR(totals.tax);
  if (subtotal) subtotal.textContent = fmtINR(totals.subtotal);
  if (draftBillForm.mark_fully_paid && received) received.value = totals.total.toFixed(2);
  const receivedAmount = Number(received?.value ?? draftBillForm.amount_received ?? 0);
  if (receivedTotal) receivedTotal.textContent = fmtINR(receivedAmount);
  if (balance) balance.textContent = fmtINR(Math.max(0, totals.total - receivedAmount));
}

function renderBillItemRows() {
  const body = document.getElementById("invoice-item-rows");
  if (!body) return;
  const type = draftBillForm.bill_type;
  body.innerHTML = draftBillItems.map((item, index) => {
    const product = state.products.find((entry) => String(entry.id) === String(item.product_id));
    const tax = Number(product?.gst_rate ?? item.gst_rate ?? 0);
    const lineTotal = Number(item.qty || 0) * Number(item.unit_price || 0) * (1 + tax / 100);
    return `<tr>
      <td>${index + 1}</td>
      <td><strong>${esc(product?.name || item.item_name || "Item")}</strong><small>${esc(product?.sku || item.sku || "")}</small></td>
      <td>${esc(product?.hsn_code || item.hsn_code || "—")}</td>
      <td>${product?.available_qty ?? "—"} ${esc(product?.unit || item.unit || "")}</td>
      <td><input aria-label="Quantity for item ${index + 1}" type="number" min="1" value="${Number(item.qty || 1)}" oninput="updateDraftBillItem(${index}, 'qty', this.value)" /></td>
      <td><input aria-label="Price for item ${index + 1}" type="number" min="0" step="0.01" value="${Number(item.unit_price || 0)}" oninput="updateDraftBillItem(${index}, 'unit_price', this.value)" /></td>
      <td>${tax}%</td>
      <td class="num" id="invoice-line-total-${index}">${fmtINR(lineTotal)}</td>
      <td><button class="icon-action" type="button" aria-label="Remove ${esc(product?.name || item.item_name || "item")}" onclick="draftBillItems.splice(${index},1);renderCreateBillModal('${type}')">×</button></td>
    </tr>`;
  }).join("") || `<tr><td colspan="9" class="invoice-empty">Add an item to start this invoice.</td></tr>`;
  const subtotal = document.getElementById("invoice-subtotal");
  if (subtotal) subtotal.textContent = fmtINR(getDraftBillTotals().subtotal);
}

function renderBillPreview() {
  const totals = getDraftBillTotals();
  return `<div class="invoice-preview-paper">
    <div class="invoice-preview-head"><div><small>TAX INVOICE</small><h2>${esc(state.settings.business_name || "Vanya Traders")}</h2><p>${esc(state.settings.business_address || "")}</p></div><div><strong>Sales Invoice</strong><p>${esc(draftBillForm.bill_date || "")}</p></div></div>
    <div class="invoice-preview-party"><small>BILL TO</small><strong>${esc(draftBillForm.customer_name || "Customer name")}</strong><span>${esc(draftBillForm.customer_address || "")}</span>${draftBillForm.customer_gstin ? `<span>GSTIN: ${esc(draftBillForm.customer_gstin)}</span>` : ""}</div>
    <table><thead><tr><th>Item</th><th>HSN</th><th>Qty</th><th>Price</th><th class="num">Amount</th></tr></thead><tbody>${draftBillItems.map((item) => { const product = state.products.find((entry) => String(entry.id) === String(item.product_id)); return `<tr><td>${esc(product?.name || "Item")}</td><td>${esc(product?.hsn_code || "—")}</td><td>${Number(item.qty || 0)}</td><td>${fmtINR(item.unit_price)}</td><td class="num">${fmtINR(Number(item.qty || 0) * Number(item.unit_price || 0))}</td></tr>`; }).join("") || `<tr><td colspan="5">No items added</td></tr>`}</tbody></table>
    <div class="invoice-preview-total"><span>Subtotal</span><strong>${fmtINR(totals.subtotal)}</strong><span>Tax</span><strong>${fmtINR(totals.tax)}</strong><span>Delivery &amp; label costs</span><strong>${fmtINR(totals.delivery + totals.labelCost)}</strong><span>Discount</span><strong>− ${fmtINR(totals.discount)}</strong><span class="total">Total</span><strong class="total">${fmtINR(totals.total)}</strong></div>
    ${draftBillForm.notes ? `<div class="invoice-preview-notes"><strong>Notes</strong><p>${esc(draftBillForm.notes)}</p></div>` : ""}
  </div>`;
}

function renderCreateBillModal(billType) {
  const customers = state.customers.filter((customer) => customer.customer_type === billType);
  const customerOptions = customers.map((customer) => `<option value="${customer.id}" ${String(draftBillForm.customer_id) === String(customer.id) ? "selected" : ""}>${esc(customer.company_name || customer.name)}</option>`).join("");
  const previewClass = createBillPreview ? "preview-mode" : "";
  const itemTotal = draftBillItems.length;
  const itemPickerRows = "";
  const editing = Boolean(editingBillId);
  const invoiceHeading = editing ? "Edit Sales Invoice" : "Create Sales Invoice";
  document.getElementById("modal-root").innerHTML = `
    <div class="invoice-editor-screen ${previewClass}">
      <form id="invoice-edit-form" onsubmit="submitBill(event, '${billType}')">
        <header class="invoice-editor-header">
          <button type="button" class="btn btn-outline" onclick="closeModal()">← Exit</button>
          <div class="invoice-editor-title"><strong>${invoiceHeading}</strong><span class="badge ${billType === "B2B" ? "badge-b2b" : "badge-b2c"}">${billType}</span></div>
          <div class="invoice-editor-mode"><button type="button" class="${!createBillPreview ? "active" : ""}" onclick="createBillPreview=false;renderCreateBillModal('${billType}')">Edit Mode</button><button type="button" class="${createBillPreview ? "active" : ""}" onclick="createBillPreview=true;renderCreateBillModal('${billType}')">Preview Mode</button></div>
          <div class="invoice-editor-actions">${editing ? "" : `<button type="button" class="btn btn-outline" onclick="submitBill(null, '${billType}', true)">Save &amp; New</button>`}<button type="submit" class="btn btn-primary">${editing ? "Update Invoice" : "Save Invoice"}</button></div>
        </header>
        <div class="invoice-editor-body">
          <aside class="invoice-editor-rail">
            <section class="invoice-scan-panel">
              <div class="invoice-scan-title"><span class="invoice-scan-icon">▧</span><div><strong>Autofill this bill</strong><small>✦ Powered by VanyaBill Scan</small></div><span class="invoice-scan-close" aria-hidden="true">×</span></div>
              <button class="invoice-scan-drop" type="button" disabled aria-describedby="invoice-scan-status"><strong>▧</strong><span>Drag &amp; drop or upload file</span><small>PDF, JPG, JPEG &amp; PNG supported · max 5 MB</small></button>
              <button class="btn btn-outline invoice-scan-proceed" type="button" disabled>Proceed</button>
              <p id="invoice-scan-status" class="invoice-scan-status">Invoice scanning will be available after its extraction service is connected.</p>
              <div class="invoice-scan-how"><strong>How it works</strong><span>Upload invoice document</span><span>AI scans and extracts data</span><span>Review fields before saving</span></div>
            </section>
            <div class="invoice-rail-tip"><strong>Quick tips</strong><span>Saved customers and items can be added from this screen.</span><span>Invoice links open without a portal login.</span><span>Stock changes only after you save.</span></div>
          </aside>
          <main class="invoice-editor-main">
            ${createBillPreview ? renderBillPreview() : `
              <div class="invoice-editor-banner"><span class="invoice-banner-icon">↗</span><div><strong>Invoice sharing is ready</strong><span>After saving, customers can view or download this invoice from a link without signing in. Delivery can be confirmed from that page.</span></div></div>
              <div class="invoice-editor-overview">
                <section class="invoice-editor-card invoice-party-details">
                  <div class="invoice-section-heading"><div><small>Bill To</small><h2>Customer details</h2></div><button type="button" class="btn btn-sm btn-outline" onclick="openAddCustomerModal()">+ Add Party</button></div>
                  <div class="invoice-party-grid">
                    <div class="field invoice-customer-pick"><label>Saved ${billType} customer</label><select onchange="selectBillCustomer(this.value)"><option value="">Walk-in / custom customer</option>${customerOptions}</select></div>
                    <div class="field"><label>Customer / Business Name *</label><input id="b-cname" required value="${esc(draftBillForm.customer_name)}" oninput="updateBillDraft('customer_name', this.value)" /></div>
                    <div class="field"><label>Phone</label><input id="b-cphone" value="${esc(draftBillForm.customer_phone)}" oninput="updateBillDraft('customer_phone', this.value)" /></div>
                    <div class="field"><label>GSTIN</label><input id="b-cgstin" value="${esc(draftBillForm.customer_gstin)}" oninput="updateBillDraft('customer_gstin', this.value)" /></div>
                    <div class="field"><label>State</label><input id="b-cstate" value="${esc(draftBillForm.customer_state)}" oninput="updateBillDraft('customer_state', this.value)" /></div>
                    <div class="field"><label>Billing address</label><input id="b-caddr" value="${esc(draftBillForm.customer_address)}" oninput="updateBillDraft('customer_address', this.value)" /></div>
                  </div>
                </section>
                <section class="invoice-editor-card invoice-details-card">
                  <div class="invoice-section-heading"><div><small>Invoice details</small><h2>Document</h2></div><span class="invoice-number-note">${editing ? "Editing existing invoice" : "Number assigned on save"}</span></div>
                  <div class="invoice-details-grid"><div class="field"><label>Invoice date</label><input id="b-date" type="date" value="${esc(draftBillForm.bill_date)}" onchange="updateBillDraft('bill_date', this.value)" /></div><div class="field"><label>Due date</label><input id="b-due" type="date" value="${esc(draftBillForm.due_date)}" onchange="updateBillDraft('due_date', this.value)" /></div></div>
                </section>
              </div>
              <section class="invoice-editor-card invoice-items-card">
                <div class="invoice-section-heading"><div><small>Items</small><h2>Invoice items</h2></div><div class="invoice-item-actions"><button type="button" class="btn btn-outline" onclick="openAddSkuModal(true, '${billType}')">+ New SKU</button><button type="button" class="btn btn-primary" onclick="openBillItemPicker()">+ Add Item</button></div></div>
                <div class="table-wrap"><table class="invoice-editor-items"><thead><tr><th>No.</th><th>Item</th><th>HSN</th><th>Available</th><th>Qty</th><th>Price / Item</th><th>Tax</th><th class="num">Amount</th><th></th></tr></thead><tbody id="invoice-item-rows">${itemPickerRows}</tbody></table></div>
                <div class="invoice-item-footer"><button type="button" class="btn btn-sm btn-outline" onclick="openBillItemPicker()">+ Add another item</button><span>${itemTotal} item${itemTotal === 1 ? "" : "s"}</span></div>
              </section>
              <section class="invoice-editor-lower">
                <div class="invoice-editor-card invoice-notes-card"><div class="invoice-section-heading"><div><small>Optional</small><h2>Notes &amp; terms</h2></div></div><textarea id="b-notes" rows="4" placeholder="Add a note for this customer" oninput="updateBillDraft('notes', this.value)">${esc(draftBillForm.notes)}</textarea><div class="invoice-support-links"><span>Delivery and label printing charges stay separate from product totals.</span></div></div>
                <aside class="invoice-editor-card invoice-summary-card">
                  <div class="invoice-section-heading"><div><small>Totals</small><h2>Payment summary</h2></div></div>
                  <div class="invoice-cost-fields"><label>Delivery cost <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.delivery_cost || 0)}" oninput="updateBillDraft('delivery_cost', this.value)" /></label><label>Label printing cost <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.label_printing_cost || 0)}" oninput="updateBillDraft('label_printing_cost', this.value)" /></label><label>Discount <span>₹</span><input type="number" min="0" step="0.01" value="${Number(draftBillForm.discount_amount || 0)}" oninput="updateBillDraft('discount_amount', this.value)" /></label></div>
                  <div class="invoice-total-row"><span>Subtotal</span><strong id="invoice-subtotal">₹0.00</strong></div><div class="invoice-total-row"><span>Tax</span><strong id="invoice-tax-total">₹0.00</strong></div><div class="invoice-total-row invoice-grand-row"><span>Total Amount</span><strong id="invoice-grand-total">₹0.00</strong></div>
                  <label class="invoice-payment-label">Amount received</label><div class="invoice-payment-row"><span>₹</span><input id="b-amount-received" type="number" min="0" step="0.01" value="${Number(draftBillForm.amount_received || 0)}" oninput="updateBillDraft('amount_received', this.value)" /><select id="b-payment-mode" onchange="updateBillDraft('payment_mode', this.value)"><option ${draftBillForm.payment_mode === "Cash" ? "selected" : ""}>Cash</option><option ${draftBillForm.payment_mode === "UPI" ? "selected" : ""}>UPI</option><option ${draftBillForm.payment_mode === "Bank Transfer" ? "selected" : ""}>Bank Transfer</option><option ${draftBillForm.payment_mode === "Card" ? "selected" : ""}>Card</option><option ${draftBillForm.payment_mode === "Cheque" ? "selected" : ""}>Cheque</option></select></div>
                  <div class="invoice-payment-tools"><label><input type="checkbox" ${draftBillForm.mark_fully_paid ? "checked" : ""} onchange="draftBillForm.mark_fully_paid=this.checked;if(this.checked)document.getElementById('b-amount-received').value=getDraftBillTotals().total.toFixed(2);else document.getElementById('b-amount-received').value='0';draftBillForm.amount_received=document.getElementById('b-amount-received').value;refreshBillSummary()" /> Mark as fully paid</label></div>
                  <div class="invoice-total-row invoice-balance-row"><span>Balance Amount</span><strong id="invoice-balance">₹0.00</strong></div>
                </aside>
              </section>`}
          </main>
        </div>
      </form>
      <div class="invoice-item-picker" id="bill-item-picker"><div class="invoice-item-picker-dialog"><div class="invoice-picker-header"><div><small>PRODUCT CATALOG</small><h2>Add Items to Invoice</h2></div><button type="button" class="icon-action" aria-label="Close item picker" onclick="closeBillItemPicker()">×</button></div><div class="invoice-picker-tools"><input id="bill-item-search" type="search" placeholder="Search item, SKU, HSN or category" oninput="renderBillItemPickerRows()" /><button type="button" class="btn btn-outline" onclick="closeBillItemPicker()">Done</button></div><div class="invoice-picker-list" id="bill-item-list"></div></div></div>
    </div>`;
  if (!createBillPreview) {
    renderBillItemRows();
    refreshBillSummary();
  }
}

function fillCustomerForBill(cid) {
  const c = state.customers.find((x) => String(x.id) === String(cid));
  if (!c) return;
  document.getElementById("b-cname").value = c.company_name || c.name;
  document.getElementById("b-cphone").value = c.phone || "";
  document.getElementById("b-cgstin").value = c.gstin || "";
  document.getElementById("b-cstate").value = c.state || "Haryana";
  document.getElementById("b-caddr").value = c.address || "";
}

async function quickAddStockOnFly(rowIdx) {
  const pid = draftBillItems[rowIdx]?.product_id;
  if (!pid) return;
  const prod = state.products.find((p) => String(p.id) === String(pid));
  const qtyStr = prompt(`Add stock on the fly for ${prod?.name || "item"} (Current available: ${prod?.available_qty ?? 0}):`, "50");
  if (!qtyStr) return;
  const delta = parseInt(qtyStr);
  if (!delta) return;
  try {
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ qty_delta: delta, note: "Added on the fly during invoicing" }) });
    toast(`Added ${delta} units to ${prod.sku}`);
    const p = await api("/api/products");
    state.products = p.products;
    // Refresh available quantities in the invoice editor.
    const selects = document.querySelectorAll(".modal select[onchange*='product_id']");
    selects.forEach((sel, i) => {
      const cur = draftBillItems[i]?.product_id;
      sel.innerHTML = state.products
        .map((pr) => `<option value="${pr.id}" ${String(pr.id) === String(cur) ? "selected" : ""}>${esc(pr.sku)} — ${esc(pr.name)} (Avail: ${pr.available_qty})</option>`)
        .join("");
    });
    if (document.getElementById("invoice-edit-form")) renderCreateBillModal(draftBillForm.bill_type);
  } catch (err) {
    toast(err.message, true);
  }
}

async function submitBill(e, billType, saveAndNew = false) {
  e?.preventDefault();
  try {
    const items = draftBillItems.map((it) => {
      const p = state.products.find((x) => String(x.id) === String(it.product_id));
      if (!p && !it.item_name) throw new Error("Choose an item for every invoice row.");
      const price = Number(it.unit_price ?? (billType === "B2B" ? p?.b2b_price : p?.b2c_price) ?? 0);
      return {
        product_id: p?.id || it.product_id || null,
        sku: p?.sku || it.sku || "",
        item_name: p?.name || it.item_name || "",
        hsn_code: p?.hsn_code || it.hsn_code || "",
        unit: p?.unit || it.unit || "Unit",
        qty: it.qty,
        unit_price: price,
        gst_rate: Number(p?.gst_rate ?? it.gst_rate ?? 0),
      };
    });
    if (!items.length) throw new Error("Add at least one item before saving the invoice.");
    if (!String(draftBillForm.customer_name || "").trim()) throw new Error("Enter a customer name before saving the invoice.");
    const total = getDraftBillTotals().total;
    const amountReceived = Math.min(total, Math.max(0, Number(draftBillForm.amount_received || 0)));
    const paymentStatus = amountReceived >= total && total > 0 ? "PAID" : amountReceived > 0 ? "PARTIAL" : "UNPAID";
    const isEditing = Boolean(editingBillId);
    const editId = editingBillId;
    const res = await api(isEditing ? `/api/bills/${editId}` : "/api/bills", {
      method: isEditing ? "PUT" : "POST",
      body: JSON.stringify({
        bill_type: billType,
        customer_id: draftBillForm.customer_id || null,
        customer_name: draftBillForm.customer_name,
        customer_phone: draftBillForm.customer_phone,
        customer_gstin: draftBillForm.customer_gstin,
        customer_state: draftBillForm.customer_state,
        customer_address: draftBillForm.customer_address,
        bill_date: draftBillForm.bill_date,
        due_date: draftBillForm.due_date,
        delivery_cost: parseFloat(draftBillForm.delivery_cost || 0),
        label_printing_cost: parseFloat(draftBillForm.label_printing_cost || 0),
        discount_amount: parseFloat(draftBillForm.discount_amount || 0),
        amount_received: amountReceived,
        payment_status: paymentStatus,
        payment_mode: draftBillForm.payment_mode || "Cash",
        notes: draftBillForm.notes,
        items,
      }),
    });
    await loadAll();
    if (isEditing) {
      editingBillId = null;
      closeModal();
      state.billViewId = editId;
      state.tab = "bill_view";
      renderApp();
      toast(`Invoice ${res.bill_number} updated.`);
    } else if (saveAndNew) {
      openCreateBillModal(billType);
      toast(`Bill ${res.bill_number} created. Start the next invoice.`);
    } else {
      closeModal();
      toast(`Bill ${res.bill_number} created! Stock updated.`);
      renderApp();
    }
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Inventory ---------------- */
function renderInventory() {
  const rows = state.products
    .map(
      (p) => `
      <tr>
        <td><strong>${esc(p.sku)}</strong></td>
        <td>${esc(p.name)}<br><small style="color:#64748b">HSN: ${esc(p.hsn_code)} | ${esc(p.unit)}</small></td>
        <td class="num">${fmtINR(p.b2b_price)}</td>
        <td class="num">${fmtINR(p.b2c_price)}</td>
        <td class="num">${p.gst_rate}%</td>
        <td class="num">${p.stock_qty}</td>
        <td class="num">${p.reserved_qty}</td>
        <td class="num"><span class="badge ${p.available_qty <= p.low_stock_threshold ? "badge-low" : "badge-paid"}">${p.available_qty}</span></td>
        <td><button class="btn btn-sm btn-outline" onclick="adjustStockPrompt(${p.id}, '${esc(p.sku)}')">+ / - Stock</button></td>
      </tr>`
    )
    .join("");

  const ledgerRows = (state.ledger || [])
    .slice(0, 25)
    .map(
      (l) => `<tr><td><small>${esc(l.created_at)}</small></td><td>${esc(l.sku)}</td><td><span class="badge badge-b2b">${esc(l.change_type)}</span></td><td class="num">${l.qty_delta}</td><td class="num">${l.reserved_delta}</td><td class="num">${l.balance_after}</td><td><small>${esc(l.note)}</small></td></tr>`
    )
    .join("");

  return `
    <div class="topbar">
      <h2>Inventory &amp; Stock</h2>
      <button class="btn btn-primary" onclick="openAddSkuModal(false)">+ Add New SKU</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Product</th><th class="num">B2B ₹</th><th class="num">B2C ₹</th><th class="num">GST</th><th class="num">Physical</th><th class="num">Reserved</th><th class="num">Available</th><th>Action</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Recent Stock Ledger (Audit Trail)</h3></div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Time</th><th>SKU</th><th>Type</th><th class="num">Stock Δ</th><th class="num">Reserved Δ</th><th class="num">Physical After</th><th>Note</th></tr></thead>
          <tbody>${ledgerRows}</tbody>
        </table>
      </div>
    </div>`;
}

async function adjustStockPrompt(pid, sku) {
  const val = prompt(`Add or subtract stock for ${sku} (e.g. 50 or -10):`, "50");
  if (!val) return;
  try {
    await api(`/api/products/${pid}/stock`, { method: "POST", body: JSON.stringify({ qty_delta: parseInt(val), note: "Manual inventory update" }) });
    toast("Stock updated!");
    await loadAll();
    const l = await api("/api/stock-ledger");
    state.ledger = l.ledger;
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

function openAddSkuModal(returnToBill = false, billType = "B2B") {
  openModal(
    "Add New Product / SKU",
    `<form onsubmit="submitNewSku(event, ${returnToBill}, '${billType}')">
       <div class="form-grid">
         <div class="field"><label>SKU *</label><input id="p-sku" required placeholder="e.g. VS-2L-12" /></div>
         <div class="field"><label>Product Name *</label><input id="p-name" required /></div>
         <div class="field"><label>Unit</label><input id="p-unit" value="Carton" /></div>
         <div class="field"><label>HSN Code</label><input id="p-hsn" value="22011010" /></div>
         <div class="field"><label>B2B Price (₹)</label><input id="p-b2b" type="number" step="0.01" required /></div>
         <div class="field"><label>B2C Price (₹)</label><input id="p-b2c" type="number" step="0.01" required /></div>
         <div class="field"><label>GST %</label><input id="p-gst" type="number" step="0.01" value="18" /></div>
         <div class="field"><label>Delivery Cost / Unit (₹)</label><input id="p-deliv" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>Opening Stock Qty</label><input id="p-qty" type="number" value="0" /></div>
       </div>
       <button class="btn btn-primary" type="submit">Save SKU</button>
     </form>`
  );
}

async function submitNewSku(e, returnToBill, billType) {
  e.preventDefault();
  try {
    const res = await api("/api/products", {
      method: "POST",
      body: JSON.stringify({
        sku: document.getElementById("p-sku").value,
        name: document.getElementById("p-name").value,
        unit: document.getElementById("p-unit").value,
        hsn_code: document.getElementById("p-hsn").value,
        b2b_price: parseFloat(document.getElementById("p-b2b").value),
        b2c_price: parseFloat(document.getElementById("p-b2c").value),
        gst_rate: parseFloat(document.getElementById("p-gst").value),
        delivery_cost: parseFloat(document.getElementById("p-deliv").value),
        stock_qty: parseInt(document.getElementById("p-qty").value || 0),
      }),
    });
    toast("New SKU added!");
    await loadAll();
    if (returnToBill) {
      draftBillItems.push({ product_id: res.id, qty: 1 });
      renderCreateBillModal(billType);
    } else {
      closeModal();
      renderApp();
    }
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Admin Orders ---------------- */
function renderAdminOrders() {
  const rows = state.orders
    .map((o) => {
      const itemsStr = (o.items || []).map((i) => `${esc(i.sku)} × ${i.qty}`).join(", ");
      return `
        <tr>
          <td><strong>${esc(o.order_number)}</strong><br><small>${esc(o.created_at)}</small></td>
          <td>${esc(o.client_company || o.client_name)}<br><small>${esc(o.client_phone)}</small></td>
          <td>${itemsStr}</td>
          <td class="num"><strong>${fmtINR(o.grand_total)}</strong></td>
          <td><span class="badge ${o.status === "ACCEPTED" ? "badge-accepted" : o.status === "PENDING" ? "badge-pending" : "badge-rejected"}">${esc(o.status)}</span></td>
          <td>
            ${o.status === "PENDING"
              ? `<button class="btn btn-sm btn-success" onclick="acceptOrder(${o.id})">Accept &amp; Bill</button>
                 <button class="btn btn-sm btn-danger" onclick="rejectOrder(${o.id})">Reject</button>`
              : o.bill_public_token
                ? `<button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/bill/${esc(o.bill_public_token)}'">View ${esc(o.bill_number)}</button>`
                : "-"}
          </td>
        </tr>`;
    })
    .join("");
  return `
    <div class="topbar"><h2>Client Orders (Reserved Stock Queue)</h2></div>
    <div class="card">
      <p style="font-size:13px;color:#475569;margin-top:0;">Stock is automatically <strong>reserved</strong> when a client places an order. Accepting deducts main stock and generates a B2B invoice; rejecting releases the reservation.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Order #</th><th>Client</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No client orders yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

async function acceptOrder(oid) {
  try {
    const res = await api(`/api/orders/${oid}/accept`, { method: "POST" });
    toast(`Order accepted! Bill ${res.bill_number} generated.`);
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

async function rejectOrder(oid) {
  try {
    await api(`/api/orders/${oid}/reject`, { method: "POST" });
    toast("Order rejected & reserved stock released.");
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Quotations ---------------- */
function renderQuotations() {
  const rows = state.quotations
    .map(
      (q) => `
      <tr>
        <td><strong>${esc(q.quote_number)}</strong><br><small>${esc(q.quote_date)}</small></td>
        <td>${esc(q.customer_company || q.customer_name)}<br><small>${esc(q.customer_phone)}</small></td>
        <td><span class="badge ${q.quote_type === "B2B" ? "badge-b2b" : "badge-b2c"}">${esc(q.quote_type)}</span></td>
        <td class="num"><strong>${fmtINR(q.grand_total)}</strong></td>
        <td><span class="badge badge-sent">${esc(q.status)}</span></td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/quote/${esc(q.public_token)}'">View/Print</button>
          <button class="btn btn-sm btn-outline" onclick="copyLink('quote','${esc(q.public_token)}')">Copy Link</button>
          ${q.status !== "CONVERTED" ? `<button class="btn btn-sm btn-primary" onclick="convertQuote(${q.id})">Convert to Bill</button>` : ""}
        </td>
      </tr>`
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Custom Quotations (Registered &amp; Walk-in)</h2>
      <button class="btn btn-primary" onclick="openCreateQuoteModal()">+ New Quotation</button>
    </div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Quote #</th><th>Customer</th><th>Type</th><th class="num">Total</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No quotations yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

function openCreateQuoteModal() {
  const prodOpts = state.products.map((p) => `<option value="${p.id}">${esc(p.sku)} — ${esc(p.name)} (₹${p.b2b_price})</option>`).join("");
  openModal(
    "Create Custom Quotation (Any Customer)",
    `<form onsubmit="submitQuote(event)">
       <div class="form-grid">
         <div class="field"><label>Customer Name *</label><input id="q-cname" required /></div>
         <div class="field"><label>Company (Optional)</label><input id="q-comp" /></div>
         <div class="field"><label>Phone</label><input id="q-phone" /></div>
         <div class="field"><label>GSTIN (Optional)</label><input id="q-gstin" /></div>
         <div class="field"><label>Type</label><select id="q-type"><option value="B2B">B2B</option><option value="B2C">B2C</option></select></div>
         <div class="field"><label>Valid Until</label><input id="q-valid" type="date" /></div>
       </div>
       <div class="form-grid">
         <div class="field"><label>Product</label><select id="q-prod">${prodOpts}</select></div>
         <div class="field"><label>Qty</label><input id="q-qty" type="number" min="1" value="10" /></div>
         <div class="field"><label>Custom Unit Price (₹, optional)</label><input id="q-price" type="number" step="0.01" placeholder="Uses catalog price if blank" /></div>
       </div>
       <div class="form-grid">
         <div class="field"><label>Delivery Cost (₹)</label><input id="q-deliv" type="number" step="0.01" value="0" /></div>
         <div class="field"><label>One-Time Label Printing Cost (₹)</label><input id="q-label" type="number" step="0.01" value="0" /></div>
       </div>
       <div class="field"><label>Notes</label><input id="q-notes" placeholder="Payment terms, delivery schedule, etc." /></div>
       <button class="btn btn-primary" type="submit">Create &amp; Share Quotation</button>
     </form>`
  );
}

async function submitQuote(e) {
  e.preventDefault();
  try {
    const pid = document.getElementById("q-prod").value;
    const p = state.products.find((x) => String(x.id) === String(pid));
    const customPrice = document.getElementById("q-price").value;
    const uPrice = customPrice ? parseFloat(customPrice) : p.b2b_price;
    const res = await api("/api/quotations", {
      method: "POST",
      body: JSON.stringify({
        customer_name: document.getElementById("q-cname").value,
        customer_company: document.getElementById("q-comp").value,
        customer_phone: document.getElementById("q-phone").value,
        customer_gstin: document.getElementById("q-gstin").value,
        quote_type: document.getElementById("q-type").value,
        valid_until: document.getElementById("q-valid").value,
        delivery_cost: parseFloat(document.getElementById("q-deliv").value || 0),
        label_printing_cost: parseFloat(document.getElementById("q-label").value || 0),
        notes: document.getElementById("q-notes").value,
        items: [{ product_id: p.id, sku: p.sku, item_name: p.name, unit: p.unit, qty: parseInt(document.getElementById("q-qty").value || 1), unit_price: uPrice, gst_rate: p.gst_rate }],
      }),
    });
    closeModal();
    toast(`Quotation ${res.quote_number} created!`);
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

async function convertQuote(qid) {
  try {
    const res = await api(`/api/quotations/${qid}/convert`, { method: "POST" });
    toast(`Converted to Bill ${res.bill_number}!`);
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Manufacturer Label Printing Costs ---------------- */
function renderMfgCosts() {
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

function openMfgCostModal() {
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

async function submitMfgCost(e) {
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
    await loadAll();
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

/* ---------------- Reports ---------------- */
async function fetchReport(period, start = "", end = "") {
  const qs = new URLSearchParams({ period });
  if (start && end) { qs.set("start_date", start); qs.set("end_date", end); }
  state.report = await api(`/api/reports?${qs.toString()}`);
  renderApp();
}

function renderReports() {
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
      <div class="kpi-card"><div class="label">B2B (${s.b2b_count || 0} bills)</div><div class="value">${fmtINR(s.b2b_revenue)}</div></div>
      <div class="kpi-card"><div class="label">B2C (${s.b2c_count || 0} bills)</div><div class="value">${fmtINR(s.b2c_revenue)}</div></div>
      <div class="kpi-card"><div class="label">GST Collected</div><div class="value">${fmtINR(s.gst_collected)}</div></div>
    </div>
    <div class="card">
      <div class="card-header"><h3>Stock Movement Summary</h3></div>
      <div class="table-wrap"><table><thead><tr><th>SKU</th><th>Product</th><th>Movement</th><th class="num">Total Qty</th></tr></thead><tbody>${stockRows || `<tr><td colspan="4" style="color:#64748b;">No stock movements in this period.</td></tr>`}</tbody></table></div>
    </div>`;
}

async function downloadReportCSV() {
  const r = state.report;
  const qs = new URLSearchParams({ period: r.period, start_date: r.start_date, end_date: r.end_date, export: "csv" });
  const res = await fetch(`/api/reports?${qs}`, { headers: { Authorization: `Bearer ${state.token}` } });
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `vanyabill_report_${r.start_date}_to_${r.end_date}.csv`;
  a.click();
}

/* ---------------- Customers & Client Logins ---------------- */
function getPartyRegister() {
  const parties = new Map();
  const normalize = (value) => String(value || "").trim().toLocaleLowerCase();
  const aliases = new Map();
  const ensure = (key, name) => {
    if (!parties.has(key)) parties.set(key, { key, name: name || "Unnamed party", customer: null, client: null, bills: [] });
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
  return [...parties.values()].map((party, index) => {
    const outstanding = party.bills.reduce((sum, bill) => sum + billOutstandingAmount(bill), 0);
    const collectible = party.bills.reduce((sum, bill) => sum + (bill.delivery_status === "DELIVERED" ? billOutstandingAmount(bill) : 0), 0);
    const lastBill = party.bills.slice().sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || Number(b.id) - Number(a.id))[0];
    return { ...party, index, outstanding, collectible, lastBill, type: party.customer?.customer_type || (party.client || party.bills.some((bill) => bill.bill_type === "B2B") ? "B2B" : "B2C") };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

function openPartyWorkspace(encodedKey) {
  state.partySelectedKey = decodeURIComponent(encodedKey);
  state.partyDetailTab = "transactions";
  renderApp();
}

function createInvoiceForParty(encodedKey) {
  const party = getPartyRegister().find((entry) => entry.key === decodeURIComponent(encodedKey));
  if (!party) return createInvoiceDirect();
  const source = party.customer || party.client || {};
  const billType = party.type === "B2C" ? "B2C" : "B2B";
  openCreateBillModal(billType);
  draftBillForm.customer_id = party.customer?.id ? String(party.customer.id) : "";
  draftBillForm.customer_name = party.name;
  draftBillForm.customer_phone = source.phone || party.lastBill?.customer_phone || "";
  draftBillForm.customer_gstin = source.gstin || party.lastBill?.customer_gstin || "";
  draftBillForm.customer_address = source.address || party.lastBill?.customer_address || "";
  draftBillForm.customer_state = source.state || party.lastBill?.customer_state || state.settings.business_state || "Haryana";
  renderCreateBillModal(billType);
}

function setPartyDetailTab(tab) {
  state.partyDetailTab = tab;
  renderApp();
}

function renderPartyWorkspace(parties, party) {
  const query = state.partySearch.trim().toLocaleLowerCase();
  const filtered = parties.filter((item) => {
    const matchesSearch = !query || [item.name, item.customer?.phone, item.client?.phone, item.customer?.gstin, item.client?.gstin].join(" ").toLocaleLowerCase().includes(query);
    const matchesType = state.partyFilter === "ALL" || (state.partyFilter === "TO_COLLECT" ? item.collectible > 0 : false);
    return matchesSearch && matchesType;
  });
  const listRows = filtered.map((item) => `
    <button class="party-list-row ${item.key === party.key ? "active" : ""}" onclick="openPartyWorkspace('${encodeURIComponent(item.key)}')">
      <span><strong>${esc(item.name)}</strong><small>${esc(item.type)}${item.lastBill ? ` · ${esc(item.lastBill.bill_number)}` : " · No invoices yet"}</small></span>
      <strong>${fmtINR(item.outstanding)}</strong>
    </button>`).join("");
  const tabs = [["transactions", "Transactions"], ["profile", "Profile"], ["ledger", "Ledger"], ["items", "Item Wise Report"]];
  let detail = "";
  if (state.partyDetailTab === "profile") {
    const source = party.customer || party.client || {};
    detail = `<div class="party-profile-grid">
      <div><small>PARTY TYPE</small><strong>${esc(party.type)}</strong></div>
      <div><small>PHONE</small><strong>${esc(source.phone || "—")}</strong></div>
      <div><small>EMAIL</small><strong>${esc(source.email || "—")}</strong></div>
      <div><small>GSTIN</small><strong>${esc(source.gstin || "Non-GSTIN")}</strong></div>
      <div class="party-profile-wide"><small>ADDRESS</small><strong>${esc(source.address || "—")}</strong></div>
      ${party.client ? `<div><small>PORTAL LOGIN</small><strong>${esc(party.client.username)} · ${party.client.is_active ? "Active" : "Inactive"}</strong></div>` : `<div><small>PORTAL LOGIN</small><strong>No client login linked</strong></div>`}
    </div>`;
  } else if (state.partyDetailTab === "items") {
    const itemTotals = new Map();
    party.bills.forEach((bill) => (bill.items || []).forEach((item) => {
      const key = `${item.sku || ""}|${item.item_name || "Item"}`;
      const current = itemTotals.get(key) || { name: item.item_name || "Item", sku: item.sku || "—", qty: 0, total: 0 };
      current.qty += Number(item.qty || 0);
      current.total += Number(item.line_total || 0);
      itemTotals.set(key, current);
    }));
    const rows = [...itemTotals.values()].map((item) => `<tr><td><strong>${esc(item.name)}</strong><br><small class="muted">${esc(item.sku)}</small></td><td>${item.qty}</td><td class="num">${fmtINR(item.total)}</td></tr>`).join("");
    detail = `<div class="table-wrap"><table><thead><tr><th>Item</th><th>Qty Sold</th><th class="num">Sales Value</th></tr></thead><tbody>${rows || `<tr><td colspan="3" class="party-empty">No item transactions for this party.</td></tr>`}</tbody></table></div>`;
  } else {
    const sortedBills = party.bills.slice().sort((a, b) => String(b.bill_date).localeCompare(String(a.bill_date)) || Number(b.id) - Number(a.id));
    const rows = sortedBills.map((bill) => `<tr><td>${esc(formatBillDate(bill.bill_date))}</td><td><button class="party-invoice-link" onclick="openBillDetail(${bill.id})">${esc(bill.bill_number)}</button></td><td><span class="badge ${bill.payment_status === "PAID" ? "badge-paid" : bill.payment_status === "PARTIAL" ? "badge-partial" : "badge-unpaid"}">${bill.payment_status === "PARTIAL" ? "Partially Paid" : bill.payment_status}</span></td><td>${bill.delivery_status === "DELIVERED" ? "Delivered" : "Delivery pending"}</td><td class="num">${fmtINR(bill.grand_total)}</td><td class="num">${fmtINR(Number(bill.amount_received || 0))}</td><td class="num">${fmtINR(billOutstandingAmount(bill))}</td></tr>`).join("");
    if (state.partyDetailTab === "ledger") {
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
      detail = `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Invoice Number</th><th>Payment</th><th>Delivery</th><th class="num">Amount</th><th class="num">Received</th><th class="num">Balance Due</th></tr></thead><tbody>${rows || `<tr><td colspan="7" class="party-empty">No transactions for this party yet.</td></tr>`}</tbody></table></div>`;
    }
  }
  return `<div class="party-workspace">
    <aside class="party-workspace-list"><div class="party-workspace-list-head"><button class="btn btn-sm btn-outline" onclick="state.partySelectedKey='';renderApp()">← All Parties</button><input type="search" placeholder="Search parties" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></div><div class="party-workspace-list-scroll">${listRows || `<div class="party-empty">No parties match this search.</div>`}</div></aside>
    <section class="party-workspace-detail"><div class="party-detail-heading"><div><small>PARTY DETAILS</small><h2>${esc(party.name)}</h2><span>${esc(party.customer?.phone || party.client?.phone || "No phone number")}</span></div><div class="party-detail-actions"><div class="party-balance-chip"><small>OUTSTANDING</small><strong>${fmtINR(party.outstanding)}</strong></div><button class="btn btn-primary" onclick="createInvoiceForParty('${encodeURIComponent(party.key)}')">Create Sales Invoice</button></div></div>
      <div class="party-detail-tabs">${tabs.map(([key, label]) => `<button class="${state.partyDetailTab === key ? "active" : ""}" onclick="setPartyDetailTab('${key}')">${label}</button>`).join("")}</div>${detail}</section>
    </div>`;
}

function renderCustomers() {
  const parties = getPartyRegister();
  const selected = parties.find((party) => party.key === state.partySelectedKey);
  if (selected) return renderPartyWorkspace(parties, selected);
  const query = state.partySearch.trim().toLocaleLowerCase();
  const filtered = parties.filter((party) => {
    const matchesSearch = !query || [party.name, party.customer?.phone, party.client?.phone, party.customer?.gstin, party.client?.gstin].join(" ").toLocaleLowerCase().includes(query);
    const matchesFilter = state.partyFilter === "ALL" || (state.partyFilter === "TO_COLLECT" ? party.collectible > 0 : false);
    return matchesSearch && matchesFilter;
  });
  const collectTotal = parties.reduce((sum, party) => sum + party.collectible, 0);
  const rows = filtered.map((party) => `<tr class="party-row" onclick="openPartyWorkspace('${encodeURIComponent(party.key)}')"><td><strong>${esc(party.name)}</strong>${party.client ? `<br><small class="muted">Client portal enabled</small>` : ""}</td><td>${esc(party.customer?.customer_type || party.type)}</td><td>${esc(party.customer?.phone || party.client?.phone || "—")}</td><td>${party.client ? "Portal" : "Customer"}</td><td class="num">${fmtINR(party.outstanding)}</td></tr>`).join("");
  const clientRows = state.clients.map((client) => `<tr><td><code>${esc(client.username)}</code></td><td><strong>${esc(client.company_name || client.full_name)}</strong></td><td>${esc(client.phone)}</td><td>${esc(client.gstin || "—")}</td><td>${client.is_active ? "Active" : "Inactive"}</td></tr>`).join("");
  return `<div class="topbar"><h2>Parties</h2><div style="display:flex;gap:8px;"><button class="btn btn-outline" onclick="openAddClientLoginModal()">Client Portal Logins</button><button class="btn btn-primary" onclick="openAddCustomerModal()">+ Create Party</button></div></div>
    <div class="party-summary-tabs"><button class="${state.partyFilter === "ALL" ? "active" : ""}" onclick="state.partyFilter='ALL';renderApp()"><span>All Parties</span><strong>${parties.length}</strong></button><button class="${state.partyFilter === "TO_COLLECT" ? "active" : ""}" onclick="state.partyFilter='TO_COLLECT';renderApp()"><span>To Collect</span><strong>${fmtINR(collectTotal)}</strong></button><button class="${state.partyFilter === "TO_PAY" ? "active" : ""}" onclick="state.partyFilter='TO_PAY';renderApp()"><span>To Pay</span><strong>${fmtINR(0)}</strong></button></div>
    <div class="card party-register-card"><div class="party-register-tools"><label class="invoice-search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search party name, phone, GSTIN" value="${esc(state.partySearch)}" oninput="state.partySearch=this.value;renderApp()" /></label><button class="btn btn-outline" onclick="toast('Bulk party actions are planned for a later pass.')">Bulk Actions</button></div><div class="table-wrap"><table class="party-register-table"><thead><tr><th>Party Name</th><th>Category</th><th>Mobile Number</th><th>Party Type</th><th class="num">Balance</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="party-empty">No parties match this filter.</td></tr>`}</tbody></table></div></div>
    <details class="card party-portal-accounts"><summary>Client portal accounts (${state.clients.length})</summary><div class="table-wrap"><table><thead><tr><th>Username</th><th>Company / Name</th><th>Phone</th><th>GSTIN</th><th>Status</th></tr></thead><tbody>${clientRows || `<tr><td colspan="5" class="party-empty">No client portal accounts yet.</td></tr>`}</tbody></table></div></details>`;
}

function openAddCustomerModal() {
  openModal("Add Customer", `<form onsubmit="submitCustomer(event)"><div class="form-grid"><div class="field"><label>Name *</label><input id="cu-name" required /></div><div class="field"><label>Type</label><select id="cu-type"><option value="B2B">B2B</option><option value="B2C">B2C</option></select></div><div class="field"><label>Phone</label><input id="cu-phone" /></div><div class="field"><label>GSTIN (Optional)</label><input id="cu-gstin" /></div><div class="field"><label>Address</label><input id="cu-addr" /></div></div><button class="btn btn-primary" type="submit">Save Customer</button></form>`);
}

async function submitCustomer(e) {
  e.preventDefault();
  await api("/api/customers", { method: "POST", body: JSON.stringify({ name: document.getElementById("cu-name").value, customer_type: document.getElementById("cu-type").value, phone: document.getElementById("cu-phone").value, gstin: document.getElementById("cu-gstin").value, address: document.getElementById("cu-addr").value }) });
  closeModal(); toast("Customer saved!"); await loadAll(); renderApp();
}

function openAddClientLoginModal() {
  openModal("Create Client Portal Login", `<form onsubmit="submitClientLogin(event)"><div class="form-grid"><div class="field"><label>Username *</label><input id="cl-user" required /></div><div class="field"><label>Password *</label><input id="cl-pass" type="password" required /></div><div class="field"><label>Full Name *</label><input id="cl-name" required /></div><div class="field"><label>Company</label><input id="cl-comp" /></div><div class="field"><label>Phone</label><input id="cl-phone" /></div><div class="field"><label>GSTIN</label><input id="cl-gstin" /></div></div><button class="btn btn-primary" type="submit">Create Client Account</button></form>`);
}

async function submitClientLogin(e) {
  e.preventDefault();
  try {
    await api("/api/clients", { method: "POST", body: JSON.stringify({ username: document.getElementById("cl-user").value, password: document.getElementById("cl-pass").value, full_name: document.getElementById("cl-name").value, company_name: document.getElementById("cl-comp").value, phone: document.getElementById("cl-phone").value, gstin: document.getElementById("cl-gstin").value }) });
    closeModal(); toast("Client login created!"); await loadAll(); renderApp();
  } catch (err) { toast(err.message, true); }
}

/* ---------------- Settings ---------------- */
let pendingSignatureData = null;

function handleSignatureFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    pendingSignatureData = reader.result;
    const prev = document.getElementById("sig-preview");
    if (prev) prev.innerHTML = `<img src="${pendingSignatureData}" style="max-height:64px;" />`;
  };
  reader.readAsDataURL(file);
}

function renderSettings() {
  const s = state.settings;
  const sig = pendingSignatureData !== null ? pendingSignatureData : (s.signature_data || "");
  return `
    <div class="topbar">
      <div><h2>Business Settings</h2><small style="color:#64748b;">Edit Your Company Settings And Information</small></div>
    </div>
    <form onsubmit="saveSettings(event)">
      <div class="dash-split">
        <div class="card">
          <div class="field"><label>Business Name *</label><input id="s-bname" required value="${esc(s.business_name || "")}" /></div>
          <div class="form-grid">
            <div class="field"><label>Company Phone Number</label><input id="s-phone" value="${esc(s.business_phone || "")}" /></div>
            <div class="field"><label>Company E-Mail</label><input id="s-email" value="${esc(s.business_email || "")}" /></div>
          </div>
          <div class="field"><label>Billing Address</label><textarea id="s-addr" rows="2">${esc(s.business_address || "")}</textarea></div>
          <div class="form-grid">
            <div class="field"><label>State</label><input id="s-state" value="${esc(s.business_state || "Haryana")}" /></div>
            <div class="field"><label>Pincode</label><input id="s-pin" value="${esc(s.business_pincode || "")}" /></div>
            <div class="field"><label>City</label><input id="s-city" value="${esc(s.business_city || "")}" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label>Are you GST Registered?</label>
              <select id="s-gstreg"><option value="Yes" ${s.gst_registered !== "No" ? "selected" : ""}>Yes</option><option value="No" ${s.gst_registered === "No" ? "selected" : ""}>No</option></select>
            </div>
            <div class="field"><label>GSTIN</label><input id="s-gstin" value="${esc(s.business_gstin || "")}" /></div>
            <div class="field"><label>PAN Number</label><input id="s-pan" value="${esc(s.business_pan || "")}" /></div>
          </div>
          <div class="form-grid">
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-einv" ${s.enable_einvoicing === "1" ? "checked" : ""} /> Enable e-Invoicing</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tds" ${s.enable_tds === "1" ? "checked" : ""} /> Enable TDS</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tcs" ${s.enable_tcs === "1" ? "checked" : ""} /> Enable TCS</label>
          </div>
        </div>

        <div class="card">
          <div class="form-grid">
            <div class="field"><label>Business Type</label><input id="s-btype" value="${esc(s.business_type || "Distributor")}" /></div>
            <div class="field"><label>Industry Type</label><input id="s-ind" value="${esc(s.industry_type || "FMCG")}" /></div>
          </div>
          <div class="field"><label>Business Registration Type</label><input id="s-reg" value="${esc(s.registration_type || "Sole Proprietorship")}" /></div>
          <div class="field"><label>Brand Name</label><input id="s-brand" value="${esc(s.brand_name || "VanyaSure")}" /></div>
          <div class="field" style="margin-top:10px;">
            <label>Signature (shown on invoices &amp; paper bills)</label>
            <div id="sig-preview" style="border:1.5px dashed #cbd5e1;border-radius:8px;padding:12px;min-height:80px;display:flex;align-items:center;justify-content:center;background:#f8fafc;">
              ${sig ? `<img src="${sig}" style="max-height:64px;" />` : `<span style="color:#94a3b8;font-size:12px;">No signature uploaded</span>`}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <input type="file" accept="image/*" onchange="handleSignatureFile(this)" />
              ${sig ? `<button type="button" class="btn btn-sm btn-danger" onclick="pendingSignatureData='';renderApp()">Remove</button>` : ""}
            </div>
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px;" type="submit">Save Changes</button>
        </div>
      </div>
    </form>`;
}

async function saveSettings(e) {
  e.preventDefault();
  const payload = {
    business_name: document.getElementById("s-bname").value,
    brand_name: document.getElementById("s-brand").value,
    business_phone: document.getElementById("s-phone").value,
    business_email: document.getElementById("s-email").value,
    business_address: document.getElementById("s-addr").value,
    business_state: document.getElementById("s-state").value,
    business_pincode: document.getElementById("s-pin").value,
    business_city: document.getElementById("s-city").value,
    gst_registered: document.getElementById("s-gstreg").value,
    business_gstin: document.getElementById("s-gstin").value,
    business_pan: document.getElementById("s-pan").value,
    business_type: document.getElementById("s-btype").value,
    industry_type: document.getElementById("s-ind").value,
    registration_type: document.getElementById("s-reg").value,
    enable_einvoicing: document.getElementById("s-einv").checked ? "1" : "0",
    enable_tds: document.getElementById("s-tds").checked ? "1" : "0",
    enable_tcs: document.getElementById("s-tcs").checked ? "1" : "0",
  };
  if (pendingSignatureData !== null) payload.signature_data = pendingSignatureData;
  await api("/api/settings", { method: "POST", body: JSON.stringify(payload) });
  pendingSignatureData = null;
  toast("Business Settings saved!");
  await loadAll();
  renderApp();
}

/* ---------------- Client Portal Views ---------------- */
function renderClientCatalog() {
  const rows = state.products
    .map(
      (p) => `
      <tr>
        <td><strong>${esc(p.sku)}</strong></td>
        <td><strong>${esc(p.name)}</strong><br><small style="color:#64748b">${esc(p.description)}</small></td>
        <td class="num"><span class="badge ${p.available_qty > 0 ? "badge-paid" : "badge-low"}">${p.available_qty} ${esc(p.unit)}</span></td>
        <td class="num">${fmtINR(p.b2b_price)}</td>
        <td class="num">${p.gst_rate}%</td>
        <td class="num">${fmtINR(p.delivery_cost)} / ${esc(p.unit)}</td>
        <td><input type="number" min="0" max="${p.available_qty}" value="${state.cart[p.id] || 0}" style="width:75px;" onchange="state.cart[${p.id}]=parseInt(this.value||0)" /></td>
      </tr>`
    )
    .join("");
  return `
    <div class="topbar">
      <h2>Available Catalog &amp; Quick Order</h2>
      <button class="btn btn-primary" onclick="placeClientOrder()">Place Order &amp; Reserve Stock</button>
    </div>
    <div class="card">
      <p style="margin-top:0;font-size:13px;color:#475569;">Placing an order immediately <strong>reserves</strong> your requested quantity so it cannot be sold to another buyer while we process it.</p>
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU</th><th>Product</th><th class="num">Available Stock</th><th class="num">Price</th><th class="num">GST</th><th class="num">Delivery</th><th>Order Qty</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

async function placeClientOrder() {
  const items = Object.entries(state.cart)
    .filter(([, qty]) => qty > 0)
    .map(([pid, qty]) => ({ product_id: parseInt(pid), qty }));
  if (!items.length) { toast("Enter quantity for at least one item", true); return; }
  try {
    const res = await api("/api/orders", { method: "POST", body: JSON.stringify({ items }) });
    state.cart = {};
    toast(`Order ${res.order_number} placed & stock reserved! Delivery OTP: ${res.delivery_otp}`);
    await loadAll();
    state.tab = "client_orders";
    renderApp();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderClientOrders() {
  const rows = state.orders
    .map((o) => {
      const itemsStr = (o.items || []).map((i) => `${esc(i.sku)} × ${i.qty}`).join(", ");
      return `
        <tr>
          <td><strong>${esc(o.order_number)}</strong><br><small>${esc(o.created_at)}</small></td>
          <td>${itemsStr}</td>
          <td class="num"><strong>${fmtINR(o.grand_total)}</strong></td>
          <td><span class="badge ${o.status === "ACCEPTED" ? "badge-accepted" : o.status === "PENDING" ? "badge-pending" : "badge-rejected"}">${esc(o.status)}</span></td>
          <td><code>${esc(o.delivery_otp)}</code><br><small>${esc(o.delivery_status)}</small></td>
          <td>${o.bill_public_token ? `<button class="btn btn-sm btn-outline" onclick="window.location.hash='#/view/bill/${esc(o.bill_public_token)}'">View Bill</button>` : "-"}</td>
        </tr>`;
    })
    .join("");
  return `
    <div class="topbar"><h2>My Orders &amp; Delivery OTP</h2></div>
    <div class="card">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Order #</th><th>Items</th><th class="num">Total</th><th>Status</th><th>Delivery OTP</th><th>Bill</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="6" style="color:#64748b;">No orders placed yet.</td></tr>`}</tbody>
        </table>
      </div>
    </div>`;
}

/* ---------------- Bootstrap ---------------- */
async function init() {
  if (await renderPublicRoute()) return;
  if (state.token) {
    try {
      const me = await api("/api/auth/me");
      state.user = me.user;
      state.tab = state.user.role === "client" ? "client_catalog" : "dashboard";
      await loadAll();
      renderApp();
      return;
    } catch (_) {
      state.token = "";
      localStorage.removeItem("vb_token");
    }
  }
  renderLogin();
}

window.addEventListener("hashchange", init);
window.addEventListener("keydown", handleGlobalShortcut);
init();
