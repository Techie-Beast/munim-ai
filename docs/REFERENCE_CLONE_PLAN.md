# myBillBook reference clone plan

Updated: 2026-12-09 (Asia/Kolkata)

## Goal and boundaries

Recreate the visible myBillBook application one screen and workflow at a time, including navigation, visual hierarchy, controls, empty states, forms, list behavior, and detail views. Develop responsive phone/tablet fidelity alongside each module rather than postponing it. Keep VanyaBill's business behavior and added features available: inventory reservation, B2B/B2C flows, customer portal accounts, public invoice links, delivery verification, quotations, label costs, local-first storage, and client order handling. Include myBillBook AI features that are confirmed in the reference map, with human review before financial records are saved.

This is an interface and workflow reference. Do not copy customer names, contact details, bank data, invoice values, or other private account content. Do not change or submit records in the reference account. Do not buy a plan or change reference settings.

Keep novel VanyaBill AI initiatives, GST filing/submission, and installable/cross-platform web-app expansion on separate proposal branches and review requests. Existing myBillBook AI parity (such as purchase-bill extraction) is in scope. Preserve a local/manual path when an AI feature is unavailable.

## Product decisions confirmed by the owner

- Build and review phone/tablet layouts at the same time as every desktop module.
- When a reference feature is plan-gated, show a VanyaBill-branded upgrade state with a similar placement, hierarchy, and interaction pattern. Do not purchase or activate an external plan as part of parity work.
- Include the reference product's AI-assisted flows. Keep third-party data transmission and saving of extracted financial records behind explicit user actions and a review step.

## Reference shell and reusable patterns

### Main application shell

- Desktop shell has a fixed dark left sidebar about 248 px wide, a light canvas, and a scrollable content area. The account identity sits at the top of the sidebar; a split **Create Sales Invoice** action sits directly below it.
- Sidebar groups are **General**, **Accounting Solutions**, and **Business Tools**. Settings is anchored at the bottom, visually separated from the scrollable navigation.
- Main list pages use a white surface, a compact page heading, actions at the upper right, filters above a bordered table, and a centered illustrated empty state.
- List pages often include a date-range control, search, category/status filters, report access, settings, and keyboard-shortcut help. The columns and summary cards vary by transaction type.
- The top **Create Sales Invoice** control is split: clicking its main label opens a new invoice; only its arrow opens the create menu.

### Voucher composer

Sales, purchase, return, note, challan, quotation, proforma, and recurring-invoice editors appear to reuse a full-width composer. Confirm each variant's fields before implementing it.

- Sticky header: Exit, form title, Edit Mode / Preview Mode, settings, Save & New, Save, keyboard shortcuts.
- An optional SMS banner appears below the header.
- Main form starts with party details at left and voucher-specific number/date/link fields at right.
- Item table spans the page; column settings are available. Rows support item selection and row-level tax/discount/quantity data. Add Item and Scan Barcode actions follow the table.
- Lower form splits notes, terms, bank/payment QR and signature at left from discount, charges, taxable amount, round-off, total, received amount, and payment mode at right.
- Automated invoices add a repeat switch, start/end dates, cadence, payment terms, next-run note, and generated-count preview.
- Empty/new forms disable save until the required information is present. Preserve this behavior for each form.

### Detail and workspace pattern

- Party detail is a split workspace with a scrollable party list at left and a right detail pane. Tabs switch between Transactions, Profile, Ledger, and Item Wise Report.
- Sales invoice detail is a dedicated view with invoice preview, state and payment summary, payment history, and actions such as edit, print/PDF, record payment, e-invoice/e-way bill, and overflow actions.
- Cash/bank account detail shows account metadata, statement download/share/update actions, a date filter, and the transaction ledger.

## Navigation inventory

