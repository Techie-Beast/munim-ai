# Functional Audit: Parties, Items, Purchases & Expenses

Audited interactively (read-only) against `https://mybillbook.in` on `2026-12-10`. No live records, settings, or plans were altered and no private business data is included.

---

## 1. Parties (`All Parties` & `SharedLedger`)

### 1.1 `All Parties` Register (`/app/home/parties`)
- **Top Header Bar:** `SharedLedger Portal` link/CTA, `Reports` dropdown (`Partywise Outstanding`, `Item Report By Party`, `Receivable Ageing Report`), `Settings` gear icon, Keyboard Shortcuts button.
- **Info Banner:** `SharedLedger` banner above summary KPIs.
- **KPI Summary Cards (3):** `All Parties` (total count), `To Collect` (total receivable), `To Pay` (total payable).
- **Toolbar & Filters:** Expandable `Search Party` input, `Search Categories` filter dropdown, `Bulk Action` dropdown (`Bulk Add Parties`), `+ Create Party` CTA.
- **Table Columns & Row Actions:** `Party Name` (sortable), `Category`, `Mobile Number`, `Party type` (`Customer` / `Supplier`), `Balance` (sortable), overflow kebab menu (`Edit`, `Delete`).

### 1.2 `+ Create Party` & `Edit Party` Modal
- **Layout:** Left vertical tab rail under `Basic Details *` and `Advance Details` (`Address`, `Credit Settings`, `Contact Person Details`, `Party Bank Account`, `Custom Fields`).
- **Footer Actions:**
  - Create mode: `Cancel`, `Save & New` (disabled until required fields pass), `Save` (disabled until required fields pass).
  - Edit mode: `Cancel`, `Save` only.
- **Tab Specifications:**
  1. **Basic Details *:** `Party Type *` radio (`Customer` [default] / `Supplier`), `Party Category` searchable dropdown, `Party Name *` (required), `Mobile Number`, `GSTIN` (auto-populate helper), `PAN Number`, `Email`, `Opening Balance` (`₹` input defaulting `0` + direction dropdown `To Collect` [default] / `To Pay`).
  2. **Address:** `Billing Address`, `Pincode` (auto-populates State & City), `State` searchable dropdown, `City`, plus `+ Add New Shipping Address` -> nested modal (`Shipping Name *`, `Shipping Address *`, `Same as Billing Address` checkbox, `Pincode`, `State`, `City`).
  3. **Credit Settings:** `Credit Period` (`30` + `Days` / `Weeks` / `Months`), `Credit Limit` (`₹`).
  4. **Contact Person Details:** `Contact Person Name`, `Date of Birth`.
  5. **Party Bank Account:** `Bank Account Number *`, `Re-Enter Bank Account Number *`, `IFSC Code`, `Account Holder's Name`, `Bank Name`, `Branch Name`, `UPI ID`.
  6. **Custom Fields:** Link to `Party Settings` + configured custom fields.

### 1.3 Party Split Workspace (`/app/home/parties/<id>`)
- **Left Pane:** `Search Party`, `+ Create Party`, scrollable party list (Name, Type, Balance).
- **Right Pane Header:** Party name, `Create Sales Invoice` split button, Edit/action buttons, kebab menu, Keyboard Shortcuts (`Shift+Delete`, `Shift+E`).
- **4 Workspace Tabs:**
  1. **Transactions:** Date filter (default `Last 365 Days`), `Select Transaction Type`, `Select Status`; columns `Date`, `Transaction Type`, `Transaction Number`, `Amount`, `Status`.
  2. **Profile:** Summary cards for `General Details`, `Credit Details`, `Party Bank Details`, `Business Details` (`Manage Shipping Addresses`), `Custom Fields`.
  3. **Ledger (Statement):** KPI strip (`Total Receivable Amount`, `Overdue Amount`, `Total Sales Amount`, `Total Received Amount`); Date filter, `Download Excel`, `Print PDF`, `Share` (`Send SMS`, `Whatsapp`); columns `Date`, `Voucher`, `Sr No`, `Payment Mode`, `Credit`, `Debit`, `Balance`, `Due Date (Overdue by)`, anchored by `Opening Balance` & `Closing Balance`.
  4. **Item Wise Report:** Date filter, `Download`, `Print`; columns `Item Name`, `Item Code`, `Sales Quantity`, `Sales Amount`, `Purchase Quantity`, `Purchase Amount`.

### 1.4 `SharedLedger` (`/app/home/shared-ledger`)
- Split workspace with `How it Works?` trigger and strict `View Only Mode` (`Party Details`, Date filter, `Download Ledger`, read-only transactions table `Date`, `Transaction Type`, `Transaction Number`, `Amount`, `Status`).

