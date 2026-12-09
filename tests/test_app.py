import base64
import json
import os
from pathlib import Path
import tempfile
import threading
import unittest
import urllib.request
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
        with urllib.request.urlopen(r) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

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

        # Local PDF fallback scan
        sample_pdf = Path(__file__).resolve().parents[1] / "data" / "imports" / "mybillbook_pdfs" / "VT_IN_24-25_0001.pdf"
        if sample_pdf.is_file():
            b64 = base64.b64encode(sample_pdf.read_bytes()).decode("ascii")
            _, scan_res = self.req("POST", "/api/ai/scan-bill", {"filename": sample_pdf.name, "mime_type": "application/pdf", "data_base64": b64, "mode": "sales"}, token=adm_tok)
            self.assertEqual(scan_res["source"], "local_pdf")
            self.assertTrue(scan_res["extracted"]["invoice_number"].startswith("VT/IN/"))

        _, rep = self.req("GET", "/api/reports?period=monthly", token=adm_tok)
        self.assertEqual(rep["summary"]["total_bills"], 2)
        self.assertEqual(rep["summary"]["purchases_count"], 1)
        self.assertEqual(rep["summary"]["expenses_count"], 1)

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


if __name__ == "__main__":
    unittest.main()