| Group | Menu / submenu | Current inspection state |
|---|---|---|
| General | Dashboard | Inspected earlier; revisit after parity list is complete for pixel comparison and date behavior |
| General | Dashboard → Scan & Record Bills | Mira AI panel inspected. Create Sales and Create Purchase modes both appear; upload control advertises PDF/JPG/JPEG/PNG up to 5 MB. No file was selected. Full scan result/save flow remains to inspect. |
| General | Parties → All Parties | Register, create form, and all four workspace tabs inspected in paid session |
| General | Parties → SharedLedger | Paid-session split list/detail view inspected; view-only mode, party details, date filter, download ledger and transaction table captured |
| General | Items → Inventory | Register, Basic/Stock/Pricing/Custom Fields create sections, item details, edit modal, stock tab, party report, and stock-adjust dialog inspected. “Advance Details” is a section heading grouping later sections, not a selectable page. |
| General | Items → Godown / Warehouse | Upsell/enable page inspected; no configuration changed |
| General | Sales → Sales Invoices | Paid-session list filters, previous-fiscal-year data, detail preview/actions/payment panel and overflow inspected; payment/edit flows were inspected earlier; gated Edit History was confirmed as a Pro Max feature |
| General | Sales → Quotation / Estimate | Register and blank composer inspected; open-quotation filter, optional due date and common item/terms fields captured; conversion still to inspect |
| General | Sales → Payment In | Register and blank Record Payment In form inspected; transaction allocation still to inspect |
| General | Sales → Sales Return | List and blank composer inspected; invoice link/return calculations, detail and actions still to inspect |
| General | Sales → Credit Note | Register and blank composer inspected; composer adds Link to Invoice; detail/convert/refund behavior still to inspect |
| General | Sales → Delivery Challan | Register and blank composer inspected; open-challan filter, item table and signature fields captured; conversion/dispatch still to inspect |
| General | Sales → Proforma Invoice | Register and blank composer inspected; open-invoices filter and optional due date captured; conversion still to inspect |
| General | Purchases → Purchase Invoices | Register inspected earlier; paid-session creation/detail/edit/payment pass still to do |
| General | Purchases → Payment Out | Register and blank payment form inspected; allocation/detail flow still to inspect |
| General | Purchases → Purchase Return | Register and blank composer inspected; relationship to Purchase Invoice still to inspect |
| General | Purchases → Debit Note | Register and blank composer inspected; composer links to a purchase invoice and includes item/stock, notes/terms, additional charges, amount and payment sections |
| General | Purchases → Purchase Orders | Register and blank composer inspected; conversion to purchase invoice still to inspect |
| General | Reports | Categories and report inventory inspected; representative GSTR-1 report opened; other report families still to inspect |
| Accounting Solutions | Cash & Bank | Overview, account detail, Add/Reduce Money and Transfer dialogs inspected; other actions, account creation, and transaction flows still to inspect |
| Accounting Solutions | E-Invoicing | Register filters and table inspected; transaction detail and settings still to inspect |
| Accounting Solutions | Automated Bills | Overview and recurring sales invoice composer inspected |
| Accounting Solutions | Expenses | Register and blank expense form inspected; category/report settings and detail still to inspect |
| Accounting Solutions | POS Billing | Main billing screen inspected; settings, hold/resume, tender, and print behavior still to inspect without saving |
| Business Tools | Staff Management → Attendance & Payroll | Landing/promotional page inspected; staff workflows gated by staff plan; do not buy a pack |
| Business Tools | Staff Management → Activity | Pending/all/role filters and no-staff state inspected; details may be staff-plan gated |
| Business Tools | Staff Management → Manage User | Navigates to Settings → Manage Users; page inspected; no user was changed |
| Business Tools | SMS Marketing | Landing page inspected: Create Campaign CTA, promotional hero, festival and discount template cards; campaign creation/sending not entered |
| Settings | Account | Read-only profile, subscription overview, billing history/receipt actions inspected; never retain account identity or payment details in product notes |
| Settings | Pricing | Current plan, monthly/yearly selector, plan comparison cards, Manage Active Subscriptions, auto-renew controls and upgrade/sales actions inspected; no plan controls used |
| Settings | Refer & Earn | Referral hero, reward summary, Signed Up / Plan Purchased tabs, empty state and three-step explainer inspected; no referral message sent |
| Settings | Help and Support | Embedded knowledge/help center inspected at a structural level; linked external help articles not opened |
| Settings | Manage Business, Invoice Settings, Print Settings, Manage Users, Reminders, CA Reports Sharing | Inspected read-only as described below; no settings edited, files uploaded, data shared, or users changed |

