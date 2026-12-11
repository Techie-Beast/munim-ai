# Billeez — AI Engineering Handoff & Architecture Guide

Last Updated: 2026-12-11 (Asia/Kolkata)
Active Branch: `codex/phase3b-core-modules`

> **Purpose:** This living document gives any AI assistant or developer the exact current state, file map, database schema, run/test commands, known bugs, and next tasks so work can continue seamlessly across tools.

---

## 1. Quick Start & Verification Commands

- **Start local server:** `./start_mac.sh` (runs `python3 app.py` on `http://127.0.0.1:8080`)
- **Run syntax checks:**
  - `python3 -m py_compile app.py vanyabill/*.py scripts/*.py tests/*.py`
  - `node --check static/js/state.js && node --check static/js/print.js && node --check static/js/main.js && node --check static/js/views/*.js`
- **Run tests:** `python3 -m unittest discover -s tests -v` (requires loopback socket permission; uses an isolated temp DB)
- **Local database:** `data/vanyabill.db` (SQLite WAL mode, git-ignored; pre-Step-1 backup at `data/backups/vanyabill_before_step1_20261209.db`)

---

## 2. Current Codebase Map

| File | Responsibility | Notes |
|---|---|---|
| `app.py` | Thin CLI entrypoint & compatibility exports | Re-exports `vanyabill.*` for `start_mac.sh`, `tests/`, `scripts/` |
| `vanyabill/db.py` | SQLite connection, schema, safe migrations, serial generators | Includes `stock_ledger` `CHECK` constraint migration & `next_invoice_number` |
| `vanyabill/auth.py` | PBKDF2 hashing, phone normalization, role presets (`admin`, `manager`, `biller`, `ca`, `accountant`, `client`), & `authorize`/`require_permission` | Supports Phone/Username login + per-user custom permissions |
| `vanyabill/pdf_extract.py` | Zero-dependency pure-Python PDF layout extractor (with `pdftotext` fallback) | Handles PDF 1.5 `/ObjStm` + `/ToUnicode` CMaps |
| `vanyabill/routes_sales.py` | `/api/bills`, `/api/bills/<id>/{duplicate,cancel,profit}`, `/api/quotations`, `/api/public/...` | Shared `compute_voucher_totals()` (`Before/After Tax` discount, taxable charges GST), Split Payments, Profit Details |
| `vanyabill/routes_sales_vouchers.py` | `/api/payments-in`, `/api/sales-returns`, `/api/credit-notes`, `/api/delivery-challans`, `/api/proforma-invoices`, `/api/public/vouchers/<token>` | Multi-bill FIFO settlement + reversal, Sales Return stock restoration, Credit Note linking, Challan/Proforma conversion |
| `vanyabill/routes_inventory.py` | `/api/products`, `/api/stock-ledger`, `/api/orders` | Product/Service CRUD, alternative units, batching, `Adjust Stock`, reservation & client orders |
| `vanyabill/routes_parties.py` | `/api/customers`, `/api/clients`, `/api/parties/<id>/portal-toggle`, `/api/users` | Extended Party fields (opening balance, credit limit/period, PAN, bank/UPI), Client Portal toggle, RBAC |
| `vanyabill/routes_purchases.py` | `/api/purchases`, `/api/payments-out`, `/api/expenses` | Shared-engine Purchases (`Before/After Tax`), FIFO `Payment Out` + reversal, itemized GST/ITC Expenses |
| `vanyabill/routes_purchase_vouchers.py` | `/api/purchase-returns`, `/api/debit-notes`, `/api/purchase-orders`, `/api/public/purchase-vouchers/<token>` | Linked `Purchase Return` stock deduction + delete reversal, `Debit Note`, `Purchase Order` (`+30d`) conversion |
| `vanyabill/routes_ai.py` | `/api/ai/scan-bill` | Gemini API (`gemini-2.5-flash`) PDF/photo extraction with local PDF fallback (5 MB limit) |
| `vanyabill/routes_sync.py` | `/api/sync/snapshot`, `/api/sync/push`, `/api/sync/logs` | Offline-first two-way sync, `MOB-xxx` number assignment, Mac-wins conflict log |
| `vanyabill/routes_reports.py` | `/api/reports`, `/api/dashboard`, `/api/manufacturer-costs`, `/api/settings` | Reports + Net GST ITC calculation + CSV export + settings |
| `vanyabill/server.py` | `VanyaBillHandler` HTTP server + static ES module MIME serving | Serves `static/` and dispatches GET/POST/PUT/DELETE `/api/*` |
| `start_tailscale.sh` | Tailscale MagicDNS HTTPS launcher | Serves VanyaBill over trusted `https://<mac>.ts.net` via `tailscale serve` |
| `static/manifest.json`, `static/sw.js`, `static/icon.svg` | Installable PWA shell & Service Worker | Network-first static caching for offline boot on iOS/Android |
| `static/js/offline_db.js`, `static/js/sync.js` | `IndexedDB` mirror, outbox queue, Sync Center modal & JSON bundle export/import | Offline field billing/purchases/expenses/parties + auto-sync on reconnect |
| `static/index.html` | SPA entry HTML loading `/js/main.js` as ES module | Clean shell |
| `static/js/state.js` | Shared reactive state, `api()`, `toast()`, `openModal()`, `copyLink()` | Central client helpers |
| `static/js/scan.js` | Shared Gemini AI + local PDF scan & catalog/party matching helper | Reused across Sales, Purchases, and Expenses |
| `static/js/print.js` | Printable tax invoice, paper slip, quotation, and imported PDF views | Includes paise-preserving `numberToIndianWords()` |
| `static/js/views/*.js` | Focused UI views (`dashboard`, `sales`, `sales_vouchers`, `purchases`, `purchase_vouchers`, `expenses`, `inventory`, `parties`, `reports`, `settings`, `client`) | Full Phase 3A (Dashboard+Sales) & Phase 3B (Parties/SharedLedger, Items, Purchases suite, GST Expenses) |
| `static/js/main.js` | App shell, navigation, auth, keyboard shortcuts, `window` bindings | Hides unbuilt stubs unless `show_roadmap_modules === "1"` |
| `scripts/import_mybillbook_sales.py` | Idempotent CSV importer for myBillBook sales summaries | Loaded 786 records into `imported_sales_summaries` |
| `scripts/import_mybillbook_invoice_pdfs.py` | PDF parser for all 6 myBillBook item table variants | Uses `vanyabill.pdf_extract` (no external binary required) |
| `scripts/backfill_masters_from_imports.py` | Idempotent master data extractor (`customers`, `products`) + demo cleanup | Populated 136 buyers & 33 products from the 786 PDFs |
| `tests/test_app.py` | End-to-end API workflow tests | Covers auth, orders, unified invoices, delivery OTP/paper, invoice edit, quotes, reports |

