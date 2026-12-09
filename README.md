# VanyaBill — Local-First B2B & B2C Billing, Inventory & Client Portal

A zero-dependency, local-first billing, inventory, quotation, and client order management app built for **macOS** (and ready for **Docker / Cloud** later).

## Quick Start on Mac

1. Unzip `vanyabill-mac.zip` and open **Terminal** inside the `vanyabill-mac` folder.
2. Run:
   ```bash
   chmod +x start_mac.sh
   ./start_mac.sh
   ```
3. Your browser opens automatically at `http://127.0.0.1:8080`.

> **Data Persistence:** All bills, inventory, quotations, and client orders are stored locally in `data/vanyabill.db` (SQLite WAL mode). Restarting the app never overwrites your data.

## Default Demo Accounts

- **Admin:** `admin` / `admin123`
- **Client Portal:** `client1` / `client123`

*(Change passwords or create new client logins under **Customers & Logins**.)*

## Key Features

- **Separate B2B & B2C Billing:** Distinct serial sequences (`B2B-YYYY-0001`, `B2C-YYYY-0001`), optional GSTIN, automatic CGST+SGST (intra-state) or IGST (inter-state), and one-click **Mark Paid**.
- **Live Inventory & On-the-Fly Stock Addition:** Every sale deducts stock automatically and logs to `stock_ledger`. If a SKU is out of stock while creating an invoice, use **+ Stock** or **+ New SKU on the Fly** directly inside the invoice modal.
- **Client Portal with Instant Stock Reservation:** Clients log in to view live `Available` stock (`Physical - Reserved`), prices, and delivery costs. Placing an order immediately reserves stock so it cannot be sold to another buyer. Accepting an order deducts main stock and generates the B2B bill; rejecting releases the reservation.
- **Public Shareable Links (No Login Required):** Copy and share `/#/view/bill/<token>` or `/#/view/quote/<token>` so any customer can view or print/save as PDF without registering. Customers can also confirm delivery from the bill link without creating a portal login.
- **Delivery Confirmation (Public Link, OTP & Paper Bill):** Confirm delivery from the customer's shared bill link, verify the customer's 6-digit OTP, or use **Paper Bill (No Phone)** to record the delivery boy's name and signed slip reference.
- **Custom Quotations & Manufacturer Label Costs:** Create quotations for unregistered/walk-in customers, include one-time label printing costs, and convert accepted quotes into bills in one click.
- **Reports & CSV Export:** Weekly, Monthly, Quarterly, Half-Yearly, Yearly, and Custom Date Range reports with CSV download.

## Future Container / Cloud Deployment

```bash
docker build -t vanyabill .
docker run -d -p 8080:8080 -v vanyabill_data:/app/data --name vanyabill vanyabill
```

## Product Work & Review Decisions

See [`docs/PRODUCT_PROGRESS.md`](./docs/PRODUCT_PROGRESS.md) for reference flows inspected, implementation progress, remaining screens, verification notes, and decisions awaiting product review.