## Verified screen details from paid-session walkthrough

### Purchases

- Purchase Invoices has All Invoices and Incomplete Scans tabs; Total Purchases, Paid, Unpaid summaries; date range; Create Purchase Invoice; columns Date, Purchase Invoice Number, Party Name, Due In, Amount, Status.
- Payment Out is a sparse register with date/search controls and Create Payment Out. The blank form is titled **Record Payment Out**, with party search, amount paid, discount, date, mode, payment number, notes, and a transaction-selection empty state.
- Purchase Return uses the common composer; it adds a link-to-purchase-invoice search and a return-number/date pair. Its table has Date, Purchase Return Number, Party Name, Purchase No, Amount, Status.
- Purchase Order has a Show Open Orders filter and a Valid Till table field. Its editor uses PO No. and PO Date and the common item/terms/discount composer.
- Debit Note register includes a date filter and Create Debit Note, with Date, Debit Note Number, Party Name, Purchase No, Amount, and Status columns. Its composer links a purchase invoice and includes note number/date, item rows, batch/expiry/manufacture fields when relevant, discount/charges, notes/terms, total, payment and mark-as-fully-paid controls.
- Some reference routes appear to use voucher slugs that do not match the visible title. Match user-facing behavior and labels, not accidental URL naming.

### Sales

- Sales Invoices defaulted to Last 365 Days with no matching records; Previous Fiscal Year loaded the historic register. Its date picker includes Today, Yesterday, current/previous week, last 7/30/365 days, month, quarter, current/previous fiscal year, and Custom.
- Sales register has four summary cards: Total Sales, Paid, Unpaid, and Cancelled. The toolbar includes search, date range, payment/sales filters, bulk actions, and a split Create Sales Invoice action. Table columns are Date, Invoice Number, Party Name, Due In, Amount, Status, plus selection and row actions. The local parity pass will keep VanyaBill's partial-payment state discoverable as an extra status filter.
- A keyboard-help panel can be opened with its top-right keyboard icon or by pressing Alt. It lists shortcuts for sales invoice, POS, purchase invoice/payment, sales/purchase returns, quotation, expense, party, item, and customer support.
- Sales invoice detail has a compact header with invoice number/status, Profit Details, overflow, keyboard shortcuts, a theme-store banner, Download PDF and Print PDF menus, Generate E-way Bill, Generate e-Invoice, and Record Payment In. The document preview occupies the main pane and Payment History sits in a right rail.
- The detail overflow contains Edit, Edit History, Duplicate, Issue Credit Note, Cancel Invoice, and Delete. Edit History opens a Pro Max plan prompt; no paywall action was taken.
- Quotation / Estimate has a Show Open Quotation filter and Date, Quotation Number, Party Name, Due In, Amount, Status columns. Its composer is the standard voucher editor with an optional due date and signature, without the invoice payment collection section.
- Payment In's register includes Payment Received, a date filter, Create Payment In, and Date, Payment Number, Party Name, Total Amount Settled, Amount Received, Payment Mode columns. The blank form includes party, amount, discount, date, mode, payment prefix/number, notes, and a Select Party state.
- Credit Note's composer links to an invoice and includes credit-note number/date, items, discount/charges, tax, and received/payment controls.
- Delivery Challan has a Show Open Challans filter and Date, Challan Number, Party Name, Amount, Status columns. Its composer shares the item/terms structure but has no received amount or collection controls.
- Proforma Invoice has a Show Open Invoices filter and Date, Performa Invoice Number, Party Name, Due In, Amount, Status columns. The blank composer has an optional due date and signature.

### Parties and items