---

## 3. Current Database State (`data/vanyabill.db`)

- `bills`: **786** historical sales invoices promoted via `scripts/promote_imported_invoices.py` (`delivery_status = 'DELIVERED'`, `is_historical = 1`, with Billeez public links and `+7 days` fallback due dates)
- `bill_items`: **1,225** line items linked to promoted historical bills
- `imported_sales_summaries` & `imported_sales_invoice_details`: **786** archived source records
- `customers`: **136** unique buyers extracted from imported invoices
- `products`: **33** unique products extracted with HSN, unit, GST%, and latest selling price (`stock_qty = 0` ready for opening stock / purchases)
- `users`: default seeded accounts (`admin`, `client1`) + Admin-created multi-role staff (`manager`, `biller`, `ca`, `accountant`)

---

## 4. Completed in Step 1 (2026-12-09)

1. Built pure-Python PDF layout extractor (`vanyabill/pdf_extract.py`) and updated `scripts/import_mybillbook_invoice_pdfs.py` to handle all 6 myBillBook table formats (`TAX INVOICE` & `BILL OF SUPPLY`, with/without `HSN`, `DISC.`, `TAX`). Imported all **786/786** PDFs from `~/Downloads/downloaded-invoices` with 0 failures and 0 empty item rows.
2. Backfilled **136** unique customers and **33** unique products via `scripts/backfill_masters_from_imports.py --clear-demo` after backing up `data/vanyabill.db`.
3. Fixed `stock_ledger.change_type` `CHECK` constraint migration in `vanyabill/db.py` so `PUT /api/bills/<id>` invoice editing works cleanly.
4. Unified Sales Invoices onto a single configurable sequence (`invoice_prefix` = `VT/IN/26-27/`, `invoice_seq`), auto-marking `B2B` when `customer_gstin` is present (with manual toggle, defaulting to `B2C`), and unified primary Selling Price + optional Wholesale/B2B price.
5. Modularized backend (`vanyabill/*.py`) and frontend (`static/js/*.js`) and hid unbuilt sidebar stubs behind `show_roadmap_modules` in Settings.

