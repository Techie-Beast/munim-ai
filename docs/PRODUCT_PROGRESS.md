# Billeez product replication progress

Updated: 2026-12-11 (Asia/Kolkata)

## Working agreement

- Keep VanyaBill-specific inventory, customer portal, label-cost, delivery, and local-data features available while matching the reference UI.
- Develop mobile/tablet fidelity alongside each desktop module.
- Show a similarly styled VanyaBill upgrade state when the reference feature is plan-gated, while keeping existing enhancements available.
- Include confirmed myBillBook AI features in parity work; keep novel AI, GST filing, and installable-web-app initiatives separate.
- Do not merge preview work. Leave review requests open for product-owner approval.
- Do not submit or alter reference invoices while inspecting screens.

## Reference flow inspected

### Sales invoices

- Sales invoice list includes summary cards for total, paid, unpaid, and cancelled, then date/search filters, bulk actions, and a create-invoice action.
- Each invoice row opens a dedicated invoice view. The last-column overflow menu includes Edit, Edit History, Duplicate, Issue Credit Note, Cancel Invoice, and Delete.
- The invoice view includes an invoice preview, payment status, PDF download/print, e-way bill/e-invoice actions, a Record Payment action, and a payment-history panel.
- The edit screen retains the existing customer, invoice number/date/due date, item quantities and prices, tax, notes/terms, bank details, QR, discount/charges, rounding, payment, and signature controls.
- Record Payment opens a separate form with received amount, discount, payment date, mode, notes, and a live balance calculation. The form was inspected and closed without saving.
- The blank Create Sales Invoice editor was compared directly with the local composer. The reference has an AI scan rail, optional invoice auto-SMS notice, Bill To/Add Party beside invoice prefix/number/date/due-date details, and a dense item grid with HSN, batch, expiry/manufacture dates, quantity, price, discount, tax, and amount. Below it, notes/terms, bank account, payment QR, discounts/charges, taxable amount, round-off, and payment fields sit in two columns. The local composer already has the scan rail, party/date inputs, item/tax table, notes, totals, delivery and label costs, payment, and preview. Remaining parity items are the invoice detail fields and layout density, relevant item columns/settings, and bank/QR/terms controls. No invoice was saved. Mobile remains a one-column stack; check its spacing as these controls are refined. AI extraction stays disabled until an extraction service is connected.

### Parties, inventory, and navigation

- Parties is a register with All Parties, To Collect, and To Pay summaries, search, bulk actions, and Create Party. Selecting a party opens a side-by-side workspace with Transactions, Profile, Ledger, and Item Wise Report tabs.
- Items has stock-value, low-stock, and expiring-item summaries; item search supports name, HSN, SKU, IMEI, batch, serial, and custom fields. Item details use a side workspace with Item Details, Stock Details, and Party Wise Report, plus Adjust Stock and Edit actions.
- The reference Godown entry is a multi-location upsell. It was not enabled.
- Sales navigation includes Sales Invoices, Quotation / Estimate, Payment In, Sales Return, Credit Note, Delivery Challan, and Proforma Invoice. Purchases includes Purchase Invoices, Payment Out, Purchase Return, Debit Note, and Purchase Orders.
- Reports groups GST, transaction, item, and party reports, including GSTR-1, GSTR-2, GSTR-3B, Sales Summary, Daybook, Stock Summary, Party Statement, and Party Wise Outstanding.
- Cash & Bank shows total balance, cash in hand, bank accounts, unlinked transactions, account actions, and transaction history. Expenses is a date and category filtered register with Create Expense.
- Before paid access, some creation and reporting actions were blocked by subscription prompts. Paid access has since exposed more of the application; staff plan-gated actions remain unavailable. No subscription settings were changed.
- Settings exposes Account, Manage Business, Invoice Settings, Print Settings, Manage Users, Reminders, CA Reports Sharing, Pricing, Refer & Earn, Help And Support, and Logout.
- Invoice Settings includes selectable invoice themes, color/theme settings, and options for showing party balance, free item quantity, item descriptions, alternate units, phone number, invoice time, price history, party details, item-table columns, and miscellaneous details. Print Settings has Compact/Advanced/Simple/Classic layouts, paper sizes, logo upload, and visibility options.
- The prior subscription gate is no longer assumed to apply after the user enabled paid access. Continue to avoid subscription actions or staff-plan purchases.

