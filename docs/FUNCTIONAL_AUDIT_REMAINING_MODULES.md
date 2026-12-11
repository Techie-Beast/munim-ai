# Functional Audit: Cash & Bank, Automated Bills, E-Invoicing, Reports, POS & Settings

Audited interactively (read-only) against `https://mybillbook.in` on `2026-12-11`. All modals/forms were cancelled without saving, no plan upgrades or staff packs were purchased, and all private business/bank/party figures are excluded.

---

## 1. Cash & Bank (`/app/home/cash-bank`)

### 1.1 Overview & Account Sidebar
- **Top Action Bar:** `Add/Reduce Money`, `Transfer Money`, `+ Add New Account`.
- **Left Account Panel:**
  - `Total Balance` card (sum of `Cash in hand` + `Unlinked Transactions` + all configured Bank Accounts; allows negative balances).
  - `Cash` -> `Cash in hand` (`?txn_type=cash`).
  - `Bank Accounts` (+ `+ Add New Bank`): `Unlinked Transactions` bucket (`Transfer All Transactions` action + date filter + download) and configured bank account cards (Display Name, masked Account Number, Balance).

### 1.2 Ledger Panel & Filters
- **Header Details (on Bank Account view):** `Account Name`, `Update Bank Details`, `Share Bank Details`, `Download Statement`.
- **Date Range Filter (14 presets + custom):** `Today`, `Yesterday`, `This Week`, `Last Week`, `Last 7 days`, `This Month`, `Previous Month`, `Last 30 Days` (default), `This Quarter`, `Previous Quarter`, `Current Fiscal Year`, `Previous Fiscal Year`, `Last 365 Days`, `Custom Date Range`.
- **Ledger Table Columns:** `Date`, `Type`, `Txn No`, `Party`, `Mode`, `Paid`, `Received`, `Balance` + bottom `Total` summary row (`Paid` & `Received` sums).

### 1.3 Modals
1. **`Adjust Balance` (`Add/Reduce Money`):** `Adjust money in` (Cash / Bank Accounts), `Add or Reduce` toggle (`+ Add Money` / `- Reduce Money`), `Current Balance` (read-only), `Date`, `Enter Amount` (live `+ ₹` / `- ₹` prefix), live **`New balance`** preview, `+ Add Remarks`.
2. **`Transfer Balance` (`Transfer Money`):** `Transfer money from`, `Transfer money to`, `Current Balance` of source, `Date`, `Enter Amount`, `+ Add Remarks`. Validation: `From == To` displays `"Cannot transfer between same account."` and disables `Save`.
3. **`Add Bank Account` (`+ Add New Account` / `+ Add New Bank`):** `Account Name*`, `Opening Balance`, `As of Date`, plus `Add Bank Details` switch (default OFF -> ON reveals `Bank Account Number*`, `Re-Enter Bank Account Number*`, `Account Holders Name*`, `IFSC Code*`, `Bank Name*`, `Branch Name*`, optional `UPI ID`).

---

## 2. Automated Bills (`/app/home/vouchers/automated_billing`)

- **Register / Onboarding:** Feature cards (`Creating repeated bills?`, `Automated Billing`, `Easy Reminders & Payment`) + `Create Automated Bill` CTA.
- **`Create Automated Sales Invoice` Composer:** Reuses full Sales Invoice composer (`Bill To`, Item table `#`, `HSN`, `batch no.`, `exp. date`, `mfg date`, `Qty`, `Price/Item`, `Discount`, `Tax`, `Amount`, `Scan Barcode`, Notes/T&C/Bank/QR, Discount/Additional Charges/Taxable/Auto Round Off) plus **Recurring Schedule Panel**:
  - `Repeat this Invoice` toggle
  - `Start Date` & `End Date`
  - `Repeat Every` (`N` + unit `Days` / `Weeks` / `Months` / `Years`)
  - `Payment Terms` (Days)
  - Live schedule previews: `"Note : Next Invoice will be generated on <Date>"` and `"<N> invoices will be created in this period. Invoice numbers are assigned automatically when each one is generated."`
  - Dirty-form exit confirmation (`Leave [SPACE]` / `Stay [ESC]`).

---

## 3. E-Invoicing (`/app/home/vouchers/e_invoicing/onboarding`)

- Plan-gated module displaying `"What is e-Invoicing"`, 3 feature cards, `Chat Support`, and `Start Generating e-Invoices` CTA opening a `Pro Max Plan` upgrade prompt (`Talk to Sales`).

---

## 4. Reports (`/app/reports`)