---

## 5. Completed in Step 2 (2026-12-09)

1. Added `purchase_invoices`, `purchase_items`, `payments_out`, and `expenses` tables + sequence keys (`purchase_seq`, `payout_seq`, `expense_seq`) in `vanyabill/db.py`.
2. Implemented `vanyabill/routes_purchases.py` (stock-incrementing Purchase Invoices, transactional `PUT /api/purchases/<id>`, Payment Out balance settlement, and GST-capable categorized Expenses) and updated Dashboard `to_pay` + Reports Net GST ITC in `vanyabill/routes_reports.py`.
3. Implemented `vanyabill/routes_ai.py` (`POST /api/ai/scan-bill`) supporting Google Gemini REST API (`gemini-2.5-flash`) with user-configured `gemini_api_key` in Settings plus local PDF text fallback when offline.
4. Built `static/js/scan.js`, `static/js/views/purchases.js`, and `static/js/views/expenses.js`, wired Gemini Bill Scan into Sales, Purchases, and Expenses with mandatory review-before-save, and upgraded `static/js/views/parties.js` with Suppliers, `To Pay`, edit modal, and purchase history.

---

## 6. Completed in Step 3 (2026-12-10)

1. Added `sync_log` table in `vanyabill/db.py` and implemented `vanyabill/routes_sync.py` (`GET /api/sync/snapshot`, `POST /api/sync/push`, `GET /api/sync/logs`) with idempotent `client_op_id` deduplication, `MOB-xxx` temporary number reassignment, and Mac-wins stock conflict logging.
2. Added PWA assets (`static/manifest.json`, `static/icon.svg`, `static/sw.js`), `IndexedDB` local store (`static/js/offline_db.js`), and optimistic two-way sync engine (`static/js/sync.js`) supporting offline Sales Invoices, Purchases, Expenses, Parties, and Bill Payments, plus JSON bundle export/import fallback.
3. Added mobile navigation drawer & offline/sync status bar (`static/js/main.js`, `static/styles.css`) and Tailscale HTTPS launcher (`start_tailscale.sh`).

---

## 7. Completed in Step 4 (2026-12-10)

1. Expanded `GET /api/reports` (`vanyabill/routes_reports.py`) with `purchases_csv` / `expenses_csv` exports and historical imported sales period totals; rebuilt `static/js/views/reports.js` into 4 report tabs (`Sales & GST`, `Purchases & Expenses`, `Stock Summary`, `Party Outstanding`).
2. Added `POST /api/auth/change-password` (`vanyabill/server.py`) and an Account Security password-change card + Phone Sync guide link in `static/js/views/settings.js`.
3. Polished mobile/tablet responsiveness in `static/styles.css` (modal sizing, single-column mobile forms, touch table scrolling).
4. Verified all syntax checks, `tests/test_app.py`, and full live smoke test against `data/vanyabill.db`. Phase 1 Personal-Use Launch is ready!

---

## 8. Completed in Phase 2 (`codex/phase2-ux-rbac`, 2026-12-10)