---

## 2. Items (`Inventory` & `Godown`)

### 2.1 `Inventory` Register (`/app/home/items`)
- **Header:** `Manage Offer`, `Reports` (`Rate List`, `Stock Summary`, `Low Stock Summary`, `Item Sales Summary`, `Item Batch Report`), offer banner.
- **KPI Summary Cards (3):** `Stock Value` (`Current stock × Purchase Price Without Tax` formula tooltip + `Change Settings`), `Low Stock` count, `Items Expiring (30 days)` count.
- **Toolbar:** `Search by Item Name` / `Search by SKU Code` (with barcode scan trigger), `Search Categories` dropdown, `Low Stock` toggle, `Bulk Actions` (`Add Items`, `Bulk Edit Items`, `Edit GST Rates`), `Create Item` CTA.
- **Table Columns & Actions:** Checkbox, `Item Name` (sortable), `Item Code`, `Stock QTY` (sortable), `Selling Price`, `Purchase Price`, overflow menu (`Edit`, `Adjust Stock`, `View Barcode`, `Delete`).

### 2.2 `+ Create Item` Modal
- **Dirty-Form Guard:** Confirm leave dialog (`Leave` / `Stay on Page`) on Cancel after edits.
- **Item Type *:** `Product` (tabs: `Basic Details *`, `Stock Details`, `Pricing Details`, `Custom Fields`) vs `Service` (tabs: `Basic Details *`, `Other Details`, `Custom Fields`).
- **Basic Details * (`Product`):** `Category`, `Item Name *` (required), `Sales Price` (`With Tax` [default] / `Without Tax`), 19-option `GST Tax Rate(%)` dropdown (including `None`, `Exempted`, `0%`, `0.1%`, `0.25%`, `1.5%`, `3%`, `5%`, `6%`, `8.9%`, `12%`, `13.8%`, `18%`, `14%+12% cess`, `28%`, `28%+5% cess`, `40%`, `28%+36% cess`, `28%+60% cess`), `Measuring Unit`, `Opening Stock`, `Enable Batching` toggle.
- **Stock Details:** `Item Code` + `Generate Barcode`, `HSN code` + `Find HSN Code`, `Measuring Unit` + `Alternative Unit` conversion rate (`1 Primary = N Secondary`), `Opening Stock` + `As of Date`, `Enable Low stock quantity warning`, `Description` + up to 5 images (PNG/JPEG <= 5 MB).
- **Pricing Details:** `Sales Price` (`With/Without Tax`), `Purchase Price` (`With/Without Tax`), `GST Tax Rate(%)`, `Discount on Sales Price` (`%` / `₹`).
- **Service Mode:** `Service Name`, `Service Code`, `SAC code`, `Find SAC Code`, `Description`.

### 2.3 Item Split Workspace & `Adjust Stock Quantity` Dialog
- **Tabs:** `Item Details` (`General Details`, `Pricing Details`, `Stock Details` + `Batching`, `Description`), `Stock Details` ledger (`Date`, `Transaction Type`, `Quantity`, `Invoice Number`, `Closing Stock`), `Party Wise Report` (`Party Name`, `Sales Quantity`, `Sales Amount`, `Purchase Quantity`, `Purchase Amount`).
- **`Adjust Stock Quantity` Dialog:** `Date`, `Add (+)` / `Reduce (-)` selector, `Adjust quantity`, `Remarks`, live `Stock Calculation` preview (`Current Stock`, `Stock Added`/`Reduced`, `Updated Stocks`).

### 2.4 `Godown (Warehouse)` (`/app/home/godown`)
- Multi-godown feature gate (`Enable Godown` CTA).

---

## 3. Purchases Suite

