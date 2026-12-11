import base64
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from datetime import datetime, timedelta
from http.server import ThreadingHTTPServer

# Point data dir to a temporary directory before importing app
TMP_DIR = tempfile.mkdtemp(prefix="vanyabill_test_")
os.environ["VANYABILL_DATA_DIR"] = TMP_DIR

import sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import app as vb


class TestVanyaBill(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        vb.init_db()
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), vb.VanyaBillHandler)
        cls.port = cls.server.server_address[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def req(self, method, path, body=None, token=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        r = urllib.request.Request(self.base + path, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(r) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as he:
            return he.code, json.loads(he.read().decode("utf-8") or "{}")

    def test_full_workflow(self):
        # 1. Login admin & client
        _, adm = self.req("POST", "/api/auth/login", {"username": "admin", "password": "admin123"})
        _, cli = self.req("POST", "/api/auth/login", {"username": "client1", "password": "client123"})
        adm_tok, cli_tok = adm["token"], cli["token"]

        # 2. Check initial products
        _, prods = self.req("GET", "/api/products", token=adm_tok)
        p1 = prods["products"][-1]  # VS-200ML-24 (120 stock)
        init_stock = p1["stock_qty"]

        # 3. Client places order -> stock reserved immediately
        _, ord_res = self.req("POST", "/api/orders", {"items": [{"product_id": p1["id"], "qty": 10}]}, token=cli_tok)
        _, prods_after_ord = self.req("GET", "/api/products", token=cli_tok)
        p1_after = [x for x in prods_after_ord["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_after["reserved_qty"], 10)
        self.assertEqual(p1_after["available_qty"], init_stock - 10)

        # 4. Admin accepts order -> main stock deducted, reservation released, unified Sales Invoice created (B2B via GSTIN)
        _, acc = self.req("POST", f"/api/orders/{ord_res['order_id']}/accept", {}, token=adm_tok)
        self.assertTrue(acc["bill_number"].startswith("VT/IN/"))
        _, prods_after_acc = self.req("GET", "/api/products", token=adm_tok)
        p1_acc = [x for x in prods_after_acc["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_acc["stock_qty"], init_stock - 10)
        self.assertEqual(p1_acc["reserved_qty"], 0)

        # 5. Public bill link works without auth
        _, pub_bill = self.req("GET", f"/api/public/bills/{acc['public_token']}")
        self.assertEqual(pub_bill["bill"]["bill_number"], acc["bill_number"])

        # 6. Confirm delivery via OTP
        _, deliv = self.req("POST", f"/api/bills/{acc['bill_id']}/confirm-delivery", {"method": "OTP", "otp": ord_res["delivery_otp"]}, token=adm_tok)
        self.assertTrue(deliv["ok"])

        # 7. Create unified bill without GSTIN (defaults to B2C) & confirm via Paper Bill, then edit invoice qty
        _, b2c = self.req("POST", "/api/bills", {
            "customer_name": "Walk-in Customer",
            "label_printing_cost": 500.0,
            "items": [{"product_id": p1["id"], "qty": 2, "unit_price": p1["b2c_price"], "gst_rate": p1["gst_rate"]}],
        }, token=adm_tok)
        self.assertTrue(b2c["bill_number"].startswith("VT/IN/"))
        _, paper_ok = self.req("POST", f"/api/bills/{b2c['id']}/confirm-delivery", {"method": "PAPER_BILL", "delivery_boy_name": "Ramesh", "paper_bill_ref": "PB-101"}, token=adm_tok)
        self.assertTrue(paper_ok["ok"])
        _, edit_res = self.req("PUT", f"/api/bills/{b2c['id']}", {
            "customer_name": "Walk-in Customer",
            "customer_gstin": "06AABCU9603R1ZM",
            "label_printing_cost": 500.0,
            "items": [{"product_id": p1["id"], "qty": 3, "unit_price": p1["b2b_price"], "gst_rate": p1["gst_rate"]}],
        }, token=adm_tok)
        self.assertTrue(edit_res["ok"])
        _, prods_after_edit = self.req("GET", "/api/products", token=adm_tok)
        p1_edit = [x for x in prods_after_edit["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_edit["stock_qty"], init_stock - 10 - 3)

        # 8. Custom quotation for unregistered customer -> public link -> convert to bill
        _, qt = self.req("POST", "/api/quotations", {
            "customer_name": "Unregistered Event Organizer",
            "quote_type": "B2C",
            "label_printing_cost": 1200.0,
            "items": [{"product_id": p1["id"], "sku": p1["sku"], "item_name": p1["name"], "qty": 5, "unit_price": 210, "gst_rate": 18}],
        }, token=adm_tok)
        _, pub_qt = self.req("GET", f"/api/public/quotations/{qt['public_token']}")
        self.assertEqual(pub_qt["quotation"]["quote_number"], qt["quote_number"])

        # 9. Manufacturer label printing cost + Purchases + Payment Out + Expenses + AI PDF Scan + Reports
        _, mc = self.req("POST", "/api/manufacturer-costs", {"manufacturer_name": "PrintPack India", "description": "200ml label plate", "amount": 4500.0}, token=adm_tok)
        self.assertGreater(mc["id"], 0)

        # Create & edit supplier party
        _, sup = self.req("POST", "/api/customers", {"name": "Himalaya Bottling", "party_role": "SUPPLIER", "gstin": "06AABCH1122K1Z9"}, token=adm_tok)
        self.req("PUT", f"/api/customers/{sup['id']}", {"name": "Himalaya Bottling Co", "party_role": "SUPPLIER", "gstin": "06AABCH1122K1Z9"}, token=adm_tok)

        # Purchase invoice adds stock, then edit adjusts stock, then Payment Out settles balance
        _, pi = self.req("POST", "/api/purchases", {
            "supplier_id": sup["id"],
            "supplier_name": "Himalaya Bottling Co",
            "supplier_invoice_no": "HB-2026-88",
            "amount_paid": 1000.0,
            "items": [{"product_id": p1["id"], "qty": 20, "unit_price": 120.0, "gst_rate": 18.0}],
        }, token=adm_tok)
        self.assertTrue(pi["purchase_number"].startswith("PI-"))
        _, prods_after_pi = self.req("GET", "/api/products", token=adm_tok)
        p1_pi = [x for x in prods_after_pi["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_pi["stock_qty"], init_stock - 10 - 3 + 20)

        self.req("PUT", f"/api/purchases/{pi['id']}", {
            "supplier_id": sup["id"],
            "supplier_name": "Himalaya Bottling Co",
            "supplier_invoice_no": "HB-2026-88",
            "amount_paid": 1000.0,
            "items": [{"product_id": p1["id"], "qty": 25, "unit_price": 120.0, "gst_rate": 18.0}],
        }, token=adm_tok)
        _, prods_after_pi_edit = self.req("GET", "/api/products", token=adm_tok)
        p1_pi_edit = [x for x in prods_after_pi_edit["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_pi_edit["stock_qty"], init_stock - 10 - 3 + 25)

        _, po = self.req("POST", "/api/payments-out", {
            "purchase_id": pi["id"],
            "supplier_name": "Himalaya Bottling Co",
            "amount": 2540.0,
            "payment_mode": "UPI",
        }, token=adm_tok)
        self.assertTrue(po["payment_number"].startswith("POUT-"))
        _, plist = self.req("GET", "/api/purchases", token=adm_tok)
        self.assertEqual(plist["purchases"][0]["payment_status"], "PAID")

        # Expenses + delete
        _, ex = self.req("POST", "/api/expenses", {"category": "Transport & Freight", "party_name": "Fast Cargo", "subtotal": 1000.0, "with_gst": True, "gst_rate": 18}, token=adm_tok)
        self.assertEqual(ex["total_amount"], 1180.0)
        _, ex_del = self.req("POST", "/api/expenses", {"category": "Office & Misc", "subtotal": 200.0}, token=adm_tok)
        self.req("DELETE", f"/api/expenses/{ex_del['id']}", token=adm_tok)

        # AI scan must be disabled (403) until a Gemini API key is configured
        sample_pdf = Path(__file__).resolve().parents[1] / "data" / "imports" / "mybillbook_pdfs" / "VT_IN_24-25_0001.pdf"
        b64_payload = base64.b64encode(sample_pdf.read_bytes()).decode("ascii") if sample_pdf.is_file() else base64.b64encode(b"%PDF-1.4\ntest").decode("ascii")
        ai_code, _ = self.req("POST", "/api/ai/scan-bill", {"filename": "test.pdf", "mime_type": "application/pdf", "data_base64": b64_payload, "mode": "sales"}, token=adm_tok)
        self.assertEqual(ai_code, 403)

        # Default due_date (+7 days), Duplicate & Cancel workflow + Dashboard charts
        _, bill_detail = self.req("GET", f"/api/bills/{b2c['id']}", token=adm_tok)
        expected_due = (datetime.strptime(bill_detail["bill"]["bill_date"], "%Y-%m-%d") + timedelta(days=7)).strftime("%Y-%m-%d")
        self.assertEqual(bill_detail["bill"]["due_date"], expected_due)

        dup_code, dup_bill = self.req("POST", f"/api/bills/{b2c['id']}/duplicate", {}, token=adm_tok)
        self.assertEqual(dup_code, 201)
        cancel_code, cancel_res = self.req("POST", f"/api/bills/{dup_bill['id']}/cancel", {}, token=adm_tok)
        self.assertEqual(cancel_code, 200)
        self.assertEqual(cancel_res["status"], "CANCELLED")
        _, prods_after_cancel = self.req("GET", "/api/products", token=adm_tok)
        p1_cancel = [x for x in prods_after_cancel["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_cancel["stock_qty"], p1_pi_edit["stock_qty"])

        # Multi-role RBAC & Phone Number login + Inline Party Client Portal Toggle
        staff_code, staff_res = self.req("POST", "/api/users", {
            "full_name": "CA Sharma",
            "phone": "+91 9811122334",
            "role": "ca",
            "password": "capass123",
        }, token=adm_tok)
        self.assertEqual(staff_code, 201)
        ca_login_code, ca_login = self.req("POST", "/api/auth/login", {"identifier": "9811122334", "password": "capass123"})
        self.assertEqual(ca_login_code, 200)
        ca_tok = ca_login["token"]
        ca_rep_code, _ = self.req("GET", "/api/reports?period=monthly", token=ca_tok)
        self.assertEqual(ca_rep_code, 200)
        ca_write_code, _ = self.req("POST", "/api/bills", {"customer_name": "Blocked", "items": [{"product_id": p1["id"], "qty": 1, "unit_price": 100}]}, token=ca_tok)
        self.assertEqual(ca_write_code, 403)
        ca_set_code, _ = self.req("POST", "/api/settings", {"business_name": "Blocked"}, token=ca_tok)
        self.assertEqual(ca_set_code, 403)

        # Grant CA custom view/create sales permission
        upd_code, _ = self.req("PUT", f"/api/users/{staff_res['user']['id']}", {"permissions": ["dashboard", "view_sales", "reports", "sales"]}, token=adm_tok)
        self.assertEqual(upd_code, 200)
        ca_me_code, ca_me = self.req("GET", "/api/auth/me", token=ca_tok)
        self.assertEqual(ca_me_code, 200)
        self.assertIn("sales", ca_me["user"]["permissions"])

        # Party Client Portal toggle ON -> verify customer login -> toggle OFF
        pt_on_code, pt_on = self.req("POST", f"/api/parties/{sup['id']}/portal-toggle", {"enabled": True, "password": "partypass123"}, token=adm_tok)
        self.assertEqual(pt_on_code, 201)
        self.assertTrue(pt_on["portal_enabled"])
        plogin_code, _ = self.req("POST", "/api/auth/login", {"identifier": pt_on["portal_username"], "password": "partypass123"})
        self.assertEqual(plogin_code, 200)
        pt_off_code, pt_off = self.req("POST", f"/api/parties/{sup['id']}/portal-toggle", {"enabled": False}, token=adm_tok)
        self.assertEqual(pt_off_code, 200)
        self.assertFalse(pt_off["portal_enabled"])
        plogin_off_code, _ = self.req("POST", "/api/auth/login", {"identifier": pt_on["portal_username"], "password": "partypass123"})
        self.assertEqual(plogin_off_code, 401)

        _, rep = self.req("GET", "/api/reports?period=monthly", token=adm_tok)
        self.assertEqual(rep["summary"]["total_bills"], 2)
        self.assertEqual(rep["summary"]["purchases_count"], 1)
        self.assertEqual(rep["summary"]["expenses_count"], 1)

        _, dash = self.req("GET", "/api/dashboard", token=adm_tok)
        self.assertIn("sales_vs_purchases_series", dash)
        self.assertIn("collection_breakdown", dash)

        # 10. Offline sync snapshot, push (with idempotency + stock conflict resolution), and logs
        _, snap = self.req("GET", "/api/sync/snapshot", token=adm_tok)
        self.assertGreaterEqual(len(snap["products"]), 4)
        op_id_bill = "MOB-TEST-OP-1"
        op_id_exp = "MOB-TEST-OP-2"
        _, sync_res = self.req("POST", "/api/sync/push", {
            "device_id": "IPHONE-1",
            "operations": [
                {
                    "op_id": op_id_bill,
                    "type": "CREATE_BILL",
                    "temp_number": "MOB-001",
                    "payload": {
                        "customer_name": "Field Retail Buyer",
                        "items": [{"product_id": p1["id"], "qty": 9999, "unit_price": 250, "gst_rate": 18}],
                    },
                },
                {
                    "op_id": op_id_exp,
                    "type": "CREATE_EXPENSE",
                    "temp_number": "MOB-EXP-001",
                    "payload": {"category": "Transport & Freight", "subtotal": 350},
                },
            ],
        }, token=adm_tok)
        self.assertIn("MOB-001", sync_res["mappings"])
        self.assertTrue(sync_res["mappings"]["MOB-001"].startswith("VT/IN/"))
        self.assertEqual(len(sync_res["conflicts"]), 1)
        self.assertEqual(sync_res["conflicts"][0]["status"], "CONFLICT_RESOLVED")

        # Duplicate push with same op_id must be idempotent
        _, sync_dup = self.req("POST", "/api/sync/push", {
            "device_id": "IPHONE-1",
            "operations": [{"op_id": op_id_exp, "type": "CREATE_EXPENSE", "temp_number": "MOB-EXP-001", "payload": {"subtotal": 350}}],
        }, token=adm_tok)
        self.assertTrue(sync_dup["applied"][0]["duplicate"])

        _, logs = self.req("GET", "/api/sync/logs", token=adm_tok)
        self.assertGreaterEqual(len(logs["logs"]), 2)

        # 11. Password change & new CSV report exports
        _, pw_res = self.req("POST", "/api/auth/change-password", {"current_password": "admin123", "new_password": "newpass123"}, token=adm_tok)
        self.assertTrue(pw_res["ok"])
        _, adm2 = self.req("POST", "/api/auth/login", {"username": "admin", "password": "newpass123"})
        self.assertTrue(bool(adm2["token"]))
        for exp_kind in ("csv", "purchases_csv", "expenses_csv"):
            r = urllib.request.Request(f"{self.base}/api/reports?period=monthly&export={exp_kind}", headers={"Authorization": f"Bearer {adm2['token']}"})
            with urllib.request.urlopen(r) as resp:
                self.assertEqual(resp.status, 200)
                self.assertIn("text/csv", resp.headers.get("Content-Type", ""))

    def test_phase3a_sales_suite_and_dashboard(self):
        code, login = self.req("POST", "/api/auth/login", {"username": "admin", "password": "newpass123"})
        if code != 200:
            code, login = self.req("POST", "/api/auth/login", {"username": "admin", "password": "admin123"})
        self.assertEqual(code, 200)
        tok = login["token"]
        _, prods = self.req("GET", "/api/products", token=tok)
        p1 = prods["products"][0]
        base_stock = int(p1["stock_qty"])

        # 1. Create customer + bill with BEFORE_TAX discount, taxable additional charges, Split Payment & Profit check
        _, cust = self.req("POST", "/api/customers", {"name": "Metro Hospitality", "gstin": "06AABCM1122K1Z5"}, token=tok)
        code, b1 = self.req("POST", "/api/bills", {
            "customer_id": cust["id"],
            "customer_name": "Metro Hospitality",
            "customer_gstin": "06AABCM1122K1Z5",
            "discount_mode": "BEFORE_TAX",
            "discount_amount": 50.0,
            "additional_charges": 100.0,
            "additional_charge_label": "Cold Chain Handling",
            "additional_charge_gst_rate": 18.0,
            "payment_breakdown": [{"mode": "Cash", "amount": 200.0}, {"mode": "UPI", "amount": 100.0}],
            "items": [{"product_id": p1["id"], "qty": 5, "unit_price": 200.0, "discount_pct": 10.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(code, 201)
        _, b_list = self.req("GET", "/api/bills", token=tok)
        b1_row = [x for x in b_list["bills"] if x["id"] == b1["id"]][0]
        # Line net: 5*200*0.9 = 900. Before-tax disc = 50 -> taxable = 850 (GST 153) + 100 extra (GST 18) => subtotal=1000, disc=50, tax=171 -> grand=1121
        self.assertAlmostEqual(b1_row["grand_total"], 1121.0, places=2)
        p_code, profit = self.req("GET", f"/api/bills/{b1['id']}/profit", token=tok)
        self.assertEqual(p_code, 200)
        self.assertIn("net_profit", profit)

        # 2. Second unpaid bill + Payment In settlement & deletion reversal
        _, b2 = self.req("POST", "/api/bills", {
            "customer_id": cust["id"],
            "customer_name": "Metro Hospitality",
            "items": [{"product_id": p1["id"], "qty": 2, "unit_price": 250.0, "gst_rate": 18.0}],
        }, token=tok)
        _, pi = self.req("POST", "/api/payments-in", {
            "customer_id": cust["id"],
            "customer_name": "Metro Hospitality",
            "payment_mode": "UPI",
            "amount_received": 900.0,
            "discount_amount": 21.0,
            "allocations": [
                {"bill_id": b1["id"], "amount_applied": 800.0, "discount_applied": 21.0},
                {"bill_id": b2["id"], "amount_applied": 100.0, "discount_applied": 0.0},
            ],
        }, token=tok)
        self.assertTrue(pi["payment_number"].startswith("PAYIN-"))
        _, bills_res = self.req("GET", "/api/bills", token=tok)
        b1_after = [x for x in bills_res["bills"] if x["id"] == b1["id"]][0]
        b2_after = [x for x in bills_res["bills"] if x["id"] == b2["id"]][0]
        self.assertEqual(b1_after["payment_status"], "PAID")
        self.assertEqual(b2_after["payment_status"], "PARTIAL")

        del_code, _ = self.req("DELETE", f"/api/payments-in/{pi['id']}", token=tok)
        self.assertEqual(del_code, 200)
        _, bills_rev = self.req("GET", "/api/bills", token=tok)
        b1_rev = [x for x in bills_rev["bills"] if x["id"] == b1["id"]][0]
        self.assertEqual(b1_rev["payment_status"], "PARTIAL")

        # 3. Sales Return restores stock and Delete reverses stock
        _, sr = self.req("POST", "/api/sales-returns", {
            "customer_id": cust["id"],
            "customer_name": "Metro Hospitality",
            "linked_bill_id": b1["id"],
            "items": [{"product_id": p1["id"], "item_name": p1["name"], "qty": 2, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertTrue(sr["voucher_number"].startswith("SR-"))
        _, pub_sr = self.req("GET", f"/api/public/vouchers/{sr['public_token']}")
        self.assertEqual(pub_sr["voucher"]["voucher_number"], sr["voucher_number"])
        _, prods_sr = self.req("GET", "/api/products", token=tok)
        p1_sr = [x for x in prods_sr["products"] if x["id"] == p1["id"]][0]
        self.assertEqual(p1_sr["stock_qty"], base_stock - 7 + 2)
        self.req("DELETE", f"/api/sales-returns/{sr['id']}", token=tok)

        # 4. Credit Note, Delivery Challan convert, Proforma convert, Quote Close
        _, cn = self.req("POST", "/api/credit-notes", {
            "customer_name": "Metro Hospitality",
            "linked_bill_id": b1["id"],
            "items": [{"item_name": "Rate adjustment", "qty": 1, "unit_price": 100.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertTrue(cn["voucher_number"].startswith("CN-"))

        _, dc = self.req("POST", "/api/delivery-challans", {
            "customer_name": "Metro Hospitality",
            "items": [{"product_id": p1["id"], "item_name": p1["name"], "qty": 1, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        _, dc_conv = self.req("POST", f"/api/delivery-challans/{dc['id']}/convert", {}, token=tok)
        self.assertTrue(dc_conv["bill_number"].startswith("VT/IN/"))

        _, pf = self.req("POST", "/api/proforma-invoices", {
            "customer_name": "Metro Hospitality",
            "validity_days": 15,
            "items": [{"product_id": p1["id"], "item_name": p1["name"], "qty": 1, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        _, pf_conv = self.req("POST", f"/api/proforma-invoices/{pf['id']}/convert", {}, token=tok)
        self.assertTrue(pf_conv["bill_number"].startswith("VT/IN/"))

        _, qt = self.req("POST", "/api/quotations", {
            "customer_name": "Prospect Corp",
            "validity_days": 14,
            "items": [{"product_id": p1["id"], "item_name": p1["name"], "qty": 2, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        _, q_st = self.req("POST", f"/api/quotations/{qt['id']}/status", {"status": "CLOSED"}, token=tok)
        self.assertEqual(q_st["status"], "CLOSED")

        # 5. Dashboard Daily/Weekly/Monthly series
        _, dash = self.req("GET", "/api/dashboard", token=tok)
        self.assertEqual(len(dash["daily_sales_series"]), 7)
        self.assertEqual(len(dash["weekly_sales_series"]), 4)

    def test_phase3b_parties_items_purchases_expenses(self):
        code, login = self.req("POST", "/api/auth/login", {"username": "admin", "password": "newpass123"})
        if code != 200:
            code, login = self.req("POST", "/api/auth/login", {"username": "admin", "password": "admin123"})
        self.assertEqual(code, 200)
        tok = login["token"]

        # 1. Extended Party CRUD & bank confirmation validation
        bad_bank_code, _ = self.req("POST", "/api/customers", {
            "name": "Bad Bank Party",
            "bank_account_no": "1234",
            "confirm_bank_account_no": "9999",
        }, token=tok)
        self.assertEqual(bad_bank_code, 400)

        p_code, sup = self.req("POST", "/api/customers", {
            "name": "Alpine Bottles Ltd",
            "party_role": "SUPPLIER",
            "category": "Manufacturer",
            "pan": "AABCA1122K",
            "gstin": "06AABCA1122K1Z3",
            "opening_balance": 2500.0,
            "opening_balance_type": "TO_PAY",
            "credit_period_days": 45,
            "credit_limit": 100000.0,
            "pincode": "121002",
            "city": "Faridabad",
            "bank_account_no": "5020001122",
            "confirm_bank_account_no": "5020001122",
            "bank_ifsc": "HDFC0001122",
        }, token=tok)
        self.assertEqual(p_code, 201)

        # 2. Extended Item CRUD & Adjust Stock mode ADD / REDUCE
        it_code, prod = self.req("POST", "/api/products", {
            "sku": "VS-TEST-3B",
            "name": "Preform 500ml",
            "item_type": "PRODUCT",
            "category": "Raw Material",
            "unit": "Box",
            "secondary_unit": "Pcs",
            "conversion_rate": 100,
            "purchase_price": 150.0,
            "b2c_price": 220.0,
            "gst_rate": 18.0,
            "enable_batching": True,
            "batch_no": "B-01",
            "stock_qty": 20,
        }, token=tok)
        self.assertEqual(it_code, 201)
        _, adj1 = self.req("POST", f"/api/products/{prod['id']}/stock", {"mode": "ADD", "qty": 10, "note": "Restock"}, token=tok)
        self.assertEqual(adj1["stock_qty"], 30)
        _, adj2 = self.req("POST", f"/api/products/{prod['id']}/stock", {"mode": "REDUCE", "qty": 5, "note": "Damaged"}, token=tok)
        self.assertEqual(adj2["stock_qty"], 25)

        # 3. Purchase Invoice (BEFORE_TAX + additional GST + batch_no) + Multi-bill Payment Out + Delete reversal
        _, pi1 = self.req("POST", "/api/purchases", {
            "supplier_id": sup["id"],
            "supplier_name": "Alpine Bottles Ltd",
            "supplier_gstin": "06AABCA1122K1Z3",
            "supplier_invoice_no": "AB-901",
            "discount_mode": "BEFORE_TAX",
            "discount_amount": 50.0,
            "additional_charges": 100.0,
            "additional_charge_gst_rate": 18.0,
            "items": [{"product_id": prod["id"], "qty": 10, "unit_price": 150.0, "discount_pct": 10.0, "gst_rate": 18.0, "batch_no": "B-02"}],
        }, token=tok)
        self.assertTrue(pi1["purchase_number"].startswith("PI-"))
        _, prods_now = self.req("GET", "/api/products", token=tok)
        p_row = [x for x in prods_now["products"] if x["id"] == prod["id"]][0]
        self.assertEqual(p_row["stock_qty"], 35)

        _, pout = self.req("POST", "/api/payments-out", {
            "supplier_id": sup["id"],
            "supplier_name": "Alpine Bottles Ltd",
            "payment_mode": "UPI",
            "allocations": [{"purchase_id": pi1["id"], "amount_applied": 1000.0, "discount_applied": 50.0}],
        }, token=tok)
        self.assertTrue(pout["payment_number"].startswith("POUT-"))
        _, pur_list = self.req("GET", "/api/purchases", token=tok)
        pi1_row = [x for x in pur_list["purchases"] if x["id"] == pi1["id"]][0]
        self.assertEqual(pi1_row["payment_status"], "PARTIAL")

        del_po_code, _ = self.req("DELETE", f"/api/payments-out/{pout['id']}", token=tok)
        self.assertEqual(del_po_code, 200)
        _, pur_rev = self.req("GET", "/api/purchases", token=tok)
        pi1_rev = [x for x in pur_rev["purchases"] if x["id"] == pi1["id"]][0]
        self.assertEqual(pi1_rev["payment_status"], "UNPAID")

        # 4. Purchase Return (deducts stock + delete restores), Debit Note, Purchase Order -> Convert
        _, pr = self.req("POST", "/api/purchase-returns", {
            "supplier_id": sup["id"],
            "supplier_name": "Alpine Bottles Ltd",
            "linked_purchase_id": pi1["id"],
            "items": [{"product_id": prod["id"], "item_name": prod["sku"], "qty": 4, "unit_price": 150.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertTrue(pr["voucher_number"].startswith("PR-"))
        _, pub_pr = self.req("GET", f"/api/public/purchase-vouchers/{pr['public_token']}")
        self.assertEqual(pub_pr["voucher"]["voucher_number"], pr["voucher_number"])
        _, prods_pr = self.req("GET", "/api/products", token=tok)
        self.assertEqual([x for x in prods_pr["products"] if x["id"] == prod["id"]][0]["stock_qty"], 31)
        self.req("DELETE", f"/api/purchase-returns/{pr['id']}", token=tok)
        _, prods_pr_del = self.req("GET", "/api/products", token=tok)
        self.assertEqual([x for x in prods_pr_del["products"] if x["id"] == prod["id"]][0]["stock_qty"], 35)

        _, dn = self.req("POST", "/api/debit-notes", {
            "supplier_name": "Alpine Bottles Ltd",
            "linked_purchase_id": pi1["id"],
            "items": [{"item_name": "Shortage claim", "qty": 1, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertTrue(dn["voucher_number"].startswith("DN-"))

        _, po = self.req("POST", "/api/purchase-orders", {
            "supplier_id": sup["id"],
            "supplier_name": "Alpine Bottles Ltd",
            "validity_days": 30,
            "items": [{"product_id": prod["id"], "item_name": "Preform 500ml", "qty": 5, "unit_price": 150.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertTrue(po["voucher_number"].startswith("PO-"))
        _, po_conv = self.req("POST", f"/api/purchase-orders/{po['id']}/convert", {}, token=tok)
        self.assertTrue(po_conv["purchase_number"].startswith("PI-"))

        # 5. Itemized Expense With GST + ITC Eligibility + Edit
        _, exp = self.req("POST", "/api/expenses", {
            "category": "Transport & Freight",
            "with_gst": True,
            "party_name": "Swift Cargo",
            "itc_eligibility": "ELIGIBLE",
            "items": [{"item_name": "Linehaul Freight", "qty": 1, "unit_price": 1000.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertAlmostEqual(exp["total_amount"], 1180.0, places=2)
        upd_exp_code, _ = self.req("PUT", f"/api/expenses/{exp['id']}", {
            "category": "Transport & Freight",
            "with_gst": True,
            "itc_eligibility": "INELIGIBLE",
            "items": [{"item_name": "Linehaul Freight", "qty": 1, "unit_price": 500.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(upd_exp_code, 200)

        # 6. Direct Record Payment on Invoice auto-creates Payment In receipt & Dashboard series include purchases/expenses
        _, unpaid_b = self.req("POST", "/api/bills", {
            "customer_name": "Payment Sync Buyer",
            "items": [{"product_id": prod["id"], "qty": 2, "unit_price": 220.0, "gst_rate": 18.0}],
        }, token=tok)
        _, pay_put = self.req("PUT", f"/api/bills/{unpaid_b['id']}/payment", {
            "payment_status": "PAID",
            "payment_mode": "UPI",
        }, token=tok)
        self.assertTrue(pay_put["payment_number"].startswith("PAYIN-"))
        _, pi_list = self.req("GET", "/api/payments-in", token=tok)
        self.assertTrue(any(p["payment_number"] == pay_put["payment_number"] for p in pi_list["payments_in"]))
        _, prof = self.req("GET", f"/api/bills/{unpaid_b['id']}/profit", token=tok)
        self.assertIn("sales_amount", prof)
        self.assertIn("cogs_amount", prof)
        self.assertIn("margin_pct", prof)
        _, dash2 = self.req("GET", "/api/dashboard", token=tok)
        self.assertIn("purchases", dash2["daily_sales_series"][0])
        self.assertIn("expenses", dash2["weekly_sales_series"][0])

        # 7. Mandatory GSTIN for B2B bills (create + edit), edit invoice payment sync, & client-only portal toggle
        b2b_bad_code, b2b_bad = self.req("POST", "/api/bills", {
            "bill_type": "B2B",
            "customer_name": "Missing GSTIN Buyer",
            "customer_gstin": "",
            "items": [{"product_id": prod["id"], "qty": 1, "unit_price": 220.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(b2b_bad_code, 400)

        _, b_edit = self.req("POST", "/api/bills", {
            "bill_type": "B2C",
            "customer_name": "Edit Sync Buyer",
            "amount_received": 0,
            "items": [{"product_id": prod["id"], "qty": 1, "unit_price": 220.0, "gst_rate": 18.0}],
        }, token=tok)
        edit_b2b_bad, _ = self.req("PUT", f"/api/bills/{b_edit['id']}", {
            "bill_type": "B2B",
            "customer_name": "Edit Sync Buyer",
            "customer_gstin": "",
            "amount_received": 100.0,
            "items": [{"product_id": prod["id"], "qty": 1, "unit_price": 220.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(edit_b2b_bad, 400)
        edit_ok, _ = self.req("PUT", f"/api/bills/{b_edit['id']}", {
            "bill_type": "B2C",
            "customer_name": "Edit Sync Buyer",
            "amount_received": 150.0,
            "payment_mode": "Cash",
            "items": [{"product_id": prod["id"], "qty": 1, "unit_price": 220.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(edit_ok, 200)
        _, pi_after_edit = self.req("GET", "/api/payments-in", token=tok)
        self.assertTrue(any(p.get("reference_no") == b_edit["bill_number"] and abs(p["amount_received"] - 150.0) < 0.01 for p in pi_after_edit["payments_in"]))

        _, clients_res = self.req("GET", "/api/clients", token=tok)
        apex = [c for c in clients_res["clients"] if c["username"] == "client1"][0]
        off_code, _ = self.req("POST", f"/api/clients/{apex['id']}/portal-toggle", {"enabled": False}, token=tok)
        self.assertEqual(off_code, 200)
        denied_code, _ = self.req("POST", "/api/auth/login", {"username": "client1", "password": "client123"})
        self.assertEqual(denied_code, 401)
        on_code, _ = self.req("POST", f"/api/clients/{apex['id']}/portal-toggle", {"enabled": True}, token=tok)
        self.assertEqual(on_code, 200)
        allowed_code, _ = self.req("POST", "/api/auth/login", {"username": "client1", "password": "client123"})
        self.assertEqual(allowed_code, 200)

    def test_phase3c_cash_bank_autobills_reports_pos_settings(self):
        code, adm = self.req("POST", "/api/auth/login", {"username": "admin", "password": "newpass123"})
        if code != 200:
            code, adm = self.req("POST", "/api/auth/login", {"username": "admin", "password": "admin123"})
        self.assertEqual(code, 200)
        tok = adm["token"]
        _, prods = self.req("GET", "/api/products", token=tok)
        prod = prods["products"][0]

        # 1. Cash & Bank: accounts, Adjust Money (Add/Reduce), Transfer validation & Contra
        _, cb0 = self.req("GET", "/api/cash-bank", token=tok)
        self.assertGreaterEqual(len(cb0["accounts"]), 2)
        cash_acc0 = [a for a in cb0["accounts"] if a["account_type"] == "CASH"][0]
        bank_acc0 = [a for a in cb0["accounts"] if a["account_type"] == "BANK"][0]
        cash_id, bank_id = cash_acc0["id"], bank_acc0["id"]

        adj_code, _ = self.req("POST", "/api/cash-bank/adjust", {"account_id": cash_id, "direction": "ADD", "amount": 5000.0, "notes": "Opening cash float"}, token=tok)
        self.assertEqual(adj_code, 201)
        same_tr_code, _ = self.req("POST", "/api/cash-bank/transfer", {"from_account_id": cash_id, "to_account_id": cash_id, "amount": 500.0}, token=tok)
        self.assertEqual(same_tr_code, 400)
        tr_code, _ = self.req("POST", "/api/cash-bank/transfer", {"from_account_id": cash_id, "to_account_id": bank_id, "amount": 1500.0, "notes": "Bank deposit"}, token=tok)
        self.assertEqual(tr_code, 201)
        _, cb1 = self.req("GET", "/api/cash-bank", token=tok)
        cash_bal = [a["current_balance"] for a in cb1["accounts"] if a["id"] == cash_id][0]
        bank_bal = [a["current_balance"] for a in cb1["accounts"] if a["id"] == bank_id][0]
        self.assertAlmostEqual(cash_bal - cash_acc0["current_balance"], 3500.0, places=2)
        self.assertAlmostEqual(bank_bal - bank_acc0["current_balance"], 1500.0, places=2)

        # 2. Automated Bills: create schedule + pause/resume + generate real Sales Invoice now
        ab_code, ab = self.req("POST", "/api/automated-bills", {
            "schedule_name": "Monthly Hotel Supply",
            "customer_name": "Auto Supply Buyer",
            "repeat_every_n": 1,
            "repeat_unit": "Months",
            "payment_terms_days": 7,
            "items": [{"product_id": prod["id"], "qty": 3, "unit_price": 200.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(ab_code, 201)
        gen_code, gen = self.req("POST", f"/api/automated-bills/{ab['id']}/generate", {}, token=tok)
        self.assertEqual(gen_code, 200)
        self.assertTrue(gen["bill_number"].startswith("VT/"))
        _, abs_list = self.req("GET", "/api/automated-bills", token=tok)
        ab_row = [x for x in abs_list["automated_bills"] if x["id"] == ab["id"]][0]
        self.assertEqual(ab_row["generated_count"], 1)

        # 3. Reports suite: GSTR-1 / GSTR-2 / GSTR-3B / P&L / Balance Sheet / Daybook / Bill Profit / HSN + GSTR-1 JSON download
        _, rep = self.req("GET", "/api/reports?period=all", token=tok)
        for key in ("gstr1", "gstr2", "gstr3b", "profit_loss", "balance_sheet", "daybook", "bill_profit"):
            self.assertIn(key, rep)
        self.assertGreaterEqual(len(rep["gstr1"]["sales"]), 1)
        self.assertGreaterEqual(len(rep["daybook"]), 1)

        # 4. Settings: Print Themes, Reminders, CA Sharing & Audit Activity Logs
        s_code, _ = self.req("POST", "/api/settings", {
            "invoice_theme": "Luxury",
            "invoice_theme_color": "#0f766e",
            "thermal_paper_size": "3 Inch",
            "pos_settings_json": '{"hide_customer":false,"fully_paid":true,"round_off":true,"hide_mrp":false,"printer_type":"Thermal (3 Inch)"}',
        }, token=tok)
        self.assertEqual(s_code, 200)
        _, alogs = self.req("GET", "/api/audit-logs", token=tok)
        self.assertGreaterEqual(len(alogs["logs"]), 1)

        # 5. Zero/negative stock invoicing + inline restock
        _, zprod = self.req("POST", "/api/products", {
            "sku": "NEG-BILL-SKU",
            "name": "On-the-Way Procured SKU",
            "item_type": "PRODUCT",
            "b2c_price": 100.0,
            "b2b_price": 90.0,
            "gst_rate": 18.0,
            "stock_qty": 0,
        }, token=tok)
        neg_code, neg_bill = self.req("POST", "/api/bills", {
            "customer_name": "Walk-in Zero Stock Buyer",
            "items": [{"product_id": zprod["id"], "qty": 4, "unit_price": 100.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(neg_code, 201)
        _, p_neg = self.req("GET", "/api/products", token=tok)
        z_after_bill = [x for x in p_neg["products"] if x["id"] == zprod["id"]][0]
        self.assertEqual(z_after_bill["stock_qty"], -4)
        edit_neg_code, _ = self.req("PUT", f"/api/bills/{neg_bill['id']}", {
            "customer_name": "Walk-in Zero Stock Buyer",
            "items": [{"product_id": zprod["id"], "qty": 6, "unit_price": 100.0, "gst_rate": 18.0}],
        }, token=tok)
        self.assertEqual(edit_neg_code, 200)
        _, p_neg2 = self.req("GET", "/api/products", token=tok)
        z_after_edit = [x for x in p_neg2["products"] if x["id"] == zprod["id"]][0]
        self.assertEqual(z_after_edit["stock_qty"], -6)
        add1_code, add1 = self.req("POST", f"/api/products/{zprod['id']}/stock", {"mode": "ADD", "qty": 10, "note": "Procured on delivery route"}, token=tok)
        self.assertEqual(add1_code, 200)
        self.assertEqual(add1["stock_qty"], 4)


if __name__ == "__main__":
    unittest.main()
