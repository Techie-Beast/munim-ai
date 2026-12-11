"""Products, stock ledger, and client order API handlers."""

from __future__ import annotations

import secrets
import sqlite3

from vanyabill.auth import authorize, has_permission
from vanyabill.db import next_serial, now_iso, rows_to_list
from vanyabill.routes_sales import create_bill_in_tx


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path == "/api/products":
        rows = conn.execute(
            """SELECT *, (stock_qty - reserved_qty) AS available_qty
               FROM products WHERE is_active = 1 ORDER BY id DESC"""
        ).fetchall()
        handler.send_json({"products": rows_to_list(rows)})
        return True

    if path == "/api/stock-ledger":
        if not authorize(handler, user, "inventory", "reports"):
            return True
        rows = conn.execute(
            """SELECT l.*, p.sku, p.name AS product_name
               FROM stock_ledger l JOIN products p ON l.product_id = p.id
               ORDER BY l.id DESC LIMIT 200"""
        ).fetchall()
        handler.send_json({"ledger": rows_to_list(rows)})
        return True

    if path == "/api/orders":
        if has_permission(user, "sales") or has_permission(user, "inventory"):
            rows = conn.execute("SELECT * FROM client_orders ORDER BY id DESC").fetchall()
        elif user["role"] == "client":
            rows = conn.execute("SELECT * FROM client_orders WHERE client_user_id = ? ORDER BY id DESC", (user["id"],)).fetchall()
        else:
            handler.send_json({"error": "Permission required"}, 403)
            return True
        orders = rows_to_list(rows)
        for o in orders:
            o["items"] = rows_to_list(conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (o["id"],)).fetchall())
            if o.get("bill_id"):
                b = conn.execute("SELECT bill_number, public_token FROM bills WHERE id = ?", (o["bill_id"],)).fetchone()
                if b:
                    o["bill_number"] = b["bill_number"]
                    o["bill_public_token"] = b["public_token"]
        handler.send_json({"orders": orders})
        return True

    return False