### 4.1 Directory Structure
- Top `CA Reports Sharing` CTA, `Find Report (Ctrl + F)`, **`Filter By` pills** (`party`, `category`, `payment collection`, `item`, `invoice details`, `summary`), and collapsible category groups:
  - **Favourite:** `Balance Sheet`, `GSTR-1 (Sales)`, `Profit And Loss Report`, `Sales Summary`
  - **GST:** `GSTR-2 (Purchase)`, `GSTR-3b`, `GST Purchase (With HSN)`, `GST Sales (With HSN)`, `HSN Wise Sales Summary`, `TDS Payable`, `TDS Receivable`, `TCS Payable`, `TCS Receivable`
  - **Transaction:** `Bill Wise Profit`, `Cash and Bank Report (All Payments)`, `Daybook`, `Expense Category Report`, `Expense Transaction Report`, `Purchase Summary`
  - **Item:** `Item Batch Report`, `Item Report By Party`, `Item Sales and Purchase Summary`, `Low Stock Summary`, `Rate List`, `Stock Detail Report`, `Stock Summary`
  - **Party:** `Receivable Ageing Report`, `Party Report By Item`, `Party Statement (Ledger)`, `Party Wise Outstanding`, `Sales Summary - Category Wise`

### 4.2 Drilled-In Report Specifications
- **`GSTR-1 (Sales)`:** Date range, `Download JSON`, `Email Excel`, `Print Pdf`, `How to use JSON file`, `Favourite`, `Invoice View` dropdown (`Invoice View` | `GST Portal View`). Tabs: `Sales`, `Sales Return/ Credit Note`, `Purchase Return/ Debit Note`. Multi-level headers: `GSTIN` | `Customer Name` | `Place of Supply` (`State Code`, `State Name`) | `Invoice Details` (`Invoice Number`, `Invoice Type` on CN/DN tabs, `Invoice Date`, `Invoice Value`) | `Total Tax(%)` | `Amount of Tax` (`Taxable Value`, `CGST`, `SGST/UTGST`, `IGST`, `CESS`, `Total Tax`).
- **`GSTR-2 (Purchase)`:** Tabs: `Purchase`, `Purchase Return`; Date range, `Email Excel`, `Download Excel`, `Print PDF`; headers include `Original no` inside `Invoice Details`.
- **`GSTR-3b`:** Four standard sections (`3.1 Outward & Inward RCM`, `3.2 Inter-State Unregistered/Composition/UIN`, `4. Eligible ITC (A Available 1–5, D Ineligible 1,5)`, `5. Exempt / Nil-rated / Non-GST`).
- **`Profit And Loss Report`:** Two-column `Particulars` | `Amount`: `Sale(+)` − `Cr. Note/Sale Return(-)` − `Purchase(-)` + `Dr. Note/Purchase Return(+)` − `Tax Payable(-)` + `Tax Receivable(+)` − `Opening Stock(-)` + `Closing Stock(+)` = **`Gross Profit`** + `Other Income(+)` − `Indirect Expenses(-)` = **`Net Profit`**.
- **`Balance Sheet`:** Daily snapshot timestamp + `Liabilities` (`Capital`, `Current Liability`, `Loans`, `Net Income` -> `Total Liabilities`) vs `Assets` (`Current Assets`: `Tax/TCS/TDS Receivable`, `Cash In Hand`, `Cash In Bank`, `Accounts Receivables`, `Inventory In Hand`; `Fixed Assets`, `Investments`, `Loans Advance` -> `Total Assets`) with `+ Add New Entry` manual adjustments.
- **`Daybook`:** Date range, Transaction type filter, `Net Amount` banner, columns `date`, `party name`, `transaction type`, `transaction no.`, `total amount`, `money in`, `money out`, `balance amount`.
- **`Sales Summary - Staff wise`:** `Total Sales` KPI, Staff/Date/Type/Status filters, columns `Date`, `Invoice No`, `Party Name`, `Due Date`, `Amount`, `Balance Amount`, `Invoice Type`, `Invoice Status`, `Created By`.
- **`Stock Summary`:** `Total Stock Value` & `Total Stock Quantity` KPIs, Date filter, columns `Item Name`, `Batch Number`, `Item Code`, `Purchase Price`, `Selling Price`, `Stock Quantity`, `Stock Value`.
- **`Party Statement (Ledger)`:** Party selector required before render; 4 KPIs (`Total Receivable Amount`, `Overdue Amount`, `Total Sales Amount`, `Total Received Amount`).
- **`Party Wise Outstanding`:** `Category` & Date filters, tabs (`All` | `To Collect` | `To Pay`), columns `Name`, `Category`, `Contact Number`, `Closing Balance`.

---

## 5. POS Billing (`/app/pos`)

