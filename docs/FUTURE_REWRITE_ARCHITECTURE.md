# VanyaBill — Future Commercial SaaS Rewrite Architecture

Updated: 2026-12-09 (Asia/Kolkata)

> **Purpose:** Phase 1 keeps VanyaBill zero-build (Python stdlib + SQLite + Vanilla ES Modules) so it ships ASAP for personal business use. Once validated in daily operations and ready to market as a multi-tenant commercial product, this document defines the recommended target stack, architecture, and migration path.

---

## 1. Why Rewrite / Upgrade Before Commercial Launch

| Limitation in Phase 1 (Local-First) | Commercial SaaS Requirement |
|---|---|
| Single SQLite file (`data/vanyabill.db`) on one Mac | Multi-tenant cloud DB with strict tenant isolation |
| Hand-rolled `BaseHTTPRequestHandler` & raw SQL | Typed API framework, OpenAPI docs, migrations, rate limiting |
| Custom IndexedDB + JSON sync protocol | Battle-tested offline-first sync engine with conflict resolution |
| Vanilla `innerHTML` string templates | Component framework with XSS-safe rendering, state management, and native-grade mobile UX |
| Single admin + client login model | Multi-user RBAC (Owner, Accountant/CA, Billing Staff, Warehouse, Client Portal) |
| Local Gemini API key per user | Server-proxied metered AI credits, plan entitlements, and billing (Razorpay/Stripe) |

---

## 2. Recommended Target Tech Stack

### Option A (Best Balance for AI-Assisted Development & Speed to Market)
- **Web & PWA Frontend:** **TypeScript + React (Next.js or Vite + React)** + **Tailwind CSS** + **shadcn/ui**
  - Why: Highest ecosystem support, accessible keyboard-first POS/billing grids, strict type safety for GST/tax math, easy PWA packaging.
- **Mobile Apps (iOS & Android):** **Capacitor** wrapping the React app (or **React Native / Expo** if deep Bluetooth thermal printer SDKs are needed).
  - Why: Share 90%+ business logic and UI with web; publish directly to Apple App Store & Google Play Store; access native camera, share sheet, and Bluetooth ESC/POS thermal printers.
- **Backend API:** **Python (FastAPI + SQLAlchemy/Alembic + Pydantic)** OR **TypeScript (NestJS / Hono / Fastify + Drizzle/Prisma)**
  - **Recommended:** **FastAPI (Python)** if keeping Python GST/PDF/AI parsing logic (`pypdf`/`pdfplumber`/Gemini SDK), OR **TypeScript (Hono/Fastify + Drizzle)** for shared end-to-end types (`tRPC` / `Zod`) with the React frontend.
- **Database & Auth:** **PostgreSQL** (with `tenant_id` Row-Level Security / RLS) + **Redis** (jobs, OTP rate limits, recurring invoice queues).
- **Offline-First Sync Engine:** **PowerSync** or **ElectricSQL** (Postgres ↔ on-device SQLite/IndexedDB sync) instead of maintaining custom sync protocols.
- **Background Jobs & Notifications:** Celery/ARQ (Python) or BullMQ (Node) for WhatsApp/SMS invoice reminders, scheduled CA GST exports, and recurring invoices.
- **Integrations for Indian Commercial Launch:**
  - **GST / GSP Partner API** (ClearTax / Masters India / Sandbox.co.in) for E-Invoice IRN, E-Way Bill, and GSTR-1/2B/3B reconciliation.
  - **Payments:** Razorpay / Cashfree (UPI QR dynamic links on invoices + SaaS subscription billing).
  - **Messaging:** WhatsApp Business API + SMS DLT templates for invoice links & delivery OTPs.

---

## 3. Target Multi-Tenant Domain Model

Every core table adds `organization_id` (UUID) + `branch_id` (optional godown/branch) + `updated_at` / `deleted_at` (soft deletes for offline sync):
- `organizations`, `branches`, `users`, `memberships` (role: `owner`, `manager`, `cashier`, `ca_readonly`, `client`)
- `parties` (`customer`, `supplier`, `both`, credit limit, opening balance, GSTIN, state code)
- `items`, `item_batches` (optional batch/expiry), `stock_ledger` (immutable append-only)
- `vouchers` + `voucher_lines` (unified double-entry friendly model for Sales Invoice, Purchase Invoice, Quotation, Credit Note, Debit Note, Delivery Challan)
- `payments` + `payment_allocations` (many-to-many settlement of Payment In / Payment Out against vouchers)
- `expenses`, `cash_bank_accounts`, `ledger_entries`
- `ai_extractions` (scan audit trail, raw file object-store key, extracted JSON, human approval timestamp)

---

## 4. Phased Migration Strategy (Zero Disruption)

1. **Preserve Data Portability:** Keep Phase 1 SQLite schemas clean and exportable (JSON + CSV) so your own Vanya Traders ledger migrates cleanly into the SaaS Postgres schema.
2. **Validate Workflows Personally First:** Use Phase 1 for 1–3 months in daily operations to discover real pain points (tax rounding, thermal/A4 print tweaks, partial payments, stock adjustments, sync edge cases).
3. **API-First Cutover:** Replace backend routes module-by-module behind stable JSON contracts, then swap the frontend views onto React + TypeScript + PowerSync.
4. **Commercial Hardening:** Add automated GST calculation test vectors (intra-state CGST+SGST, inter-state IGST, credit notes, rounding), audit logs, encrypted backups, and subscription feature gating before onboarding external paying businesses.
