# VanyaBill — AI Engineering Handoff & Architecture Guide

Last Updated: 2026-12-09 (Asia/Kolkata)
Active Branch: `codex/sales-invoice-flow`

> **Purpose:** This living document gives any AI assistant or developer the exact current state, file map, database schema, run/test commands, known bugs, and next tasks so work can continue seamlessly across tools.

---

## 1. Quick Start & Verification Commands

- **Start local server:** `./start_mac.sh` (runs `python3 app.py` on `http://127.0.0.1:8080`)
- **Run syntax checks:**
  - `python3 -m py_compile app.py scripts/*.py tests/*.py`
  - `node --check static/app.js`
- **Run tests:** `python3 -m unittest discover -s tests -v` (requires loopback socket permission; uses an isolated temp DB)
- **Local database:** `data/vanyabill.db` (SQLite WAL mode, git-ignored; back up before schema or data migrations)

---

## 2. Current Codebase Map

| File | Lines | Responsibility | Notes |
|---|---:|---|---|
| `app.py` | 1682 | Monolithic stdlib HTTP server (`ThreadingHTTPServer`), SQLite schema/migrations, auth, REST API | Target for modular split into `vanyabill/` package |
| `static/index.html` | 15 | Minimal SPA shell | Needs PWA manifest & ES-module script entry |
| `static/styles.css` | 789 | Desktop + responsive styles | Needs mobile/tablet polish per module |
| `static/app.js` | 2424 | Monolithic vanilla JS SPA, printable templates, all views | Target for ES-module split (`static/js/...`) |
| `scripts/import_mybillbook_sales.py` | 131 | Idempotent CSV importer for myBillBook sales summaries | Loaded 786 records into `imported_sales_summaries` |
| `scripts/import_mybillbook_invoice_pdfs.py` | 430 | `pdftotext`-based PDF parser for myBillBook sales invoices | Parsed 672 PDFs; 114 failed/missing in `mybillbook_invoice_pdf_failures.csv` |
| `tests/test_app.py` | 105 | End-to-end API workflow test (auth, product, bill, client order, quote, report) | Expand per new module |

---

## 3. Current Database State (`data/vanyabill.db`)

- `settings`: 28 keys (business profile, bank/UPI, sequences `b2b_seq`, `b2c_seq`, `quote_seq`, `order_seq`)
- `users`: 2 seeded accounts (`admin`, `client1`)
- `customers`: 0 rows (parties UI currently synthesizes invoice-only parties from `bills` + `imported_sales_summaries`)
- `products`: 4 demo SKUs (`VS-200ML-24`, `VS-250ML-24`, `VS-500ML-24`, `VS-1000ML-12`)
- `bills` / `bill_items`: 2 demo bills / 4 lines
- `client_orders` / `client_order_items`: 2 demo orders / 4 lines
- `imported_sales_summaries`: 786 imported myBillBook sales summaries (`VT/IN/24-25/...` and `VT/IN/25-26/...`)
- `imported_sales_invoice_details`: 672 parsed invoice PDF payloads (`seller.name = "Vanya Traders"`); **114 missing/failed**
- `quotations`, `quotation_items`, `manufacturer_costs`: 0 rows

---

## 4. Known Bugs & Gaps to Fix

1. **`stock_ledger` `CHECK` constraint bug on invoice edit:**
   - `app.py` defines `CHECK(change_type IN ('ADD', 'SALE', 'RESERVE', 'RELEASE', 'ADJUSTMENT'))`.
   - `PUT /api/bills/<id>` inserts `'INVOICE_EDIT_RESTORE'` and `'INVOICE_EDIT_SALE'`, which fails SQLite's `CHECK` constraint when editing an invoice with product-linked items.
2. **B2B / B2C split in Sales Invoices:**
   - Currently split into separate `B2B` and `B2C` creation actions and serials (`B2B-YYYY-0001` vs `B2C-YYYY-0001`).
   - Target behavior: unified Sales Invoice stream (`VT/IN/...` configurable prefix), auto-marking B2B when buyer has a GSTIN (with manual toggle), defaulting to B2C.
3. **114 Missing Historical Sales PDFs & Empty Master Tables:**
   - Source PDFs for the 114 failed invoices exist locally in `~/Downloads/downloaded-invoices`.
   - `customers` and `products` need to be populated from the 786 imported invoices; demo bills/orders must be cleared after DB backup.
4. **Unbuilt Sidebar Stubs:**
   - ~15 myBillBook sidebar entries currently trigger `openUnbuiltModule(...)` toast placeholders.
   - Phase 1 hides unbuilt stubs behind an optional Settings toggle while building **Purchase Invoices**, **Payment Out**, **Expenses**, **Gemini AI Bill Scan**, and **Offline PWA + Tailscale Sync**.

---

## 5. Agreed Product Decisions (2026-12-09)

See [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md) for the step-by-step execution plan and [`FUTURE_REWRITE_ARCHITECTURE.md`](./FUTURE_REWRITE_ARCHITECTURE.md) for the post-validation commercial SaaS rewrite blueprint.