### Paid-session follow-up (2026-12-09)

- The first Sales Summary export attempt showed a 500-row display cap and suggested email for the complete report. Follow-up inspection found date-filtered six-month exports can be downloaded locally under that cap; those available invoice summaries were later imported as documented below. The separate Tally export remains behind a higher-plan upgrade prompt. No report was emailed, no plan was purchased, and no reference records were changed.
- VanyaBill currently has no myBillBook import flow. Its ignored local SQLite database contains only the existing small demo dataset (2 bills, 4 bill lines, 4 products, and no customers), so it is not the source of the company's full ledger. Keep that database local and out of Git.
- The locally downloadable report contains invoice summaries only, so the import does not fabricate invoice line/tax details or delivery state. Detailed invoice documents and any further master/transaction data remain pending a local export route; the email-delivery route was not used.

The user enabled paid access and authorized continued read-only inspection. Several modules and screens that were previously gated are now available. The screen-by-screen capture and implementation sequence is in [`REFERENCE_CLONE_PLAN.md`](./REFERENCE_CLONE_PLAN.md).

- Confirmed the visible sidebar groups: Dashboard; Parties; Items; Sales; Purchases; Reports; Cash & Bank; E-Invoicing; Automated Bills; Expenses; POS Billing; Staff Management; SMS Marketing; Settings. Staff Management expands to Attendance & Payroll, Activity, and Manage User. Utilities and Online Payments were not present in the paid-session sidebar observed during this pass.
- Purchase Invoices, Payment Out, Purchase Return, and Purchase Orders registers and representative composer forms were inspected. Purchase Return links to a purchase invoice; Purchase Order adds a valid-till field and uses a distinct PO number/date.
- Reports dashboard groups GST, Transaction, Item, and Party reports. GSTR-1's filter, export/print actions, three voucher tabs, and tax-oriented columns were inspected. No GST report was submitted to a government portal.
- Cash & Bank overview, account detail, Add/Reduce Money dialog, and Transfer dialog were inspected and closed without saving. No account details or private transaction values are retained in product notes.
- E-Invoicing register filters and columns were inspected. Automated Bills overview and recurring-invoice composer were inspected, including schedule interval, dates, payment terms, and generated-count preview.
- Expenses register and blank form were inspected. POS Billing opens a focused counter screen with item search, keyboard shortcuts, bill summary, customer details, and Save & Print / Save Bill actions; no bill was saved.
- Staff Management exposes Attendance & Payroll, Activity, and Manage User. Some staff operations are gated by a separate staff plan. No plan purchase or user-management change was attempted.
- Reminder settings and CA Reports Sharing were opened read-only. Reminder settings expose party SMS schedules, owner payment alerts, low-stock reminders, purchase reminders, and daily summaries. Sharing exposes recurring GST report sharing options; nothing was changed.
- Sales follow-up: the Previous Fiscal Year preset exposes reference register data beyond the default Last 365 Days window. Invoice detail has a document preview, right-side Payment History, PDF/print, e-way bill/e-invoice, payment, Profit Details, and overflow actions. Edit History opens a Pro Max-only plan prompt; no upgrade action was taken.
- Quotation / Estimate, Payment In, Sales Return, Credit Note, Delivery Challan, and Proforma Invoice registers and blank create forms were inspected without saving. Quotation and Proforma support optional due dates; Credit Note links an invoice; Delivery Challan has no collection/payment controls.
- Create Party was inspected across Basic Details, Address, Credit Settings, Contact Person Details, Party Bank Account, and Custom Fields. The party workspace profile, ledger, item-wise report, and transaction view were also reviewed.
- SharedLedger is a split, searchable party/ledger workspace in view-only mode with a date filter, ledger download, party balance details, and transaction list.
- Item create sections Basic Details, Stock Details, Pricing Details, and Custom Fields, item details, edit modal, and Adjust Stock dialog were inspected. “Advance Details” is a grouping label. The register supports search across name, HSN, SKU, IMEI, batch, serial, and custom fields. Item edits disable Opening Stock; stock changes remain a separate adjustment flow.
- Paid-session follow-up also covered the SMS Promotion landing page, account/subscription and billing-history layout, plan-comparison page, Refer & Earn page, embedded Help and Support page, Debit Note register and blank composer, and the Profit and Loss report. No campaign, message, subscription, voucher, receipt, or referral was submitted.
- Profit and Loss exposes a date range, Excel/email/PDF export actions, and a particulars/amount table for sales, returns, purchases, tax, stock, gross profit, other income, expenses, and net profit.
- Stock Summary has value/quantity cards, category/date filters, Excel/email/PDF actions, and item/batch/code/purchase price/selling price/quantity/value columns. Party Wise Outstanding has party-category/date filters, All/To Collect/To Pay tabs, Excel/email/PDF actions, and name/category/contact/closing-balance columns. These are report layouts only; private rows are not retained.
- No record, reminder, sharing setting, subscription, staff pack, or financial movement was created or modified during this pass.

