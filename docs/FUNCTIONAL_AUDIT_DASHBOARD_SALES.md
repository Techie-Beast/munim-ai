# Functional Specification Audit — Dashboard & Sales Suite (Phase 3A Blueprint)

> Captured via live functional walkthrough of the logged-in Plus Plan workspace on `https://mybillbook.in` (`2026-12-10`, Asia/Kolkata). All real party names, contact info, tax IDs, bank numbers, and real account balances are omitted.

---

## Part A — Dashboard (`/app/dashboard`)

1. **Workspace Switcher & Company Settings (`[data-showcase="switch-company"]`)**
   - Top-left card shows avatar/logo, Business Name, Phone Number, and settings gear icon.
   - Navigates to `Manage Business` (`/app/settings/company`) containing Business Profile, GST registration & GSTIN, e-Invoicing / TDS / TCS toggles, Business/Industry/Registration Type, Signature, Custom Business Details, Close Financial Year, Export to Tally, and **Create New Business** (multi-business switching).
2. **Top-Right Utility Bar & Complete Keyboard Shortcuts (`Alt`)**
   - 6 utility icons: Desktop App download, Announcements changelog, Refer a friend, Share a suggestion, WhatsApp support, Keyboard Shortcuts.
   - Complete shortcuts map:
     - `Alt`: Toggle Keyboard Shortcuts panel
     - `Alt + S`: Sales Invoice · `Alt + B`: POS Billing · `Alt + P`: Purchase Invoice · `Alt + I`: Payment In · `Alt + O`: Payment Out · `Alt + C`: Sales Return · `Alt + R`: Purchase Return · `Alt + Q`: Quotation · `Alt + E`: Expense · `Alt + Y`: Party · `Alt + M`: Item · `Alt + H`: Chat Support
3. **Business Overview & Privacy Eye Toggle**
   - Clicking Eye toggles **only** the 3 KPI card amounts (`To Collect`, `To Pay`, `Total Cash + Bank Balance`) to `₹ ******` (does **not** mask `Latest Transactions` or `Sales Report`).
   - Clicking cards navigates to:
     - `To Collect` -> Parties filtered to Receivable sorted by balance (`index_tab=collect`)
     - `To Pay` -> Parties filtered to Payable sorted by balance (`index_tab=pay`)
     - `Total Cash + Bank Balance` -> Cash & Bank (`/app/home/cash-bank`)
   - Refresh button re-fetches dashboard API metrics and updates `Last updated` timestamp (`DD MMM YYYY | HH:MM AM/PM`).
4. **Latest Transactions & Sales Report Chart**
   - `Latest Transactions`: top 5 recent vouchers (`DATE`, `TYPE`, `TXN NO`, `PARTY NAME`, `AMOUNT`); `See All Transactions` opens `/app/home/vouchers/all_transactions` (searchable register across all voucher types with `Last 365 Days` date filter).
   - `Sales Report`: `<canvas>` area/line chart with `Daily` (rolling 7 days, `Last 7 days sales` + `Invoices Made`) and `Weekly` (rolling 4 weeks, `Last 4 week sales` + `Invoices Made`) dropdown toggle. *(Note: Billeez additionally enhances Dashboard with Sales vs. Purchases & Expenses bar chart and Collected vs. To Collect donut chart.)*
5. **Scan & Record Bills (Mira AI) & Pending Actions**
   - Dashboard widget switches between `Create Sales` and `Create Purchase` modes, accepting `PDF, JPG, JPEG, PNG` up to `5 MB`. *(In Billeez, gated by per-business `gemini_api_key`, disabled + shown as Add-On selling card when missing.)*
   - Bottom-right `Pending Actions (N)` green floating pill appears only when async background tasks exist (`N > 0`), opening an upward job status popover with `Dismiss`.
6. **Split `+ Create Sales Invoice | ▾` Sidebar Action**
   - Primary click opens Create Sales Invoice directly; caret opens popover grouped into **General** (`Create Party` modal, `Create Item` modal), **Sales Transactions** (`Quotation`, `Payment In`, `Sales Return`, `Credit Note`, `Delivery Challan`, `Proforma Invoice`), and **Purchase Transactions** (`Purchase`, `Payment Out`, `Purchase Return`, `Debit Note`, `Purchase Orders`, `Create Expense`).