1. **Multi-Role RBAC & Phone Number Login:** Added `manager`, `biller`, `ca`, `accountant` roles alongside `admin` and `client`, normalized phone-number/username login in `POST /api/auth/login`, per-user custom permissions (`permissions_json`), `Manage Users & Roles` UI in `Settings`, and removed quick demo credentials from Login UI.
2. **Gemini API Key Gating:** When `gemini_api_key` is empty, `POST /api/ai/scan-bill` returns `403`, scan controls are disabled in Sales/Purchases/Expenses, and Dashboard promotes **AI Smart Bill Scan** as an Add-On card.
3. **Promoted Historical Invoices:** Added idempotent `scripts/promote_imported_invoices.py`, promoting all 786 imported myBillBook invoices + 1,225 line items into first-class `bills`/`bill_items` rows (`delivery_status = 'DELIVERED'`, Billeez `public_token`), removing external `mybillbook.in` links and including all historical invoices in Dashboard `To Collect`, `Total Collected`, Charts, Reports, and `All Dates` filtering.
4. **Billeez Rebrand & myBillBook UX Parity:** Rebranded UI shell, PWA manifest, and Service Worker (`billeez-shell-v3`); applied exact Backdrop (`#f0f1f3`) + Windowed Boxes shell (floating `#0c1526` left nav with `#dbd8f5` split CTA, translucent accordion submenu box, `#1d2646` footer band, and `#ffffff` framed right workspace with `#4c3cce` primary CTA, `#f1f0fc` active filter cards, directional pastel KPI gradients, `#f7f7f7` table headers, and total counts across all views); added `default_due_days = 7` credit terms selector, searchable Party combobox, Auto Round Off, `Duplicate` & `Cancel Invoice` endpoints, inline **Client Portal** toggle in Parties, Business Overview privacy eye toggle + offline SVG charts (**Sales vs. Purchases & Expenses**, **Collection Health**), mobile item cards, and iPhone notch `env(safe-area-inset-top)` padding.
5. **Next / Phase 3 Parity Modules (documented in [REFERENCE_CLONE_PLAN.md](./REFERENCE_CLONE_PLAN.md)):** Remaining accounting modules (`Payment In`, `Sales Return`, `Credit Note`, `Delivery Challan`, `Proforma Invoice`, `SharedLedger`, `Purchase Return`, `Debit Note`, `Purchase Orders`, `Cash & Bank`, `Automated Bills`, `GSTR-1/3B`/`P&L`/`Balance Sheet`, `Invoice & Print Settings` themes, `POS Billing`) + Commercial Multi-Tenant Super Admin & Subscriptions ([FUTURE_REWRITE_ARCHITECTURE.md](./FUTURE_REWRITE_ARCHITECTURE.md)).

See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md), [`REFERENCE_CLONE_PLAN.md`](./REFERENCE_CLONE_PLAN.md), [`FUNCTIONAL_AUDIT_DASHBOARD_SALES.md`](./FUNCTIONAL_AUDIT_DASHBOARD_SALES.md), and [`FUTURE_REWRITE_ARCHITECTURE.md`](./FUTURE_REWRITE_ARCHITECTURE.md) for full details.

---

## 9. Completed in Phase 3A (`codex/phase3-dashboard-sales`, 2026-12-10)

1. **Dashboard Functional Parity & iPhone Viewport Fixes:** Fixed horizontal overflow causing a right-side white strip under the Dynamic Island (`.compact-mobile-table`, `min-width: 0` grid containment, `overflow-x: hidden`) and fixed the mobile slide-over sidebar drawer stopping before the bottom (`100dvh`, scoped safe-area insets). Added `Daily` / `Weekly` / `Monthly` trend series (`daily_sales_series`, `weekly_sales_series`), Parties-filtered KPI routing (`To Collect` -> `TO_COLLECT`, `To Pay` -> `TO_PAY`), and Overview-only Privacy Eye masking.
2. **Sales Invoices & Quotations Parity:** Added `Before Tax` vs `After Tax` invoice discount pro-rating, per-item `Disc %`, editable item GST%, taxable Additional Charges GST, Manual `+ Add`/`- Reduce` Round Off, `+ Split Payment` multi-mode rows, `Repeat this Invoice` schedule config, blank-party Save guard, `Profit Details` modal (`GET /api/bills/<id>/profit`), `Issue Credit Note` CTA, Copy selector (`Original`/`Duplicate`/`Triplicate`), Bulk Selection Bar + Bulk Print Selected, `Payment In Discount` auto-coupling, and multi-item Quotations (`OPEN`/`CONVERTED`/`CLOSED`, `Validity Days`).
3. **5 New Sales Modules (`vanyabill/routes_sales_vouchers.py`, `static/js/views/sales_vouchers.js`):**
   - **Payment In:** Party-locked receipt composer, FIFO lump-sum auto-allocation across unpaid invoices, per-invoice settle & discount validation (`.settle-over`), receipt modal, and deletion reversal.
   - **Sales Return & Credit Note:** `Link to Sales Invoice` item-locking + unlink confirmation, stock restoration/reversal (`SALES_RETURN` ledger type), public Billeez print links (`#/view/voucher/<token>`).
   - **Delivery Challan & Proforma Invoice:** Standalone composers + `Convert to Sales Invoice` conversion (`POST .../<id>/convert`) and Print (`renderPrintableSalesVoucherHTML`).