- Create Party modal tabs: Basic Details and Address, then Credit Settings, Contact Person Details, Party Bank Account, and Custom Fields. Basic details include Customer/Supplier, category, name, mobile, GSTIN, PAN, email, opening balance, and To Collect/To Pay direction. Address holds billing address, pincode, state, city, and add-shipping-address action. Credit settings include period/unit and limit; other tabs hold contact person/date of birth, bank account/IFSC/holder/bank/branch/UPI fields, and custom fields.
- Party profile groups General Details, Credit Details, Party Bank Details, Business Details, and Custom Fields. Ledger shows receivable/overdue/sales/received summary cards, date range, Excel/PDF/share actions, and a date/voucher/serial/payment mode/credit/debit/balance/due-date table. Item Wise Report has date range, download/print, and item/code/sales and purchase quantity/value columns.
- SharedLedger uses a two-pane view: a searchable shared-party list at left and a view-only ledger at right. The selected detail shows party name/type/balance, last-365-day filter, Download Ledger, and Date/Transaction Type/Transaction Number/Amount/Status table.
- Item create modal has Basic Details, an “Advance Details” grouping heading, Stock Details, Pricing Details, and Custom Fields. Basic Details has Product/Service, category, item name, sales price and With Tax, GST rate, unit, opening stock, and batching. Stock Details holds item code/barcode, HSN, measuring/alternative units, opening stock and as-of date, low-stock warning, description, and up to five image attachments. Pricing Details holds sales/purchase prices with tax toggles, GST rate, and discount on sales price. Custom Fields explains that custom item fields are created in Item Settings and shows an empty state when none exist. Nothing was saved or uploaded.
- Item detail splits a searchable item list from the detail panel and supports a negative-stock badge. Top actions include Adjust Stock, Edit, delete, and keyboard shortcuts. Item Details groups General Details, Pricing Details, and Stock Details including current stock/value and batching. Stock Details uses a date range, download/print and Date/Transaction Type/Quantity/Invoice Number/Closing Stock columns. Party Wise Report uses date range, download/print and party/sales/purchase quantity/value columns.
- Edit Item opens a sectioned modal like Create Item. The Basic Details page repeats item type/category/name/sale price/tax/unit/batching and presents Opening Stock as disabled, so stock changes stay in the stock-adjust workflow. The edit dialog was closed without modifying an item.
- Adjust Stock asks for date, Add or Reduce Stock, quantity, optional remarks, and displays a stock calculation summary. It was closed without saving.

### Reports and accounting

- Reports dashboard groups report tiles under GST, Transaction, Item, and Party. It supports favorites, category filtering, and a Find Report keyboard shortcut.
- GSTR-1 has a date selector, Download JSON, Email Excel, Print PDF, Invoice View, and tabs for Sales, Sales Return/Credit Note, and Purchase Return/Debit Note. Its table is tax/GSTIN/party/invoice oriented. The reference explains that users should verify exported data before filing; the app report is not itself a filing action.
- Stock Summary uses a favourite control, email/download Excel and print PDF, summary cards for stock value and quantity, category and date filters, and columns for Item Name, Batch Number, Item Code, Purchase Price, Selling Price, Stock Quantity, and Stock Value.
- Party Wise Outstanding uses party-category and date filters, All / To Collect / To Pay tabs, Excel/email/PDF actions, and a note that GSTIN, address, and custom fields are available in the Excel report. The visible columns are Name, Category, Contact Number, and Closing Balance.
- Cash & Bank overview includes total balance, cash in hand, bank accounts, unlinked transactions, Add New Account, Add/Reduce Money, and Transfer Money. Account detail provides holder/account metadata, update/share details, statement download, date filter, and transaction history.
- Add/Reduce Money asks for direction, current balance, date, amount, and optional remarks. Transfer asks for source, destination, current balance, date, amount, and optional remarks. Both dialogs were closed without saving.
- E-Invoicing register includes date, transaction scope, status filters, and columns Date, Transaction Number, Type, Party Name, Amount, E-Invoice Status, Ack Number.
- Automated Bills explains repeating invoices and reminders and offers Create Automated Bill. The composer previews schedule dates/count and assigns invoice numbers when generated.
- Expenses register has date and category filters, a reports menu, and Date, Expense Number, Party Name, Category, Amount columns. Its form has an Expense With GST switch, category, expense number, original invoice number, date, payment mode, note, line item entry, and total amount.
- Reminder settings contain broad switches for billing SMS/WhatsApp and owner payment alerts, expandable **To Party** and **To You** schedules, sales-invoice and purchase-invoice due reminders, low-stock alerts, and a daily summary. Settings were inspected but left unchanged.
- CA Reports Sharing provides an enable switch and selectable GST reports with scheduled monthly sharing information. It was not changed.
- Staff Management exposes Attendance & Payroll, Activity, and Manage User. The payroll landing page describes attendance/location and salary tools; some actions are gated. No plan purchase or user-management change was attempted.
- SMS Marketing is a promotion landing page with a top Create Campaign button, a marketing illustration and festival/discount template cards with Select Template actions. Campaign entry/sending was not attempted.
- Account settings combine editable profile fields, referral code entry, subscription details, and billing history with receipt downloads. Pricing uses an active-plan panel, monthly/yearly switch, plan comparison cards, Manage Active Subscriptions, and upgrade/sales CTAs. Refer & Earn has a referral banner, reward totals, Signed Up/Plan Purchased tabs, an empty state, and a three-step explainer. Help and Support embeds the help center. No profile, subscription, referral, or help action was submitted.
- Profit And Loss Report has a date range, Email Excel, Download Excel, Print PDF, and a two-column particulars/amount table covering sale, sale return/credit note, purchase, purchase return/debit note, payable/receivable tax, opening/closing stock, gross profit, other income, indirect expenses, and net profit.