### 3.1 `Purchase Invoices` (`/app/home/vouchers/purchase_record`)
- **Register:** Top tabs `All Invoices` & `Incomplete Scans`; `Reports` (`GSTR-2 (Purchase)`, `DayBook`), `Invoice settings` gear; KPI cards (`Total Purchases`, `Paid`, `Unpaid`); columns `Date`, `Purchase Invoice Number`, `Party Name`, `Due In`, `Amount`, `Status`; row menu `Edit`, `Edit History`, `Duplicate`, `Issue Debit Note`, `Delete`.
- **Detail View:** `Edit`, `Duplicate`, `Issue Debit Note`, `Delete`, `Download PDF`, `Print PDF` (`Print Thermal`), `Share` (`Whatsapp`, `SMS`, `Copy Link`), PDF preview.
- **Composer Differences vs Sales Invoice:**
  - Mira AI OCR upload panel (`Upload using Phone`, PDF/JPG/JPEG/PNG <= 5 MB) + `Auto-SMS to Party` banner.
  - `Bill From` supplier + `Place of Supply` + `Ship From`; `Purchase Invoice Prefix & Sequence`, **`Original Invoice No.`**, `Purchase Invoice Date`, `Payment Terms` (from party), `Due Date`.
  - Item table columns include optional `Batch No.`, `Exp. Date`, `Mfg Date`, `Discount` (`₹` first, `%` second), `Price History`, `Scan Barcode`, `Add Items to Bill` modal (`Enter`, `↑/↓`, `ESC`, `F7`).
  - Summary: `Add Discount` (`Before Tax`, `%`/`₹`), `Add Additional Charges` (tax selector), `Taxable Amount`, `Auto Round Off` (`+ Add` / `- Reduce`), `Total Amount Paid` + mode (`Cash`, `UPI`, `Card`, `Netbanking`, `Bank Transfer`, `Cheque`) + `Mark as fully paid`, Signature.

### 3.2 `Payment Out` (`/app/home/vouchers/payment_out`)
- **Register:** Date filter (`Last 365 Days`), columns `Date`, `Payment Number`, `Party Name`, `Total Amount Settled`, `Amount Paid`, `Payment Mode`.
- **Composer (`Record Payment Out`):**
  - Party lock: `Amount Paid` and `Payment Out Discount` disabled until `Party Name` is selected; selecting a party displays `Current Balance` and `Settle invoices with this payment` (`Date Range`, checkbox, `Date`, `Invoice #`, `Invoice Amount`, `Discount`, `Amount Paid`).
  - `Payment Mode` disabled until `Amount Paid > 0`; fields `Payment Date`, `Payment Out Number`, `Notes`.

### 3.3 `Purchase Return` (`/vouchers/debit_note`) & `Debit Note` (`/vouchers/debit_memo`)
- Identical architecture except labels (`Purchase Return Number/No./Date` vs `Debit Note Number/No./Date`).
- **`Link to Purchase Invoice`:** Search disabled until supplier party is selected; selecting a linked purchase invoice auto-populates `Bill From`, `Ship From`, `Place of Supply`, and all item lines (with clear `X` trigger).
- Settlement section tracks `Total Amount Received`, Payment Mode, `Mark as fully paid`, `Balance Amount`, Bank Account, and Payment QR.

### 3.4 `Purchase Orders` (`/app/home/vouchers/purchase_order`)
- **Register:** Date filter + status dropdown (`Show Open Orders` [default], `Show All Orders`, `Show Closed Orders`); columns `Date`, `Purchase Order Number`, `Party Name`, `Valid Till`, `Amount`, `Status`.
- **Composer:** Uses `PO No.`, `PO Date`, and `Valid Till` (defaults to **+30 days** from PO Date), omitting payment settlement fields.

---

## 4. Expenses (`/app/home/vouchers/expense`)

- **Register:** `Reports` (`Expense Transactions`, `Expense Category`), `Invoice settings` (`Expense Prefix & Sequence Number`, `Show Item Image`), Date filter (`Last 365 Days`), Category filter (`All Expenses Categories` + `+ Add/Manage Category`), columns `Date`, `Expense Number`, `Party Name`, `Category`, `Amount`, overflow (`Edit`, `Delete`), plus read-only Expense Detail view.
- **Composer (`Create Expense`):**
  - **`Expense With GST` toggle (default OFF):**
    - **OFF mode:** `Expense Category` (`Bank Fee and Charges`, `Employee Salaries & Advances`, `Printing and Stationery`, `Raw Material`, `Rent Expense`, `Repair & Maintenance`, `Telephone & Internet Expense`, `Transportation & Travel Expense`, `+ Add/Manage Category`), `Expense Number`, `Original Invoice Number`, `Date`, `Payment Mode`, `Note`, itemized table (`NO`, `ITEMS`, `QTY`, `PRICE/ITEM`, `AMOUNT`) + `+ Add Item` dialog.
    - **ON mode:** Reveals `Select Party` & `Place of Supply`, expands item columns with `HSN`, `DISCOUNT` (`%` & `₹`), **`TAX`** (GST % + `₹` + **`ITC Applicable`**: `Eligible` / `Ineligible` / `Ineligible Others`), and expands summary with `Total`, `Additional Charges`, `Taxable Amount`, `Discount`, `Total Amount`.
  - **`+Create New Expense Item` Modal:** `Item Name`, `Item Type` (`Product`/`Service`), `Purchase Price` (`Without Tax`/`With Tax`), `Measuring Unit`, `HSN`, `GST Tax rate %`, `ITC Applicable`.
