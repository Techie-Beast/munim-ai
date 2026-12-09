# VanyaBill — Phase 1 Implementation Plan (Personal-Use Launch)

Updated: 2026-12-09 (Asia/Kolkata)

## Goal

Ship a reliable, daily-usable local-first billing, inventory, purchases, expenses, and client-portal app for **Mac + iPhone/Android (offline PWA synced over Tailscale HTTPS)** ASAP for personal business use, while keeping the codebase modular and documented for future commercial productization.

---

## Agreed Architecture & Product Rules

1. **Zero-Build Runtime (Phase 1):**
   - Backend: Python 3.12 stdlib HTTP server + SQLite WAL (`vanyabill/` modular package + thin `app.py` entry point).
   - Frontend: Vanilla JS ES modules (`static/js/...`) + CSS + PWA (`manifest.json`, `sw.js`, `IndexedDB`). No Node/npm build step required.
2. **Unified Sales Invoices:**
   - Single Sales Invoice sequence (configurable prefix/FY, e.g. `VT/IN/26-27/0001`).
   - Auto-classify as `B2B` when the buyer has a GSTIN (with an explicit B2B/B2C toggle), defaulting to `B2C`.
   - Single primary Selling Price per item, with an optional wholesale/B2B price override.
3. **Purchases, Expenses & Parties:**
   - `Parties` supports `Customer`, `Supplier`, and `Both`.
   - `Purchase Invoices`: linked to Suppliers, adds stock to `products` + `stock_ledger`, records input GST and payment status.
   - `Payment Out`: record supplier payments against purchase invoices / party balance.
   - `Expenses`: categorized business expenses (rent, transport, utilities, label printing, etc.) with optional GST. Preserve existing `manufacturer_costs` / label printing data cleanly.
4. **Gemini AI Bill Scan & Autofill:**
   - User-configured **Gemini API key** (Google AI Studio) in Settings to extract supplier, items, HSN, GST, and totals from uploaded Purchase/Expense PDFs or photos (`5 MB` limit) into a mandatory **review-before-save** screen.
   - Local `pdftotext` / regex fallback when offline or when no API key is configured.
5. **Offline-First Mobile PWA + Tailscale HTTPS Sync:**
   - Served over **Tailscale MagicDNS HTTPS** (`tailscale serve`) so iOS Safari and Android Chrome can install the PWA with zero certificate installation.
   - Phone stores full catalog, parties, recent sales/purchases/expenses in `IndexedDB`.
   - **Admin Field Mode:** offline-created invoices receive temporary device IDs (e.g., `MOB-001`) and are reassigned sequential invoice numbers on two-way sync with the Mac. Mac wins on stock/edit conflicts and records a sync conflict log.
   - Manual JSON sync bundle export/import retained as a backup path.
6. **Clean Active Navigation:**
   - Active Phase 1 menu: Dashboard, Sales Invoices, Quotations, Purchase Invoices, Payment Out, Expenses, Parties, Inventory, Reports (GST / Sales / Purchase / Stock / Party), Client Orders, Delivery OTP / Paper Bill, Label Printing Costs, and Settings.
   - Unbuilt future myBillBook modules are hidden behind an optional **"Show Roadmap / Coming Soon Modules"** toggle in Settings.

---

## Step-by-Step Execution Plan

### Step 1: Data Correction, Master Backfill & Code Modularization
1. **Database Backup:** Snapshot `data/vanyabill.db` before making any data changes.
2. **Fix 114 Missing Sales PDFs:** Inspect PDFs in `~/Downloads/downloaded-invoices`, update `scripts/import_mybillbook_invoice_pdfs.py` to handle their format/filenames/OCR fallback, and import all remaining missing details into `imported_sales_invoice_details`.
3. **Backfill Masters & Clean Demo Data:**
   - Create an idempotent backfill script (`scripts/backfill_masters_from_imports.py`) to populate `customers` (buyers from the 786 imported sales invoices) and `products` (distinct items, HSN, GST rate, unit, last selling price).
   - Remove the 2 demo bills (`B2B-2026-0001`, `B2B-2026-0002`), 2 demo client orders, and 4 demo SKUs (unless matched to real items), keeping `imported_sales_summaries` and `imported_sales_invoice_details` intact.
4. **Fix `stock_ledger` Constraint & Unify Sales Invoices:**
   - Migrate `stock_ledger` schema cleanly to allow `'INVOICE_EDIT_RESTORE'`, `'INVOICE_EDIT_SALE'`, `'PURCHASE'`, and `'PURCHASE_EDIT'` change types.
   - Update invoice creation/editing/settings to use a single unified Sales Invoice sequence + GSTIN/toggle B2B/B2C classification + primary selling price with optional wholesale override.
5. **Modularize Backend & Frontend:**
   - Split `app.py` into focused modules (`vanyabill/db.py`, `vanyabill/auth.py`, `vanyabill/routes_sales.py`, `vanyabill/routes_inventory.py`, `vanyabill/routes_parties.py`, `vanyabill/routes_reports.py`, etc.) keeping `python3 app.py` and `./start_mac.sh` identical.
   - Split `static/app.js` into ES modules (`static/js/api.js`, `static/js/state.js`, `static/js/print.js`, `static/js/views/...`) while hiding unbuilt stubs behind the Settings roadmap toggle.

### Step 2: Purchases, Payment Out, Expenses & Gemini Bill Scan
1. Add DB tables (`purchase_invoices`, `purchase_items`, `payments_out`, `expenses`, plus `party_role` on `customers`).
2. Implement backend endpoints & UI (desktop + mobile/tablet) for:
   - Parties (`Customer`, `Supplier`, `Both`)
   - Purchase Invoices (stock increment + `stock_ledger` `PURCHASE` entry + input GST)
   - Payment Out (supplier balance settlement)
   - Expenses (category register + GST toggle + label printing cost integration)
3. Implement Gemini API scan endpoint (`POST /api/ai/scan-bill`) + Settings API key storage + review-before-save UI + offline PDF text fallback.

### Step 3: Offline-First PWA & Mac Two-Way Sync
1. Add `static/manifest.json` and `static/sw.js` for installable PWA shell caching.
2. Build `static/js/offline_db.js` (IndexedDB mirror of products, parties, bills, purchases, expenses, and an outbox mutation queue).
3. Build backend sync API (`GET /api/sync/snapshot`, `POST /api/sync/push`) handling `MOB-xxx` temporary IDs -> sequential invoice numbers, stock reconciliation, Mac-wins conflict resolution, and sync audit log.
4. Add Tailscale HTTPS helper docs/script (`start_tailscale.sh`) and sync status banner in UI.

### Step 4: Reports, Mobile Fidelity & Go-Live Verification
1. Expand Reports for Sales, Purchases, Expenses, Stock Summary, Party Outstanding, and GST Summary (Sales GST vs Purchase ITC).
2. Audit desktop + iPhone/Android viewport layouts across every active view.
3. Expand `tests/test_app.py` to cover unified sales, invoice editing, purchases, expenses, sync, and permissions.
4. Update `docs/AI_HANDOFF.md` and `docs/PRODUCT_PROGRESS.md` with verification results.