4. **Tests & Cache:** Bumped Service Worker cache to `billeez-shell-v4`, expanded `tests/test_app.py` (`test_phase3a_sales_suite_and_dashboard`), and verified all syntax checks, unit tests (`2/2 OK`), and SQLite migration on a copy of `data/vanyabill.db`. Next: user verification on Mac/iPhone, followed by functional audit & implementation of `Parties`, `Items`, `Purchases`, `Cash & Bank`, `Reports`, `POS`, and `Settings`.

---

## 10. Completed Audits & Phase 3B (`codex/phase3b-core-modules`, 2026-12-11)

1. **Completed Remaining Functional Audits:** Audited and documented all remaining modules on `https://mybillbook.in` across [`FUNCTIONAL_AUDIT_PARTIES_ITEMS_PURCHASES_EXPENSES.md`](./FUNCTIONAL_AUDIT_PARTIES_ITEMS_PURCHASES_EXPENSES.md) and [`FUNCTIONAL_AUDIT_REMAINING_MODULES.md`](./FUNCTIONAL_AUDIT_REMAINING_MODULES.md) (`Cash & Bank`, `Automated Bills`, `E-Invoicing`, `Reports`, `POS Billing`, `Settings`).
2. **Parties & SharedLedger Parity (`vanyabill/routes_parties.py`, `static/js/views/parties.js`):** Added 4-tab `Create/Edit Party` modal (`Basic Details *`, `Address`, `Credit Settings`, `Contact & Bank` with account confirmation match, Opening Balance To Collect/Pay, PAN, Pincode/City, Category filter, Delete guard), upgraded `Profile` & `Item Wise Report` (Sales + Purchase), and added read-only `SharedLedger` split view.
3. **Items & Stock Adjustment Parity (`vanyabill/routes_inventory.py`, `static/js/views/inventory.js`):** Added KPI cards (`Stock Value`, `Low Stock` toggle, `Expiring in 30d`), Category/Search filters, Item Split Workspace (`Item Details`, `Stock Details`, `Party Wise Report`), 3-tab `Product` / `Service` composer (Alternative Unit conversion, With/Without Tax flags, Purchase Price, Batching/Expiry), and `Adjust Stock` dialog with live `Stock Calculation` preview.
4. **Purchases Suite & Expenses Parity (`vanyabill/routes_purchases.py`, `vanyabill/routes_purchase_vouchers.py`, `purchases.js`, `purchase_vouchers.js`, `expenses.js`):** Upgraded Purchase Invoices (`Before/After Tax` discount, Batch No., Disc %, Payment Terms, Round Off), built party-locked FIFO `Payment Out` + reversal, built `Purchase Return` (stock deduction + delete restoration), `Debit Note`, and `Purchase Order` (`+30d` Valid Till + `Convert to Purchase`), and upgraded `Expenses` with itemized rows, `Expense With GST` toggle, `Place of Supply`, `ITC Applicable` (`ELIGIBLE`/`INELIGIBLE`/`INELIGIBLE_OTHERS`), and Edit support. Passed `3/3` end-to-end tests + `MIGRATION_3B_OK 29` tables.
5. **Payment/Chart/Alert Fixes & Cross-Device UI Polish (`billeez-shell-v9`):** Synced invoice `Record Payment` receipts into `payments_in`, Invoice Detail Receipts, and Party Transactions/Ledger (`backfill_missing_payments_in` auto-syncs prior payments like `VT/IN/25-26/00220` ₹1,500.03); made Dashboard `Daily`/`Weekly`/`Monthly` charts interactive + Low Stock Alerts clickable into Inventory; fixed JS console `ReferenceError`s (`triggerRender`, `renderExpenseItemRows`, `lowOnly`, live-bound `resetDraftObject` for `Auto Round Off` & `mark_fully_paid`); merged Sales Bill To into one searchable combobox, enforced mandatory B2B GSTIN (UI+API), fixed Tax Invoice Preview Mode (`renderPrintableBillHTML`), aligned summary inputs, preserved editor scroll position, enabled client-only portal toggle (`Apex Hospitality Pvt Ltd`), unified Receivable/Payable chips, removed duplicate `.topbar` Create buttons across all 15 modules, added full Date/Type/Status/Search filters to Party Details (`Transactions`/`Ledger`/`Item Wise Report`), `SharedLedger`, Inventory (`Low Stock`/`Expiring`/`Stock Details`/`Party Wise Report`), and all voucher registers.
6. **Next Phase (Phase 3C):** Completed on `codex/phase3c-finance-reports-pos`.