---

## Part B — Shared Sales Voucher Composer Engine

Applies across **Sales Invoice**, **Quotation**, **Sales Return**, **Credit Note**, **Delivery Challan**, and **Proforma Invoice**:

1. **Header & Validation Rules**
   - Controls: `Exit` (dirty guard dialog: `"Are you sure you want to leave this page? All unsaved changes will be lost!"` -> `Leave [SPACE]` / `Stay [ESC]`), `Edit Mode` / `Preview Mode` toggle, Quick Settings (`Invoice Details` prefix/seq/custom fields, `Party Details`, `Item Table Details`), `Save & New`, `Save`, Keyboard Shortcuts.
   - Blank state (no party selected): `Save` & `Save & New` are **disabled**.
   - Party selected with 0 items: buttons enable, clicking `Save` aborts with toast **`Please add atleast one item`**.
2. **Party, Shipping Address & Intra/Inter-State GST Auto-Switch**
   - Searchable party picker displays current party balance + To Collect / To Pay status + `+ Create Party`.
   - Selecting a party reveals `Place of Supply` state selector, `Change Shipping Address` (with Pincode -> City/State auto-fill & `+ Add New Shipping Address`), and `Previous Party Balance`.
   - **Tax Split Rule:** If `Place of Supply === Company State` -> **`CGST @ rate/2` + `SGST @ rate/2`**; if different state -> single **`IGST @ rate`**.
3. **Add Items Modal (`+ Add Item`) & `Scan Barcode`**
   - Searches across Item Name, Serial/Batch, HSN, SKU, Custom Fields, and Category filter; `Create New Item` shortcut inside modal.
   - Columns: `Item Name`, `Item Code`, `Stock`, `Sales Price` (clickable for inline `Change Price` override), `Purchase Price`, `+ Add` -> qty `- / input / +` stepper + unit.
   - Footer bar shows `Show N Item(s) Selected` toggle, selected total `₹` & qty, keyboard hints (`Enter`, `↑/↓`, `ESC`, `F7 Add to Bill`).
4. **Line-Item Grid & Bidirectional Formulas**
   - Columns: `No`, `Items` (+ description), `HSN`, `batch no.`, `exp. date`, `mfg date`, `Qty` (+ unit + `Free Qty`), `Price/Item (₹)`, `Discount` (`₹` & `%`), `Tax` (`None`, `Exempted`, `0%..40%`, `+ Cess`), `Amount (₹)`.
   - Inclusive price conversion: `Base Rate = InclusivePrice / (1 + GST%)`.
   - Editing `Disc %` <-> `Disc ₹` <-> `Amount` updates all 3 live; adding per-item discount while `Before Tax` invoice discount is active switches to `After Tax` with toast **`Discount mode switched to After Tax as items have discounts applied`**.
5. **Invoice-Level Discount (`Before Tax` vs `After Tax`), Additional Charges & Round Off**
   - **`Before Tax` Discount:** Appears above `Taxable Amount`, disables item-level discounts, distributes pro-rata across rows, and reduces `Taxable Amount` and GST.
   - **`After Tax` Discount:** Appears below `Taxable Amount`/GST, leaves tax base untouched, deducts from post-tax total.
   - **Additional Charges:** Label + Amount (`₹`) + Tax dropdown (`No Tax Applicable` vs taxable GST%). When taxable, charge adds to `Taxable Amount` and GST breakdown; when `No Tax Applicable`, adds post-tax only.
   - **Round Off:** Checked `Auto Round Off` computes `Math.round(total) - total`; unchecked reveals manual `+ Add` / `- Reduce` sign + `₹` input.
6. **Footer Settlement & Document Extras**
   - `Add Notes`, `Terms & Conditions`, `Add Bank Account` modal, `Add Payment QR` modal, `Signature` (`Remove`/`Change`).

---

## Part C — All 7 Sales Modules Detailed Behavior