### AI scan and cross-device decisions (2026-12-09)

- The owner confirmed that mobile fidelity should be developed alongside each module and plan-gated reference features should have a similarly styled upgrade state.
- The paid dashboard's **Scan & Record Bills — Powered by Mira AI** panel has **Create Sales** and **Create Purchase** modes. Both show the same PDF, JPG, JPEG, and PNG upload area with a 5 MB limit. We switched modes only; no file was selected or uploaded.
- Official help documents Mira AI purchase-bill extraction for supplier/party, items, HSN, tax, and totals. The user reviews extracted details before saving; new suppliers/items are only committed on save; unfinished scans appear under Incomplete Scans; saved scans are identified; successfully saved name corrections can be remembered; and purchases update stock on save. [Purchase scan help](https://knowledge.mybillbook.in/articles/0277647-scan-and-record-a-purchase-bill-with-mira-ai-web)
- Both live scan modes are confirmed, but post-upload extraction, review, and save behavior remains unverified for sales and needs a safe sample before treating the workflow as fully mapped.
- myBillBook advertises an AI invoice-theme designer and AI-assisted collections through myCashFlo. Invoice Settings in the paid account opened a sectioned manual theme editor, but no AI prompt or image-reference control appeared. myCashFlo and advertised AI bank reconciliation/stock updates have not been inspected as usable account flows. Track these as candidates, not assumed implementation requirements. [AI invoice design and scan](https://mybillbook.in/s/features/gst-billing-and-invoicing/), [myCashFlo overview](https://mybillbook.in/)
- The public product page also describes AI bank reconciliation and stock updates under “AI Powered Hissab Kitaab”; this is a marketing claim until its actual screens, data requirements, and save/review behavior are observed. [myBillBook product overview](https://mybillbook.in/)
- Barcode scanning in sales/POS is a separate workflow and should not be labelled AI without confirmation.
- Keep extracted values reviewable before saving. Do not upload real business bills during reference inspection; use a non-sensitive sample only if the owner provides one.

### VanyaBill customer portal

- The existing client view is a compact catalog with SKU, product description, available stock, price, GST, per-unit delivery, and quantity controls. It explains that placing an order reserves stock.
- The catalog loaded successfully with the local demo client. The My Orders & OTP navigation control did not change the visible screen during manual inspection; this needs an interaction check/fix before treating order history as verified.
- No order was placed and no local business data was changed during the portal inspection.
- The local admin All Parties screen now combines saved customers, portal clients, and invoice-only parties in the reference-style register. Portal account management remains available as a separate expandable table.

## Implemented in the current working tree

- Dashboard To Collect now counts only outstanding balances for delivered invoices. Paid totals still include only invoices marked paid.
- Sales invoice rows open a detail view; the last-column menu contains View Invoice and Edit Invoice along with existing public-link, delivery, and payment actions.
- The detail view includes the invoice document, delivery/payment state, public link, print/PDF, edit, and Record Payment controls.
- Invoice editing is wired to a transactional update endpoint that recalculates tax/balance and adjusts stock ledger quantities.
- Record Payment accepts a partial or final receipt and updates amount received and payment state.
- Create invoice work from the previous session remains in the same working tree: full-page entry, invoice dates, item picker, payment controls, and preview mode.
- Invoice amount words now retain paise instead of rounding to whole rupees (for example, ₹279.60 should render as two hundred seventy-nine rupees and sixty paise).

## Verification so far

- Browser inspection confirmed row click → invoice detail, detail → edit form, and detail → payment form in the local preview.
- Edit and payment forms were opened and closed without saving, so existing local business records were not changed by this inspection.
- `node --check static/app.js`, Python AST parsing, and `git diff --check` passed after the preceding work. Re-run syntax/whitespace checks after further changes.
- The invoice update/payment persistence paths have not yet been exercised with a saved change.
- Sales invoice parity changes are being moved from `main` to `codex/sales-invoice-flow` before publishing the review branch.

## Screens/flows still to inspect

- Dashboard visual comparison and date-range behavior; VanyaBill dashboard calculations are already documented above.
- Party edit behavior and party report filters; local customer login/portal interactions.
- Finish reference comparison of item create/edit and stock adjustment; the reference flows were inspected, but no record was submitted.
- Sales voucher detail/conversion flows and Payment In allocation; purchase document edit/conversion and payment allocation flows.
- Client portal catalog, order placement, reservation, order review/accept/reject, and delivery OTP screens.
- VanyaBill-only enhancements: client orders, label printing costs, public links, delivery confirmation, and stock-on-the-fly.
- Remaining settings and transaction detail flows listed in [`REFERENCE_CLONE_PLAN.md`](./REFERENCE_CLONE_PLAN.md), including confirmation of AI entry points and plan gates.

## Current working-tree note

- `static/app.js` contains uncommitted party-register and workspace changes that merge customers, portal clients, and invoice-only parties into a reference-style register with All / To Collect / To Pay filters and Transactions / Profile / Ledger / Item Wise Report tabs.
- The party workspace has responsive split-pane styling, reference-like summary cards, a prefilled Create Sales Invoice action, a four-card ledger summary, and ledger rows aligned to the observed voucher/serial/payment mode/credit/debit/balance/due-date columns. The browser comparison confirmed register → party workspace and ledger/profile/transactions navigation. Keep the work pending for user review; item-wise report data remains sales-only because local purchase documents are not implemented.
- A dedicated screen-by-screen map and implementation order now lives in [`REFERENCE_CLONE_PLAN.md`](./REFERENCE_CLONE_PLAN.md), including paid-session sales, party, inventory, reports, settings, accounting, staff and AI capability inventories plus remaining work.
- The paid-session reference review is read-only. Reference account identifiers, private party/invoice values, financial records, billing receipt details, and custom terms text are intentionally excluded from these notes.

### Party screen implementation update (2026-12-09)

- Matched the All Parties summary-card, register, searchable two-pane workspace, profile tabs, and ledger visual structure against the paid reference while preserving the VanyaBill portal-login account table.
- Corrected the ledger rendering so each row matches the eight visible columns. Invoice balances are calculated as a running outstanding balance, and party totals show receivable, overdue, sales, and received values.
- The workspace's Create Sales Invoice action now starts a draft prefilled with the selected party's available details. Existing delivery, payment, portal, and stock workflows remain present.
- Local browser inspection confirmed the reference-style To Collect total still counts delivered outstanding invoices only; undelivered balances remain visible in the party's full account balance.
- No local business record was saved or changed during this visual review. The local preview and authenticated reference session remain available for the next pass.

### Sales invoice register comparison (2026-12-09)

- Matched the register's four reference summary cards (Total Sales, Paid, Unpaid, Cancelled) and default Last 365 Days date range. Added the reference's day/week/month/quarter/fiscal-year and custom date presets.
- Unpaid summary uses remaining balances, including partially paid invoices. A separate payment-status filter keeps the VanyaBill partial-payment feature available without replacing the reference card layout.
- Removed the duplicate B2C Invoice button; B2B/B2C creation remains available from the split create-menu arrow, and the main CTA still opens a new invoice.
- Added the top-right keyboard-help panel and Alt shortcut map from the reference. Shortcuts route to implemented local flows where available; unbuilt transaction modules currently keep their “will be matched later” placeholder behavior.
- Compared the local list visually against the paid reference. No invoice records were edited or saved. Manual visual review only; no automated tests were added or run.

## Step 1 completed (2026-12-09)

- Built zero-dependency PDF extractor (`vanyabill/pdf_extract.py`) and updated `scripts/import_mybillbook_invoice_pdfs.py` to parse all 6 myBillBook PDF table variants; imported **786/786** sales invoice PDFs with full item lines (`0` missing, `0` empty item lists).
- Created `scripts/backfill_masters_from_imports.py`: backed up `data/vanyabill.db`, cleared demo bills/orders/SKUs, and backfilled **136** unique customers and **33** unique products.
- Fixed `stock_ledger` `CHECK` constraint migration (`INVOICE_EDIT_RESTORE`, `INVOICE_EDIT_SALE`, `PURCHASE`, `PURCHASE_EDIT`), unified Sales Invoices (`VT/IN/26-27/0001` configurable prefix, GSTIN/toggle B2B/B2C auto-classification), and split `app.py` and `static/app.js` into modular `vanyabill/` and `static/js/` packages.
- Verified `py_compile`, `node --check`, `python3 -m unittest discover -s tests -v` (passing), and live server smoke checks against the migrated database.

## Step 2 completed (2026-12-09)

- Added `purchase_invoices`, `purchase_items`, `payments_out`, and `expenses` tables and routes (`vanyabill/routes_purchases.py`). Purchase Invoices add stock (`PURCHASE` ledger entries) and support transactional editing (`PURCHASE_EDIT`) and supplier Payment Out settlement.
- Implemented `POST /api/ai/scan-bill` (`vanyabill/routes_ai.py`) using the user's Gemini API key (`gemini-2.5-flash`) for PDF/photo extraction with offline local PDF fallback and mandatory review-before-save across Sales, Purchases, and Expenses.
- Updated `Parties` (`static/js/views/parties.js`) with Supplier role support, `To Pay` totals, edit party modal, and purchase/payment history; updated Dashboard `to_pay` and Reports Net GST ITC (`vanyabill/routes_reports.py`).
- Verified `py_compile`, `node --check`, and expanded `tests/test_app.py` (`test_full_workflow` passed).

## Step 3 completed (2026-12-10)

- Added `sync_log` table and `vanyabill/routes_sync.py` (`GET /api/sync/snapshot`, `POST /api/sync/push`, `GET /api/sync/logs`) with idempotent operation replay, sequential invoice assignment for `MOB-xxx` offline bills, and Mac-wins stock conflict logging.
- Added installable PWA manifest & Service Worker (`static/manifest.json`, `static/icon.svg`, `static/sw.js`), `IndexedDB` store (`static/js/offline_db.js`), and two-way sync UI (`static/js/sync.js`) wired into Sales, Purchases, Expenses, Parties, and Mobile Drawer navigation.
- Added `start_tailscale.sh` for trusted Tailscale MagicDNS HTTPS on iPhone/Android and verified all checks & `tests/test_app.py`.

## Step 4 completed (2026-12-10) — Phase 1 Launch Ready

- Expanded Reports (`vanyabill/routes_reports.py`, `static/js/views/reports.js`) with `Sales & GST`, `Purchases & Expenses`, `Stock Summary`, and `Party Outstanding` tabs plus CSV exports for Sales, Purchases, and Expenses.
- Added `POST /api/auth/change-password` and Account Security card in Settings (`static/js/views/settings.js`), plus mobile/tablet responsive polish in `static/styles.css`.
- Verified `py_compile`, `node --check`, `tests/test_app.py`, and full HTTP smoke checks against `data/vanyabill.db` (786 sales invoices, 136 customers, 33 products). Phase 1 is complete and ready for daily personal use on Mac and iPhone/Android (via Tailscale HTTPS PWA).

## Phase 2 completed (2026-12-10) — UX Parity, Multi-Role RBAC & Full Archive Promotion

- Promoted all 786 imported sales invoices into first-class `bills`/`bill_items` (`delivery_status = 'DELIVERED'`, local Billeez `public_token` URLs) via `scripts/promote_imported_invoices.py`, eliminating external `mybillbook.in` links and including all invoices across Dashboard `To Collect` / `Total Collected`, SVG charts, date filters (`All Dates` default), and Reports.
- Added phone/username login, removed demo account boxes from Login UI, added `manager`, `biller`, `ca`, `accountant` roles with configurable per-user module permissions in Settings (`Manage Users & Roles`), and gated AI Bill Scan (`403` + disabled UI + Dashboard Add-On card) when `gemini_api_key` is unconfigured.
- Added `+7 days` configurable default due date & payment terms selector, searchable Party combobox, Auto Round Off, `Duplicate` & `Cancel Invoice`, inline Client Portal toggle per Party row, total/filtered counts on all active & secondary views, Business Overview hide/show toggle, offline SVG charts, and iPhone notch `env(safe-area-inset-top)` safe-area styling.
- Upgraded visual shell to the verified **Backdrop (`#f0f1f3`) + Windowed Boxes** design system (`#0c1526` floating nav window with `#dbd8f5` split CTA, `#2b386a` pills & `#1d2646` footer band; `#ffffff` bordered main content window; `#4c3cce` primary CTA; `#f1f0fc` active filter cards; directional pastel KPI gradients) and captured the full Plus Plan module-by-module blueprint in [`REFERENCE_CLONE_PLAN.md`](./REFERENCE_CLONE_PLAN.md).
- Rebranded product shell & PWA manifest to **Billeez** (`billeez-shell-v3`). Remaining Sales/Purchase vouchers, Cash & Bank, full GSTR/Financial reports, POS, and Super Admin SaaS portal are queued cleanly in Phase 3+.

See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md), [`AI_HANDOFF.md`](./AI_HANDOFF.md), and [`FUTURE_REWRITE_ARCHITECTURE.md`](./FUTURE_REWRITE_ARCHITECTURE.md) for full details.

## Phase 3A completed (2026-12-10) — Dashboard & Sales Suite Parity + iPhone UI Fixes

- **iPhone Safari/PWA Layout Fixes (`static/styles.css`, `static/js/views/dashboard.js`):** Eliminated right-side white strip on mobile Dashboard (`min-width: 0` grid containment, `overflow-x: hidden`, `.compact-mobile-table` on Latest Transactions) and fixed the slide-over sidebar drawer stopping at ~75% height (`100dvh` full-height drawer with scoped mobile notch safe-area insets).
- **Dashboard Parity:** Added `Daily` / `Weekly` / `Monthly` SVG chart switcher (`GET /api/dashboard`), Overview-only Privacy Eye masking (keeping Latest Transactions readable), and `To Collect` / `To Pay` KPI routing to filtered Parties.
- **Sales Invoices & Quotations Parity:** Added `Profit Details` modal (`GET /api/bills/<id>/profit`), `Issue Credit Note` CTA, Print Copy selector (`Original`/`Duplicate`/`Triplicate`), Bulk Selection Bar + Bulk Print Selected, `Payment In Discount` auto-coupling, per-item `Disc %`, `Before Tax` vs `After Tax` discount mode, taxable Additional Charges GST, Manual `+ Add`/`- Reduce` Round Off, `+ Split Payment` multi-mode rows, `Repeat this Invoice` config, blank-party Save guard, and multi-item `OPEN`/`CONVERTED`/`CLOSED` Quotations.
- **5 Complete Sales Modules (`routes_sales_vouchers.py`, `sales_vouchers.js`):** Implemented `Payment In` (FIFO invoice settlement, `.settle-over` guard, deletion reversal), `Sales Return` (linked-bill item locking + stock restoration), `Credit Note`, `Delivery Challan` (`Convert to Sales Invoice`), and `Proforma Invoice` (validity days + `Convert to Sales Invoice`) with public printable Billeez links (`#/view/voucher/<token>`), `Alt+B/I/C/R` shortcuts, and `billeez-shell-v4` Service Worker caching.

## Phase 3B completed (2026-12-11) — Remaining Audits + Parties, Items, Purchases Suite & GST Expenses

- **Complete Reference Audits:** Captured all remaining `mybillbook.in` workflows read-only in [`FUNCTIONAL_AUDIT_PARTIES_ITEMS_PURCHASES_EXPENSES.md`](./FUNCTIONAL_AUDIT_PARTIES_ITEMS_PURCHASES_EXPENSES.md) and [`FUNCTIONAL_AUDIT_REMAINING_MODULES.md`](./FUNCTIONAL_AUDIT_REMAINING_MODULES.md).
- **Parties & SharedLedger:** Multi-tab Party composer (`Opening Balance`, `Credit Period/Limit`, `PAN`, `Bank Account` match check), `Party Category` filter, Purchase+Sales `Item Wise Report`, and read-only `SharedLedger`.
- **Items / Inventory:** `Stock Value`, `Low Stock` toggle, `Expiring (30d)` KPIs; `Product`/`Service` tabs with Alternative Unit conversion, With/Without Tax, Purchase Price & Batching; Item Split Workspace (`Item Details`, `Stock Details`, `Party Wise Report`); `Adjust Stock` modal with live calculation preview.
- **Purchases Suite (`routes_purchases.py`, `routes_purchase_vouchers.py`):** `Before/After Tax` discount, Batch/Disc %/Round Off on Purchase Invoices; party-locked FIFO `Payment Out` + reversal; linked `Purchase Return` (stock deduct & restore on delete), `Debit Note`, and `Purchase Order` (`+30d` `Valid Till` + `Convert to Purchase`) with public Billeez print links (`#/view/pvoucher/<token>`).
- **Expenses & Phase 3B Parity/UI Sign-Off (`billeez-shell-v9`):** `Expense With GST` toggle, itemized rows, `Place of Supply`, `ITC Applicable` (`ELIGIBLE`/`INELIGIBLE`/`INELIGIBLE_OTHERS`), and Edit support. Synced invoice `Record Payment` + edit receipts into `Payment In` with automatic `backfill_missing_payments_in` migration (`VT/IN/25-26/00220` ₹1,500.03); fixed invoice editor `Amount received`, `Auto Round Off`, scroll preservation, summary field alignment, single searchable Customer combobox, B2B mandatory GSTIN, and full Tax Invoice Preview Mode; enabled client-only portal toggles (`Apex Hospitality Pvt Ltd`), unified Receivable/Payable chips, removed duplicate `.topbar` Create buttons across 15 modules, added Sales-style Date/Type/Status/Search filters to Party Details, `SharedLedger`, Inventory (`Party Wise Report`/`Stock Details`), and all voucher registers, and passed live browser verification (`0` console errors) & all automated tests.

## Phase 3C completed (2026-12-11) — Cash & Bank, Automated Bills, Reports, POS Billing & Settings

- **Cash & Bank (`vanyabill/routes_finance.py`, `cash_bank.js`):** Implemented `bank_accounts` + `bank_transactions` unifying Payments In/Out, Expenses, `Adjust Balance` (with live preview), `Contra Transfer` (with same-account guard), `Add/Update Account`, Unlinked Transactions, Date/Type/Search filters, and live Dashboard 3rd card balance link.
- **Automated Bills (`automated_bills.js`):** Built recurring invoice schedules (`Days`/`Weeks`/`Months`/`Years`), Pause/Resume toggle, Search/Status/Date filters, and one-click `Generate Now` creating real `VT/IN/...` invoices.
- **Full Reports & GST Suite (`routes_reports.py`, `reports.js`):** Built searchable directory with `Filter By` pills across 12 reports (`Sales Summary`, `GSTR-1` with `GST Portal View` + `GSTR-1 JSON` export, `GSTR-2`, `GSTR-3B`, `HSN Wise Sales`, `Profit & Loss`, `Balance Sheet`, `Daybook`, `Bill Wise Profit`, `Purchases & Expenses`, `Stock Summary`, and `Party Wise Outstanding`).
- **POS Counter Billing (`pos.js`, `Alt+K`):** Multi-screen Hold Queue tabs, Category/SKU search, catalog quick-add, inline Qty/Rate/Disc%, `Before/After Tax` discount, `Save Bill` / `Save & Print`, and `POS Settings` (`A4`, `Thermal 2"`, `Thermal 3"`).
- **Settings & Audit Log (`settings.js`, `print.js`, `billeez-shell-v11`):** Added live `Invoice & Print Settings` wired into `renderPrintableBillHTML`, `Reminders & CA Sharing`, and `Manage Users -> Activities Performed` (`audit_logs`) + enabled non-blocking 0/negative-stock invoicing/editing/POS with inline `+ Stock` modal restock during billing (`After bill` negative preview), passing `4/4` unit tests and Desktop/Tablet/Mobile live browser verification (`0` console errors).

### Historical myBillBook migration (2026-12-09)

- Exported the staff-wise sales summary in date windows under the 500-row cap: 316 invoices (18 Jul 2024–17 Jan 2025), 429 invoices (18 Jan–17 Jul 2025), and 41 invoices (18 Jul–8 Nov 2025). The next date window showed no transactions. Each downloaded export stayed on this machine.
- Imported 786 unique invoice summaries into the local SQLite database. The source CSVs and pre-import database backup are under the ignored `data/` directory; the idempotent importer is [`scripts/import_mybillbook_sales.py`](../scripts/import_mybillbook_sales.py).
- Historical summaries retain invoice number/date, contact name, amount, remaining amount, payment status/type, due date, and source file. They appear in Sales Invoices as read-only imported summaries. Paid source records contribute the amount received to Total Collected. Delivery is unknown in this export, so these rows never increase To Collect.
- The source export has no item rows, tax breakdown, customer category, or delivery status. Imported records are not eligible for GST reporting or editing until fuller source data is available. Do not infer a tax split or mark delivery based on payment status.
- Follow-up export review found the invoice Bulk Download flow prepares a file for email delivery. It was not sent because no destination was supplied. GSTR-1 Invoice View had no rows for the tested first window; party and item bulk menus offered add/edit actions, not a complete master-data export. Detailed invoice documents, line items, tax, customer and item masters, and delivery history therefore still need a locally supplied export or a suitable export route.
- The migration completed for every invoice summary available through the report: 786 records across the three six-month windows, totaling ₹15,69,955. The next source window had no transactions. Total Collected now includes only the 627 source invoices marked Paid (₹12,51,815); source balances with unknown delivery remain outside To Collect.
- There is a duplicate first-window download in Downloads; it was not imported a second time. The app's source data remains private and untracked by Git.

## Separate open decisions

These are product proposals, not part of myBillBook parity. Keep each on its own preview branch and draft review request; do not merge without approval.

- **New VanyaBill AI:** Decide separately on features beyond mapped myBillBook AI parity (such as anomaly checks or plain-language reporting), including provider/data boundaries and human confirmation.
- **GST return preparation and filing (new VanyaBill initiative):** Keep this in a separate preview branch and draft review request. Start with a guided business/profile and return-period setup, then bring together sales, purchases, eligible expenses, GSTR-2B/IMS data, and portal cash/credit ledger balances. Reconcile invoice by invoice; show missing or mismatched records, tax treatment, ITC evidence/blocked-credit checks, and plain-language review flags. Calculate draft GSTR-1 and GSTR-3B values, estimated net tax and set-off, and let the owner/CA review and correct everything before mapping values to portal tables. The owner/CA remains responsible for OTP and final submission; no automatic filing. Ask for unknown registration/scenario facts instead of assuming them. Decide supported taxpayer scenarios, return scope, source formats, retention, portal/provider integration, credential boundaries, and qualified review before implementation. Use current official GST requirements when work begins.
- **Cross-platform web app:** Decide whether to evolve the existing browser app into a responsive installable PWA, how offline writes/sync/conflicts should work, and whether a hosted multi-tenant service is in scope. Browser access should remain the default; no separate native download is assumed.

## Review actions for the product owner

- Review invoice row/detail/edit/payment behavior and approve any remaining field/visual differences.
- Choose the first client/party/inventory flow to prioritize if the observed reference differs materially from existing VanyaBill behavior.
- Review AI candidates after their live entry points and gates are captured; decide separately on any novel VanyaBill AI capability.
- Review whether the GST initiative should stop at reviewed return preparation and portal-ready tables, or later include a provider-assisted submission path. Any filing action must remain owner-authorized.
- Decide whether the web app should support offline use and install prompts in the first PWA preview.