### AI and scanning capability inventory

| Capability | What is confirmed | Parity status / next capture |
|---|---|---|
| Mira AI purchase-bill scan | Official help documents PDF/JPG/JPEG/PNG upload, extraction of supplier/party, items, HSN, tax and totals, review before save, stock updates on save, incomplete scans, and learned supplier/item corrections. The live dashboard displays the “Powered by Mira AI” panel with Create Sales and Create Purchase modes and a 5 MB limit. | In scope. Inspect the complete upload-to-review flow later with a non-sensitive sample only if the owner supplies one; never upload business records during reference inspection. Confirm the Create Sales mode's behavior because current official help documents purchase bills. |
| Mira AI on mobile | Official feature material describes photo capture or file upload on mobile; a later update documents scan-and-autofill on web/laptop too. | In scope. Capture mobile camera, permissions, and responsive review layouts alongside the purchase module. |
| AI invoice-theme designer | Official product pages describe prompt/preset/reference-image design assistance. In the paid account, Invoice Settings exposed Create Custom Theme and a manual sectioned theme editor; an AI prompt/reference-image control was not visible in that editor during this pass. | In-scope parity candidate; inspect eligibility/entry point and any gated state before implementing AI generation. Current manual theme editor is documented separately from the advertised AI capability. |
| myCashFlo AI collection follow-up | Official myBillBook marketing describes automated customer calls, recording payment commitments, repeated follow-up, and flags for risky overdues. | Adjacent product capability, not yet verified as a screen in this account. Inspect its availability, consent/telephony setup, and gate before deciding parity UI. |
| AI bookkeeping/reconciliation | Official product marketing mentions AI bank reconciliation and stock updates under “AI Powered Hissab Kitaab”; an operational flow has not been inspected. | Candidate for a later reference pass; do not infer the interface or behavior from marketing copy. |
| Barcode scanning | Available while adding items to sales/POS; this is product/barcode recognition, not an AI capability. | Match as a separate scanning workflow. |

## Business rules to carry through the visual clone

- To Collect is the unpaid balance of **delivered** invoices only. Undelivered invoices must not be included.
- Total Collected reflects only invoices explicitly marked **Paid**. Do not infer collection from delivery or invoice creation.
- The client portal must remain optional. Every public invoice URL should render a view/download experience without a customer login. Delivery should be recordable from the public URL under the existing VanyaBill delivery workflow.
- Preserve paid/partial/unpaid, delivery, invoice, and stock state independently; changing one should not silently imply another.
- Existing VanyaBill-only enhancements must remain discoverable and use the same component styling as the parity screens.