def handle_client_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path != "/api/orders":
        return False
    items = body.get("items") or []
    if not items:
        handler.send_json({"error": "Order must contain at least one item"}, 400)
        return True
    conn.execute("BEGIN IMMEDIATE")
    try:
        subtotal = 0.0
        gst_total = 0.0
        delivery_cost = 0.0
        resolved_items = []
        for it in items:
            pid = int(it["product_id"])
            qty = int(it["qty"])
            if qty <= 0:
                raise ValueError("Quantity must be positive")
            prod = conn.execute("SELECT * FROM products WHERE id = ? AND is_active = 1", (pid,)).fetchone()
            if not prod:
                raise ValueError(f"Product {pid} not found")
            avail = prod["stock_qty"] - prod["reserved_qty"]
            if avail < qty:
                raise ValueError(f"Insufficient available stock for {prod['name']} (Available: {avail}, Requested: {qty})")
            new_res = prod["reserved_qty"] + qty
            conn.execute("UPDATE products SET reserved_qty = ?, updated_at = ? WHERE id = ?", (new_res, now_iso(), pid))
            unit_price = float(prod["b2b_price"] or prod["b2c_price"] or 0)
            line_sub = round(unit_price * qty, 2)
            line_gst = round(line_sub * (float(prod["gst_rate"]) / 100.0), 2)
            line_deliv = round(float(prod["delivery_cost"]) * qty, 2)
            subtotal += line_sub
            gst_total += line_gst
            delivery_cost += line_deliv
            resolved_items.append((prod, qty, unit_price, line_gst, line_deliv, round(line_sub + line_gst, 2)))

        order_num = next_serial(conn, "order_seq", "ORD")
        otp = f"{secrets.randbelow(900000) + 100000}"
        grand = round(subtotal + gst_total + delivery_cost, 2)
        now = now_iso()
        cur = conn.execute(
            """INSERT INTO client_orders(order_number, client_user_id, client_name, client_company, client_phone, client_gstin, delivery_address, subtotal, gst_total, delivery_cost, grand_total, status, delivery_status, delivery_otp, notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING', ?, ?, ?, ?)""",
            (
                order_num,
                user["id"],
                user["full_name"],
                user["company_name"],
                body.get("phone") or user["phone"],
                user["gstin"],
                body.get("delivery_address") or user["address"],
                round(subtotal, 2),
                round(gst_total, 2),
                round(delivery_cost, 2),
                grand,
                otp,
                body.get("notes") or "",
                now,
                now,
            ),
        )
        oid = cur.lastrowid
        for prod, qty, u_price, _, l_deliv, l_tot in resolved_items:
            conn.execute(
                """INSERT INTO client_order_items(order_id, product_id, sku, item_name, qty, unit_price, gst_rate, delivery_cost, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (oid, prod["id"], prod["sku"], prod["name"], qty, u_price, prod["gst_rate"], l_deliv, l_tot),
            )
            p_after = conn.execute("SELECT stock_qty, reserved_qty FROM products WHERE id = ?", (prod["id"],)).fetchone()
            conn.execute(
                """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                   VALUES (?, 'RESERVE', 0, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                (prod["id"], qty, p_after["stock_qty"], p_after["reserved_qty"], order_num, f"Reserved for client order {order_num}", now),
            )
        conn.execute("COMMIT")
        handler.send_json({"order_id": oid, "order_number": order_num, "delivery_otp": otp, "grand_total": grand}, 201)
    except ValueError as ve:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        handler.send_json({"error": str(ve)}, 400)
    except Exception as ex:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        handler.send_json({"error": str(ex)}, 500)
    return True


def _extract_product_fields(body: dict) -> dict:
    item_type = (body.get("item_type") or "PRODUCT").strip().upper()
    if item_type not in ("PRODUCT", "SERVICE"):
        item_type = "PRODUCT"
    selling_price = float(body.get("selling_price") or body.get("b2c_price") or body.get("b2b_price") or 0)
    wholesale_price = float(body.get("wholesale_price") or body.get("b2b_price") or selling_price)
    purchase_price = float(body.get("purchase_price") or 0)
    disc_type = (body.get("discount_type") or "PERCENT").upper()
    if disc_type not in ("PERCENT", "FLAT"):
        disc_type = "PERCENT"
    return {
        "sku": (body.get("sku") or "").strip(),
        "name": (body.get("name") or "").strip(),
        "item_type": item_type,
        "description": body.get("description") or "",
        "category": body.get("category") or "General",
        "unit": body.get("unit") or "Unit",
        "secondary_unit": body.get("secondary_unit") or "",
        "conversion_rate": float(body.get("conversion_rate") or 1),
        "hsn_code": body.get("hsn_code") or "",
        "b2b_price": wholesale_price,
        "b2c_price": selling_price,
        "purchase_price": purchase_price,
        "sales_tax_inclusive": 1 if body.get("sales_tax_inclusive") else 0,
        "purchase_tax_inclusive": 1 if body.get("purchase_tax_inclusive") else 0,
        "gst_rate": float(body.get("gst_rate") or 0),
        "discount_type": disc_type,
        "discount_value": float(body.get("discount_value") or 0),
        "delivery_cost": float(body.get("delivery_cost") or 0),
        "low_stock_threshold": int(body.get("low_stock_threshold") if body.get("low_stock_threshold") is not None else 10),
        "enable_low_stock_alert": 1 if body.get("enable_low_stock_alert", True) else 0,
        "enable_batching": 1 if body.get("enable_batching") else 0,
        "batch_no": (body.get("batch_no") or "").strip(),
        "expiry_date": (body.get("expiry_date") or "").strip(),
        "mfg_date": (body.get("mfg_date") or "").strip(),
        "wholesale_min_qty": int(body.get("wholesale_min_qty") or 0),
    }


def handle_admin_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/products":
        if not authorize(handler, user, "inventory"):
            return True
        f = _extract_product_fields(body)
        sku = f["sku"]
        name = f["name"]
        if not sku or not name:
            handler.send_json({"error": "SKU and Product Name are required"}, 400)
            return True
        qty = int(body.get("stock_qty") or 0) if f["item_type"] == "PRODUCT" else 0
        now = now_iso()
        try:
            cur = conn.execute(
                """INSERT INTO products(
                       sku, name, item_type, description, category, unit, secondary_unit, conversion_rate,
                       hsn_code, b2b_price, b2c_price, purchase_price, sales_tax_inclusive, purchase_tax_inclusive,
                       gst_rate, discount_type, discount_value, delivery_cost, stock_qty, reserved_qty,
                       low_stock_threshold, enable_low_stock_alert, enable_batching, batch_no, expiry_date, mfg_date,
                       wholesale_min_qty, created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    sku, name, f["item_type"], f["description"], f["category"], f["unit"], f["secondary_unit"],
                    f["conversion_rate"], f["hsn_code"], f["b2b_price"], f["b2c_price"], f["purchase_price"],
                    f["sales_tax_inclusive"], f["purchase_tax_inclusive"], f["gst_rate"], f["discount_type"],
                    f["discount_value"], f["delivery_cost"], qty, f["low_stock_threshold"], f["enable_low_stock_alert"],
                    f["enable_batching"], f["batch_no"], f["expiry_date"], f["mfg_date"], f["wholesale_min_qty"], now, now,
                ),
            )
            pid = cur.lastrowid
            if qty != 0:
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'ADD', ?, 0, ?, 0, 'PRODUCT', ?, 'Initial stock added', ?)""",
                    (pid, qty, qty, sku, now),
                )
            handler.send_json({"id": pid, "sku": sku}, 201)
        except sqlite3.IntegrityError:
            handler.send_json({"error": f"SKU '{sku}' already exists"}, 409)
        return True

    if path.startswith("/api/products/") and path.endswith("/stock"):
        if not authorize(handler, user, "inventory"):
            return True
        pid = int(path.split("/")[3])
        if body.get("mode") in ("ADD", "REDUCE"):
            raw_qty = abs(int(body.get("qty") or 0))
            delta = raw_qty if body["mode"] == "ADD" else -raw_qty
        else:
            delta = int(body.get("qty_delta") or 0)
        note = (body.get("note") or body.get("remarks") or "Manual stock update").strip()
        conn.execute("BEGIN IMMEDIATE")
        try:
            prod = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            if not prod:
                raise ValueError("Product not found")
            new_qty = prod["stock_qty"] + delta
            if delta < 0 and new_qty < prod["reserved_qty"]:
                raise ValueError(f"Cannot reduce main stock below reserved quantity ({prod['reserved_qty']})")
            now = now_iso()
            conn.execute("UPDATE products SET stock_qty = ?, updated_at = ? WHERE id = ?", (new_qty, now, pid))
            ctype = "ADD" if delta >= 0 else "ADJUSTMENT"
            conn.execute(
                """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                   VALUES (?, ?, ?, 0, ?, ?, 'MANUAL', ?, ?, ?)""",
                (pid, ctype, delta, new_qty, prod["reserved_qty"], prod["sku"], note, now),
            )
            conn.execute("COMMIT")
            handler.send_json({"id": pid, "stock_qty": new_qty, "available_qty": new_qty - prod["reserved_qty"]})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    if path.startswith("/api/orders/") and path.endswith("/accept"):
        if not authorize(handler, user, "sales"):
            return True
        oid = int(path.split("/")[3])
        conn.execute("BEGIN IMMEDIATE")
        try:
            order = conn.execute("SELECT * FROM client_orders WHERE id = ?", (oid,)).fetchone()
            if not order:
                raise ValueError("Order not found")
            if order["status"] != "PENDING":
                raise ValueError(f"Order is already {order['status']}")
            items = conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (oid,)).fetchall()
            now = now_iso()
            bill_items_payload = []
            for it in items:
                prod = conn.execute("SELECT * FROM products WHERE id = ?", (it["product_id"],)).fetchone()
                if prod["stock_qty"] < it["qty"]:
                    raise ValueError(f"Main stock insufficient for {prod['name']}")
                new_stock = prod["stock_qty"] - it["qty"]
                new_res = max(0, prod["reserved_qty"] - it["qty"])
                conn.execute("UPDATE products SET stock_qty = ?, reserved_qty = ?, updated_at = ? WHERE id = ?", (new_stock, new_res, now, prod["id"]))
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'SALE', ?, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                    (prod["id"], -it["qty"], -it["qty"], new_stock, new_res, order["order_number"], f"Accepted order {order['order_number']}", now),
                )
                bill_items_payload.append({
                    "product_id": prod["id"],
                    "sku": prod["sku"],
                    "item_name": prod["name"],
                    "hsn_code": prod["hsn_code"],
                    "unit": prod["unit"],
                    "qty": it["qty"],
                    "unit_price": it["unit_price"],
                    "gst_rate": it["gst_rate"],
                    "skip_stock_deduct": True,
                })

            bill_id, bill_number, pub_tok = create_bill_in_tx(
                conn,
                {
                    "bill_type": "B2B" if order["client_gstin"] else "B2C",
                    "customer_name": order["client_company"] or order["client_name"],
                    "customer_phone": order["client_phone"],
                    "customer_address": order["delivery_address"],
                    "customer_gstin": order["client_gstin"],
                    "delivery_cost": order["delivery_cost"],
                    "notes": f"Generated from Client Order {order['order_number']}",
                    "order_id": oid,
                    "delivery_otp": order["delivery_otp"],
                    "items": bill_items_payload,
                },
            )
            conn.execute("UPDATE client_orders SET status = 'ACCEPTED', bill_id = ?, updated_at = ? WHERE id = ?", (bill_id, now, oid))
            conn.execute("COMMIT")
            handler.send_json({"ok": True, "bill_id": bill_id, "bill_number": bill_number, "public_token": pub_tok})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 500)
        return True

    if path.startswith("/api/orders/") and path.endswith("/reject"):
        if not authorize(handler, user, "sales"):
            return True
        oid = int(path.split("/")[3])
        conn.execute("BEGIN IMMEDIATE")
        try:
            order = conn.execute("SELECT * FROM client_orders WHERE id = ?", (oid,)).fetchone()
            if not order or order["status"] != "PENDING":
                raise ValueError("Pending order not found")
            items = conn.execute("SELECT * FROM client_order_items WHERE order_id = ?", (oid,)).fetchall()
            now = now_iso()
            for it in items:
                prod = conn.execute("SELECT * FROM products WHERE id = ?", (it["product_id"],)).fetchone()
                new_res = max(0, prod["reserved_qty"] - it["qty"])
                conn.execute("UPDATE products SET reserved_qty = ?, updated_at = ? WHERE id = ?", (new_res, now, prod["id"]))
                conn.execute(
                    """INSERT INTO stock_ledger(product_id, change_type, qty_delta, reserved_delta, balance_after, reserved_after, reference_type, reference_id, note, created_at)
                       VALUES (?, 'RELEASE', 0, ?, ?, ?, 'ORDER', ?, ?, ?)""",
                    (prod["id"], -it["qty"], prod["stock_qty"], new_res, order["order_number"], f"Released reservation for rejected order {order['order_number']}", now),
                )
            conn.execute("UPDATE client_orders SET status = 'REJECTED', updated_at = ? WHERE id = ?", (now, oid))
            conn.execute("COMMIT")
            handler.send_json({"ok": True})
        except ValueError as ve:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ve)}, 400)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path.startswith("/api/products/"):
        if not authorize(handler, user, "inventory"):
            return True
        pid = int(path.split("/")[3])
        f = _extract_product_fields(body)
        if not f["name"]:
            handler.send_json({"error": "Product Name is required"}, 400)
            return True
        conn.execute(
            """UPDATE products SET
                   name=?, item_type=?, description=?, category=?, unit=?, secondary_unit=?, conversion_rate=?,
                   hsn_code=?, b2b_price=?, b2c_price=?, purchase_price=?, sales_tax_inclusive=?, purchase_tax_inclusive=?,
                   gst_rate=?, discount_type=?, discount_value=?, delivery_cost=?, low_stock_threshold=?,
                   enable_low_stock_alert=?, enable_batching=?, batch_no=?, expiry_date=?, mfg_date=?,
                   wholesale_min_qty=?, updated_at=?
               WHERE id=?""",
            (
                f["name"], f["item_type"], f["description"], f["category"], f["unit"], f["secondary_unit"],
                f["conversion_rate"], f["hsn_code"], f["b2b_price"], f["b2c_price"], f["purchase_price"],
                f["sales_tax_inclusive"], f["purchase_tax_inclusive"], f["gst_rate"], f["discount_type"],
                f["discount_value"], f["delivery_cost"], f["low_stock_threshold"], f["enable_low_stock_alert"],
                f["enable_batching"], f["batch_no"], f["expiry_date"], f["mfg_date"], f["wholesale_min_qty"],
                now_iso(), pid,
            ),
        )
        handler.send_json({"ok": True})
        return True
    return False


def handle_delete(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path.startswith("/api/products/") and len(path.strip("/").split("/")) == 3:
        if not authorize(handler, user, "inventory"):
            return True
        pid = int(path.split("/")[3])
        conn.execute("UPDATE products SET is_active = 0, updated_at = ? WHERE id = ?", (now_iso(), pid))
        handler.send_json({"ok": True})
        return True
    return False