---

## 11. Completed Phase 3C (`codex/phase3c-finance-reports-pos`, 2026-12-11)

1. **Cash & Bank (`vanyabill/routes_finance.py`, `static/js/views/cash_bank.js`, `vanyabill/db.py`):** Added `bank_accounts` (`Cash in Hand`, `Primary HDFC Bank`, `Add Bank Account Details` flow) and `bank_transactions` combining real-time Payments In, Payments Out, Expenses, `Adjust Balance` (`+ Add / - Reduce Money` with live New Balance preview), `Contra Transfer` (with same-account guard), and Unlinked Transactions filterable by Date Range, Type, and Search + live Dashboard 3rd card link.
2. **Automated Bills (`vanyabill/routes_finance.py`, `static/js/views/automated_bills.js`):** Added `automated_bills` recurring schedule engine (`Days`/`Weeks`/`Months`/`Years`, payment terms, item templates), Search/Status/Next Run filters, Pause/Resume toggle, and one-click `Generate Now` creating live `VT/IN/...` invoices inside `create_bill_in_tx`.
3. **Full Reports Suite (`vanyabill/routes_reports.py`, `static/js/views/reports.js`):** Added Search + `Filter By` pills and 12 reports: `Sales Summary`, `GSTR-1` (Sales, Credit/Debit Notes, `GST Portal View` summary sections 4A/B B2B / 7 B2C / 9B Notes / 12 HSN, `GSTR-1 JSON` & CSV export), `GSTR-2`, `GSTR-3B`, `HSN Wise Sales`, `Profit & Loss`, `Balance Sheet`, `Daybook` (Type filter + Search), `Bill Wise Profit`, `Purchases & Expenses`, `Stock Summary`, and `Party Wise Outstanding` (`All` / `To Collect` / `To Pay`).
4. **POS Counter Billing (`static/js/views/pos.js`):** Multi-screen Hold Queue (`+ Hold & New Tab`), Category/barcode Search filter, catalog quick-add, inline Qty/Rate/Disc%, `Before/After Tax` discount, `Save Bill` / `Save & Print`, `[Alt+K]` shortcut, and `POS Settings` (`A4`, `Thermal 2"`, `Thermal 3"`).
5. **Settings & Audit Logs (`static/js/views/settings.js`, `static/js/print.js`):** Added live `Invoice & Print Settings` wired into `renderPrintableBillHTML`, `Reminders & CA Sharing`, and `Manage Users -> Activities Performed` (`audit_logs`) with Date & Search filters.
6. **Non-Blocking Low/Negative Stock & Inline Restock (`routes_sales.py`, `routes_inventory.py`, `sales.js`, `pos.js`):** Sales Invoice creation/editing, Automated Bill generation, and POS billing no longer block on 0/low/negative stock (physical `stock_qty` deducts cleanly into negative when procuring/billing on the fly). Added inline `+ Stock` modal inside both Sales Invoice (`#bill-quick-stock-dialog` in picker & item rows without discarding draft edits) and POS catalog cards, plus non-blocking `After bill` negative-stock preview.
7. **Verification & Cache:** Bumped Service Worker cache to `billeez-shell-v11`, expanded `tests/test_app.py` (`4/4` unit tests passing), and completed live Desktop (`1440×900`), Tablet (`768×1024`), and Mobile (`390×844`) browser verification (`0` console/page errors, `0px` table overflow, and full Parity Gate pass).