## Implementation sequence

1. Finish reference capture for each Sales flow's detail, conversion, and edit/payment actions.
2. Finish the item create sub-tabs and edit form; compare the current VanyaBill draft for parties with the paid reference.
3. Capture Purchases and reports in remaining depth, including representative transaction and stock/party report detail screens.
4. Inspect remaining accounting, business-tool, and Settings pages; note gated screens without enabling plans, changing settings, or transmitting account data.
5. Complete a local VanyaBill screen inventory and compare each current screen against the map. Implement one module at a time while retaining enhancements; deliver desktop and phone/tablet layouts together for each module.
6. When a reference action is gated, recreate the styled upgrade state locally and preserve the ability to reach VanyaBill-specific enhancements.
7. At each module boundary, update `PRODUCT_PROGRESS.md`, review desktop and phone/tablet layouts in the local app, and keep the parity branch/PR reviewable. Do not merge without the user's approval.
8. Implement the confirmed purchase scan flow after capturing its full review state; keep manual purchase entry available. Add other AI capabilities only after their actual UI and limits are verified.
9. Keep offline/PWA expansion a separate open decision; browser access remains the default.

## Remaining product review decisions

- Review the proposed AI feature set after the scan, theme, collection, and reconciliation entry points are mapped. No further AI scope decision is needed before finishing the reference inventory.
- Review separate GST filing and installable-web-app proposals independently; neither is part of the parity build.

---

## Complete Visual Shell & Module Blueprint (Verified Plus Plan Walkthrough, 2026-12-10)

### 1. Exact Visual Shell & "Backdrop + Windowed Boxes" Design Tokens

- **Outer App Backdrop (`.layout` / `.app-component`):**
  - Full-viewport flex shell (`padding: 8px; gap: 8px; background: #f0f1f3; height: 100dvh`) exposing the cool gray backdrop cleanly between and around the left navigation window and right main content window.
- **Left Navigation Window (`.sidebar`):**
  - Fixed `width: 240px; border-radius: 8px; border: 1px solid #e0e2e7; background: #0c1526;` (App theme) with `#1d2646` footer band (`border-radius: 0 0 7px 7px`).
  - Business Header card (`border-radius: 8px`) with circular avatar + Business Name + Phone.
  - Split Quick Action pill (`height: 32px; border-radius: 50px; background: #dbd8f5; color: #292d35`, right chevron `#f1f0fc`).
  - Active menu item `.nav-btn.active` uses `border-radius: 100px; background: #2b386a; color: #ffffff`. Open accordion group `.nav-group.expanded` wraps children in `background: rgba(41, 45, 53, 0.45); border-radius: 8px; padding: 2px 4px 6px;` with `border-radius: 100px` sub-buttons.
- **Right Main Content Window (`.main`):**
  - Single framed white window (`flex: 1; border-radius: 8px; border: 1px solid #e0e2e7; background: #ffffff; box-shadow: 0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.1); display: flex; flex-direction: column; overflow: hidden;`).
  - Pinned top header (`.topbar`, `min-height: 50px; padding: 0 18px; border-bottom: 1px solid #e0e2e7; background: #ffffff`) + independently scrollable inner workspace (`.main-scroll`, `flex: 1; overflow-y: auto; padding: 16px`).
