import json
import os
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

        # 9. Manufacturer label printing cost + Reports
        _, mc = self.req("POST", "/api/manufacturer-costs", {"manufacturer_name": "PrintPack India", "description": "200ml label plate", "amount": 4500.0}, token=adm_tok)
        self.assertGreater(mc["id"], 0)
        _, rep = self.req("GET", "/api/reports?period=monthly", token=adm_tok)
        self.assertEqual(rep["summary"]["total_bills"], 2)


if __name__ == "__main__":
    unittest.main()
