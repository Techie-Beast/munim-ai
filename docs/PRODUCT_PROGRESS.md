# VanyaBill product replication progress

Updated: 2026-12-08 (Asia/Kolkata)

## Working agreement

- Keep VanyaBill-specific inventory, customer portal, label-cost, delivery, and local-data features available while matching the reference UI.
- Separate speculative AI, GST filing, and installable-web-app initiatives from the myBillBook replication work.
- Do not merge preview work. Leave review requests open for product-owner approval.
- Do not submit or alter reference invoices while inspecting screens.

## Reference flow inspected

### Sales invoices

- Sales invoice list includes summary cards for total, paid, unpaid, and cancelled, then date/search filters, bulk actions, and a create-invoice action.
- Each invoice row opens a dedicated invoice view. The last-column overflow menu includes Edit, Edit History, Duplicate, Issue Credit Note, Cancel Invoice, and Delete.
- The invoice view includes an invoice preview, payment status, PDF download/print, e-way bill/e-invoice actions, a Record Payment action, and a payment-history panel.
- The edit screen retains the existing customer, invoice number/date/due date, item quantities and prices, tax, notes/terms, bank details, QR, discount/charges, rounding, payment, and signature controls.
- Record Payment opens a separate form with received amount, discount, payment date, mode, notes, and a live balance calculation. The form was inspected and closed without saving.

### Parties, inventory, and navigation

- Parties is a register with All Parties, To Collect, and To Pay summaries, search, bulk actions, and Create Party. Selecting a party opens a side-by-side workspace with Transactions, Profile, Ledger, and Item Wise Report tabs.
- Items has stock-value, low-stock, and expiring-item summaries; item search supports name, HSN, SKU, IMEI, batch, serial, and custom fields. Item details use a side workspace with Item Details, Stock Details, and Party Wise Report, plus Adjust Stock and Edit actions.
- The reference Godown entry is a multi-location upsell. It was not enabled.
- Sales navigation includes Sales Invoices, Quotation / Estimate, Payment In, Sales Return, Credit Note, Delivery Challan, and Proforma Invoice. Purchases includes Purchase Invoices, Payment Out, Purchase Return, Debit Note, and Purchase Orders.
- Reports groups GST, transaction, item, and party reports, including GSTR-1, GSTR-2, GSTR-3B, Sales Summary, Daybook, Stock Summary, Party Statement, and Party Wise Outstanding.
- Cash & Bank shows total balance, cash in hand, bank accounts, unlinked transactions, account actions, and transaction history. Expenses is a date and category filtered register with Create Expense.
- The reference account currently has an expired-plan prompt. Create Party and report detail actions were gated by an upgrade/paywall prompt, so those flows were not explored beyond their visible entry points. No subscription settings were changed.
- Settings exposes Account, Manage Business, Invoice Settings, Print Settings, Manage Users, Reminders, CA Reports Sharing, Pricing, Refer & Earn, Help And Support, and Logout.
- Invoice Settings includes selectable invoice themes, color/theme settings, and options for showing party balance, free item quantity, item descriptions, alternate units, phone number, invoice time, price history, party details, item-table columns, and miscellaneous details. Print Settings has Compact/Advanced/Simple/Classic layouts, paper sizes, logo upload, and visibility options.
- Subscription access is expired on the reference account. This gated some create/report screens; subscription plans were left untouched.

### VanyaBill customer portal

- The existing client view is a compact catalog with SKU, product description, available stock, price, GST, per-unit delivery, and quantity controls. It explains that placing an order reserves stock.
- The catalog loaded successfully with the local demo client. The My Orders & OTP navigation control did not change the visible screen during manual inspection; this needs an interaction check/fix before treating order history as verified.
- No order was placed and no local business data was changed during the portal inspection.
- The local admin All Parties screen currently separates portal logins from saved customers and does not yet have the reference balance tabs or per-party transaction/profile/ledger workspace.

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
- Parties list, party detail, and create/edit (reference creation gated by the expired-plan prompt); local customer login/portal interactions.
- Items detail/create/edit, stock adjustment, and category/filter behavior (reference item detail observed; create form not reached).
- Quotations, payment-in, delivery challan, credit-note, and sales-return reference flows.
- Client portal catalog, order placement, reservation, order review/accept/reject, and delivery OTP screens.
- VanyaBill-only enhancements: client orders, label printing costs, public links, delivery confirmation, and stock-on-the-fly.
- Settings, business identity, invoice numbering, taxes, bank/UPI, signature, and print styling.

## Separate open decisions

These are product proposals, not part of myBillBook parity. Keep each on its own preview branch and draft review request; do not merge without approval.

- **AI assistance:** Decide which tasks to assist first (for example, OCR/import, item/customer matching, anomaly checks, or plain-language reporting), which data may be sent to an AI provider, and what requires human confirmation. Keep the default local/private path explicit.
- **GST filing:** Decide filing scope, supported returns, data source, validation rules, filing-provider/API approach, credential storage, and explicit approval before any submission. Treat filing as an open decision pending current official requirements and qualified review.
- **Cross-platform web app:** Decide whether to evolve the existing browser app into a responsive installable PWA, how offline writes/sync/conflicts should work, and whether a hosted multi-tenant service is in scope. Browser access should remain the default; no separate native download is assumed.

## Review actions for the product owner

- Review invoice row/detail/edit/payment behavior and approve any remaining field/visual differences.
- Choose the first client/party/inventory flow to prioritize if the observed reference differs materially from existing VanyaBill behavior.
- Decide the AI task and data boundary, if any.
- Decide whether GST filing should be read-only preparation, return generation, or provider-assisted submission.
- Decide whether the web app should support offline use and install prompts in the first PWA preview.
