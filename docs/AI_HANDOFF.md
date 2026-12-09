# VanyaBill — AI Engineering Handoff & Architecture Guide

Last Updated: 2026-12-09 (Asia/Kolkata)
Active Branch: `codex/sales-invoice-flow`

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
| `vanyabill/auth.py` | PBKDF2 password hashing & bearer session validation | `hash_password`, `verify_password`, `require_auth` |
| `vanyabill/pdf_extract.py` | Zero-dependency pure-Python PDF layout extractor (with `pdftotext` fallback) | Handles PDF 1.5 `/ObjStm` + `/ToUnicode` CMaps |
| `vanyabill/routes_sales.py` | `/api/bills`, `/api/quotations`, `/api/public/...` | Unified invoice numbering (`VT/IN/26-27/...`) + GSTIN/toggle B2B/B2C classification |
| `vanyabill/routes_inventory.py` | `/api/products`, `/api/stock-ledger`, `/api/orders` | Stock reservation, accept/reject client orders, manual stock adjustments |
| `vanyabill/routes_parties.py` | `/api/customers`, `/api/clients` | Supports `party_role` (`CUSTOMER`, `SUPPLIER`, `BOTH`) and `PUT /api/customers/<id>` |
| `vanyabill/routes_reports.py` | `/api/reports`, `/api/dashboard`, `/api/manufacturer-costs`, `/api/settings` | Reports + CSV export + settings (`invoice_prefix`, `gemini_api_key`, `show_roadmap_modules`) |
| `vanyabill/server.py` | `VanyaBillHandler` HTTP server + static ES module MIME serving | Serves `static/` and dispatches `/api/*` |
| `static/index.html` | SPA entry HTML loading `/js/main.js` as ES module | Clean shell |
| `static/js/state.js` | Shared reactive state, `api()`, `toast()`, `openModal()`, `copyLink()` | Central client helpers |
| `static/js/print.js` | Printable tax invoice, paper slip, quotation, and imported PDF views | Includes paise-preserving `numberToIndianWords()` |
| `static/js/views/*.js` | Focused UI views (`dashboard`, `sales`, `inventory`, `parties`, `reports`, `settings`, `client`) | Unified Sales Invoice composer & clean sidebar |
| `static/js/main.js` | App shell, navigation, auth, keyboard shortcuts, `window` bindings | Hides unbuilt stubs unless `show_roadmap_modules === "1"` |
| `scripts/import_mybillbook_sales.py` | Idempotent CSV importer for myBillBook sales summaries | Loaded 786 records into `imported_sales_summaries` |
| `scripts/import_mybillbook_invoice_pdfs.py` | PDF parser for all 6 myBillBook item table variants | Uses `vanyabill.pdf_extract` (no external binary required) |
| `scripts/backfill_masters_from_imports.py` | Idempotent master data extractor (`customers`, `products`) + demo cleanup | Populated 136 buyers & 33 products from the 786 PDFs |
| `tests/test_app.py` | End-to-end API workflow tests | Covers auth, orders, unified invoices, delivery OTP/paper, invoice edit, quotes, reports |

---

## 3. Current Database State (`data/vanyabill.db`)

- `imported_sales_summaries`: **786** sales records
- `imported_sales_invoice_details`: **786/786** parsed invoice PDFs (`0` missing, `0` empty item lists)
- `customers`: **136** unique buyers extracted from imported invoices
- `products`: **33** unique products extracted with HSN, unit, GST%, and latest selling price (`stock_qty = 0` ready for opening stock / purchases)
- `bills`, `client_orders`, `stock_ledger`: **0** (demo bills/orders cleared for go-live)
- `users`: 2 seeded accounts (`admin`, `client1`)

---

## 4. Completed in Step 1 (2026-12-09)

1. Built pure-Python PDF layout extractor (`vanyabill/pdf_extract.py`) and updated `scripts/import_mybillbook_invoice_pdfs.py` to handle all 6 myBillBook table formats (`TAX INVOICE` & `BILL OF SUPPLY`, with/without `HSN`, `DISC.`, `TAX`). Imported all **786/786** PDFs from `~/Downloads/downloaded-invoices` with 0 failures and 0 empty item rows.
2. Backfilled **136** unique customers and **33** unique products via `scripts/backfill_masters_from_imports.py --clear-demo` after backing up `data/vanyabill.db`.
3. Fixed `stock_ledger.change_type` `CHECK` constraint migration in `vanyabill/db.py` so `PUT /api/bills/<id>` invoice editing works cleanly.
4. Unified Sales Invoices onto a single configurable sequence (`invoice_prefix` = `VT/IN/26-27/`, `invoice_seq`), auto-marking `B2B` when `customer_gstin` is present (with manual toggle, defaulting to `B2C`), and unified primary Selling Price + optional Wholesale/B2B price.
5. Modularized backend (`vanyabill/*.py`) and frontend (`static/js/*.js`) and hid unbuilt sidebar stubs behind `show_roadmap_modules` in Settings.

---

## 5. Next Steps (Step 2 onward)

- **Step 2:** Add `Suppliers` (`party_role`), `Purchase Invoices` (auto-adding stock + input GST), `Payment Out`, `Expenses` (categorized, optional GST, label cost integration), and **Gemini API key** bill/photo scan & autofill (`POST /api/ai/scan-bill`) with mandatory review-before-save.
- **Step 3:** Add Offline-first PWA (`manifest.json`, `sw.js`, `IndexedDB`) + Tailscale MagicDNS HTTPS setup + two-way Mac sync (`MOB-xxx` temporary numbers reassigned on sync).
- **Step 4:** Expand Reports (Purchases, Expenses, GST ITC summary), audit mobile/tablet fidelity across every screen, and run full verification.

See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) and [`FUTURE_REWRITE_ARCHITECTURE.md`](./FUTURE_REWRITE_ARCHITECTURE.md) for full details.