| Module | Filter / Table Differences | Unique Create / Action Rules | Billeez Gap / Phase 3A Target |
|---|---|---|---|
| **1. Sales Invoices** (`/sales_invoice`) | KPI cards (`Total Sales`, `Paid`, `Unpaid`, `Cancelled`); Bulk bar swaps when rows checked (`N Invoices Selected`, `Print selected`, `Download selected`); Overflow (`Edit`, `Edit History`, `Duplicate`, `Issue Credit Note`, `Cancel Invoice`, `Delete`) | `Repeat this Invoice` recurring schedule preview; `Payment Terms` <-> `Due Date` sync (+7 days default); `+ Split Payment` (multi-mode rows, disables `Mark as fully paid`); Detail `Profit Details` modal (`Sales Excl. Charges - Total Cost - Tax Payable`); **Record Payment In** auto-couples `Payment In Discount` so `Amount Received = Pending - Discount` (`Balance = max(0, Pending - Received - Discount)`) | Add `Before/After Tax` discount, taxable Additional Charges, manual Round Off, `Split Payment`, `Record Payment In Discount`, `Profit Details`, `Print/Download` Copy selectors, `Repeat` schedule, selected bulk toolbar |
| **2. Quotation / Estimate** (`/quotation`) | Filter (`Show All` / `Show Open` [default] / `Show Closed`); Cols: `Date`, `Quotation Number`, `Party Name`, `Due In`, `Amount`, `Status` (`Open`, `Converted`, `Closed`) | Uses `Valid For (Days)` <-> `Validity Date` (default 30 days); omits `Repeat this Invoice` and omits `Amount Received` / `Mark as fully paid` / `Split Payment`; `Convert to Invoice` overflow action | Upgrade Billeez Quotations from single-SKU modal to full shared voucher composer + `Validity Date` + `Open/Converted/Closed` filter |
| **3. Payment In** (`/payment_in`) | Cols: `Date`, `Payment Number`, `Party Name`, `Total Amount Settled`, `Amount Received`, `Payment Mode`; Detail shows settled invoices sub-table | Controls disabled until Party selected; **Settle Invoices** table lists party's unpaid bills with checkbox, `Apply Discount`, red over-payment highlight; typing lump-sum `Amount Received` **auto-allocates FIFO** top-down across unpaid bills | Brand new Phase 3A module (`payments_in` + allocations table, FIFO settle UI, receipt PDF & detail page) |
| **4. Sales Return** (`/credit_note`) | Cols: `Date`, `Sales Return Number`, `Party Name`, `Invoice No`, `Amount`, `Status` (`Open`/`Closed`) | **Physical return** (restores inventory stock); `Link to Invoice` locks `Description`, `HSN`, `Price`, `Discount`, `Amount`, `+ Add Item`, `Charges`, `Round Off` — only `Qty` & row delete remain active; Unlink prompts confirmation and restores full editing | Brand new Phase 3A module (inventory return ledger `SALES_RETURN` + invoice-linked lock/unlink) |
| **5. Credit Note** (`/credit_memo`) | Cols: `Date`, `Credit Note Number`, `Party Name`, `Invoice No`, `Amount`, `Status` | **Financial/accounting credit memo** (independent sequence `Credit Note No.`); shares exact same `Link to Invoice` item-lock + proportional GST reversal rules | Brand new Phase 3A module (`credit_notes` + GST adjustment reporting) |
| **6. Delivery Challan** (`/delivery_challan`) | Filter (`Show All` / `Show Open Challans` [default] / `Show Closed`); Cols: `Date`, `Delivery Challan Number`, `Party Name`, `Amount`, `Status`; Action `Convert to Invoice` | Details limited to `Challan No.` + `Challan Date` (**no Payment Terms / Due Date**); no `Amount Received` / `Split Payment`; Preview renders `DELIVERY CHALLAN` | Brand new Phase 3A module (`delivery_challans` + Convert to Sales Invoice + Billeez delivery confirmation link) |
| **7. Proforma Invoice** (`/proforma`) | Filter (`Show All` / `Show Open Invoices` [default] / `Show Closed`); Cols: `Date`, `Proforma Invoice Number`, `Party Name`, `Due In`, `Amount`, `Status`; Action `Convert to Sales Invoice` | Has `Payment Terms` (default 30d / party terms) <-> `Expiry Date`; non-accounting/non-stock (`no Amount Received / Split Payment`); Preview renders `PROFORMA INVOICE` | Brand new Phase 3A module (`proforma_invoices` + Convert to Sales Invoice + public preview link) |