- **Multi-Screen & Hold Bar:** `Billing Screen 1 [CTRL + 1]`, `+ Hold Bill & Create Another [CTRL + B]`.
- **Action Bar:** `+ New Item [CTRL + I]`, `Change Price [P]`, `Change QTY [Q]`, `Change Discount [D]`, `Delete Item [DEL]`, `Settings [CTRL + S]`, `Category` filter, Barcode/Item Search `[F1]`.
- **Cart Table:** `NO`, `ITEMS`, `ITEM CODE`, `MRP`, `SP (₹)`, `DISC (%)`, `Quantity`, `Amount (₹)`, footer `Total Items`, `Clear All Items [CTRL + C]`. Shows non-blocking zero/negative stock toast when adding out-of-stock SKUs.
- **Right Sidebar & Modals:**
  - `Add Discount [F2]` (`Discount before tax` | `Discount after tax`, `%` / `₹`).
  - `Add Additional Charge [F3]` (`₹` + `+ Add Additional Charge`).
  - `Bill details` (`Sub Total`, `Tax`, `Total Amount`), `Received Amount [F4]`, Payment Mode (`Cash`, `UPI`, `Card`, `Netbanking`, `Bank Transfer`, `Cheque`).
  - `Customer Details [F5]` (`Mobile`, `Customer Name`, defaults to `Cash Sale`).
  - `Save & Print [F6]` | `Save Bill [F7]`.
- **POS Settings Drawer:** Switches for `Hide Customer Information field`, `Fully Paid Bills`, `Round Off`, `Hide MRP`, `Notes`, `Item Description` + `Printer Type` (`A4 Printer`, `Thermal (2 Inch)`, `Thermal (3 Inch)`).

---

## 6. Settings & Business Tools

- **`Account Settings` (`/app/settings/account`):** `NAME *`, `MOBILE NUMBER`, `EMAIL`, `Referral code`, `Subscription Plan`, `Billing History` (`Date`, `Plan`, `Reference #`, `Payment Status`, `Amount`, `Download Receipt`).
- **`Manage Business` (`/app/settings/company`):** Logo, `Business Name *`, `Company Phone`, `Email`, `Billing Address`, `State`, `Pincode`, `City`, `Are you GST Registered?`, `GSTIN*`, `Enable e-Invoicing`, `PAN Number`, `Enable TDS`, `Enable TCS`, `Business Type` multi-select, `Industry Type`, `Business Registration Type` (8 legal entity types), `Signature`, `Add Business Details`, `Close Financial Year`, `Data Export to Tally`, `Create New Business`.
- **`Invoice Settings` (`/app/settings/invoice`):** Live `iframe` preview + 44 seasonal Theme Store + 10 themes (`Stylish`, `Luxury`, `Advanced GST (Tally)`, `Advanced GST`, `Billbook`, `Advanced GST(A5)`, `Billbook(A5)`, `Modern`, `Simple`, `Create Custom Theme`) + 8 colors + 8 settings checkboxes (`Show party balance`, `Enable free item quantity`, `Show item description`, `Show Alternate Unit`, `Show phone number`, `Show time`, `Price History`, `Auto-apply luxury theme`) + accordions (`Invoice Details`, `Party Details`, `Item Table Columns`, `Miscellaneous Details` with Bank/QR/Terms/Signature/`Enable receiver's signature`).
- **`Print Settings` (`/app/settings/thermal-print`):**
  - `Thermal Settings`: `Compact`/`Advanced`/`Simple`/`Classic`, `2 inch`/`3 inch` paper size, Logo, balance/description/time toggles, custom fields, Fixed Columns (5) + Batch/Exp/Mfg.
  - `Barcode Print`: `A4`/`Label` (`50 x 25mm`), up to 6 configurable columns (`Business Name`, `Item Code`, `Item Name`, `MRP`, `Selling Price`) with font-size `-/+` and Bold `B` toggles.
- **`Manage Users`, `Reminders`, `CA Reports Sharing`, `Staff Management`, `SMS Marketing`:**
  - `Manage Users`: Tabs `Number of Users` & `Activities Performed`, `Add Your CA` modal, `Add New User` plan gate when limit reached, Activity log table (`Time`, `Activity`, `Transaction Details`, `Performed By`).
  - `Reminders`: Party SMS/WhatsApp + Owner alerts (`Sales Invoice`/`Purchase Invoice` 3 days before & on due date, `Low Stock`, `Daily Summary`).
  - `CA Reports Sharing`: Monthly auto-share toggle (`GSTR-1`, `GSTR-2`) + CA contact + next 1st-of-month schedule banner.
  - `Staff Attendance` & `SMS Marketing`: Feature landing pages + `Buy Plan` / `Upgrade` prompt UI patterns.