- **Inner Cards, Tables & Interactive Tokens:**
  - **Primary Brand Accent:** `#4c3cce` (`4px`–`6px` radius buttons); **Secondary:** `#ffffff` with `1px solid #d9d4d4` border; **Focus ring:** `border-color: #948ae2; box-shadow: 0 0 0 2px #dbd8f5`.
  - **KPI Filter Cards:** Default `#ffffff` + `1px solid #e0e2e7`; Hover `#948ae2`; Selected `1px solid #4c3cce; background: #f1f0fc`.
  - **Financial Overview Cards:** Directional pastel gradients (`To Collect`: `#bbffce → #ffffff`, `To Pay`: `#ffd9d9 → #ffffff`, `Cash/Bank/Collected`: `#e0f0ff → #ffffff`) inside `1px solid #e0e2e7; border-radius: 8px`.
  - **Tables:** Header `#f7f7f7`, `border-radius` top corners `7px`, cell padding `9px 12px`, `1px solid #e0e2e7` hairline dividers.
  - **Mobile `<768px` Advantage Over Reference:** Collapse `.sidebar` into an off-canvas slide-over drawer + sticky `.mobile-shell-bar` with `@supports (padding-top: env(safe-area-inset-top))` so iOS Safari/PWA notches never clip headers (avoiding the reference app's desktop-fixed `240px` squeeze at `390px` width).

### 2. Full Module Parity & Enhancement Matrix (Plan-Accessible Modules)

| Phase / Priority | Module & Reference Route | Core Features, Columns & Forms to Match | Billeez / VanyaTraders Enhancements Retained |
|---|---|---|---|
| **Done (Phase 1–2)** | Shell, Dashboard, All Parties, Inventory, Sales Invoices, Purchases, Payment Out, Expenses, Core Reports, Settings → Manage Users | Backdrop + windowed boxes, charts & eye toggle, unified `VT/IN/` numbering, `+7 days` default due date, Edit/Duplicate/Cancel, inline Party portal toggle, multi-role RBAC + phone login, Gemini AI key gating | Client Portal orders & reservation, OTP & Paper Delivery confirmation, Label Printing Costs, Offline IndexedDB + Tailscale Sync |
| **Phase 3A (Sales Suite)** | `Quotation` detail/composer, `Payment In` (`/vouchers/payment_in`), `Sales Return` (`/vouchers/credit_note`), `Credit Note` (`/vouchers/credit_memo`), `Delivery Challan` (`/vouchers/delivery_challan`), `Proforma Invoice` (`/vouchers/proforma`), `SharedLedger` (`/home/shared-ledger`) | Invoice-linked returns & credit notes, `Payment In` multi-invoice settlement calculator (`Payment In Discount`), non-financial Dispatch Challans, open filter chips, SharedLedger split-pane | Public share links + Delivery confirmation on Challan/Proforma |
| **Phase 3B (Purchases Suite)** | `Purchase Return` (`/vouchers/debit_note`), `Debit Note` (`/vouchers/debit_memo`), `Purchase Orders` (`/vouchers/purchase_order`), Supplier `Payment Out` allocation | Link returns/debit notes to original purchase invoices with stock reversal, PO `Valid Till` conversion to Purchase Invoice | Gemini AI Purchase Scan autofill across PO/Purchase Invoice |
| **Phase 3C (Cash, Reports & Settings)** | `Cash & Bank` (`/home/cash-bank`), Full `Reports Hub` (`GSTR-1`, `GSTR-2`, `GSTR-3B`, `Profit & Loss`, `Balance Sheet`, `Daybook`, `Receivable Ageing`, `Bill Wise Profit`), `Invoice Settings` & `Print Settings` live theme previewers, `Automated Bills` | Cash in hand vs bank account ledgers + transfers; GST JSON & Excel exports; A4 & 2"/3" thermal print theme configurators; recurring automated invoice schedules | Live net profit including Label Printing & Delivery margins; local print/PDF with zero external dependency |
| **Phase 4 (POS & Tools)** | `POS Billing` (`/pos` keyboard-first counter mode), `Staff Management` (`Activity` log, Attendance/Payroll — plan-gated shell in Plus), `E-Invoicing`, `Reminders`, `CA Reports Sharing`, `SMS Marketing` | Multi-bill held screens (`Ctrl+1..B`), barcode scan focus (`F1`), tender & split payments (`F6`/`F7`), CA report schedule toggles | Offline POS queueing into IndexedDB outbox |
| **Phase 5 (Commercial SaaS)** | Multi-Tenant **Super Admin Portal** + **Sales Team CRM** (`FUTURE_REWRITE_ARCHITECTURE.md`) | Super Admin tenant provisioning, per-business Gemini AI key & plan entitlement switches, subscription lifecycle billing (Razorpay), Sales Team lead entry & follow-ups | Seamless migration path from Phase 1–4 SQLite JSON exports into multi-tenant Postgres |
