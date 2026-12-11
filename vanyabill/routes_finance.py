"""Phase 3C finance & automation handlers: Cash & Bank, Automated Bills, and Audit Activity Logs."""

from __future__ import annotations

import calendar
import json
import secrets
import sqlite3
from datetime import datetime, timedelta

from vanyabill.auth import authorize
from vanyabill.db import next_serial, now_iso, row_to_dict, rows_to_list, today_str
from vanyabill.routes_sales import compute_voucher_totals, create_bill_in_tx, resolve_bill_type


def log_audit(conn: sqlite3.Connection, user: dict | None, activity: str, details: str = "") -> None:
    """Record an audit activity entry cleanly."""
    conn.execute(
        "INSERT INTO audit_logs(actor_user_id, actor_name, activity, details, created_at) VALUES (?, ?, ?, ?, ?)",
        (user.get("id") if user else None, (user or {}).get("full_name") or (user or {}).get("username") or "System", activity, details, now_iso()),
    )


def _advance_schedule_date(date_str: str, every_n: int, unit: str) -> str:
    try:
        dt = datetime.strptime(date_str, "%Y-%m-%d").date()
    except ValueError:
        return date_str
    n = max(1, int(every_n or 1))
    u = (unit or "Months").strip()
    if u == "Days":
        return (dt + timedelta(days=n)).strftime("%Y-%m-%d")
    if u == "Weeks":
        return (dt + timedelta(days=7 * n)).strftime("%Y-%m-%d")
    if u == "Years":
        try:
            return dt.replace(year=dt.year + n).strftime("%Y-%m-%d")
        except ValueError:
            return dt.replace(year=dt.year + n, day=28).strftime("%Y-%m-%d")
    month = dt.month - 1 + n
    year = dt.year + month // 12
    month = month % 12 + 1
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day).strftime("%Y-%m-%d")


def compute_cash_bank_snapshot(conn: sqlite3.Connection) -> dict:
    """Build real-time balances & chronological ledger across Cash in Hand, Bank Accounts, and Unlinked Transactions."""
    accounts = rows_to_list(conn.execute("SELECT * FROM bank_accounts WHERE is_active = 1 ORDER BY CASE WHEN account_type='CASH' THEN 0 ELSE 1 END, id ASC").fetchall())
    cash_acc = next((a for a in accounts if a["account_type"] == "CASH"), None)
    primary_bank = next((a for a in accounts if a["account_type"] == "BANK"), None)
    acc_by_id = {int(a["id"]): a for a in accounts}

    def route_account_id(mode: str) -> int | str:
        m = (mode or "").strip().lower()
        if m == "cash":
            return int(cash_acc["id"]) if cash_acc else "UNLINKED"
        if any(k in m for k in ("upi", "bank", "card", "netbank", "cheque", "neft", "rtgs", "imps")):
            return int(primary_bank["id"]) if primary_bank else "UNLINKED"
        return "UNLINKED"

    entries: list[dict] = []

    for bt in rows_to_list(conn.execute("SELECT * FROM bank_transactions ORDER BY txn_date ASC, id ASC").fetchall()):
        is_in = bt["txn_type"] in ("ADJUST_ADD", "TRANSFER_IN")
        entries.append({
            "id": f"bt:{bt['id']}",
            "account_id": int(bt["account_id"]),
            "date": bt["txn_date"],
            "sort_ts": f"{bt['txn_date']}T00:00:00:{int(bt['id']):06d}",
            "type": "Add Money" if bt["txn_type"] == "ADJUST_ADD" else "Reduce Money" if bt["txn_type"] == "ADJUST_REDUCE" else "Transfer In" if bt["txn_type"] == "TRANSFER_IN" else "Transfer Out",
            "txn_no": bt["txn_number"],
            "party_name": bt["party_name"] or (acc_by_id.get(int(bt["account_id"]), {}).get("account_name") or ""),
            "mode": bt["payment_mode"] or ("Cash" if int(bt["account_id"]) == (cash_acc["id"] if cash_acc else -1) else "Bank"),
            "paid": 0.0 if is_in else round(float(bt["amount"] or 0), 2),
            "received": round(float(bt["amount"] or 0), 2) if is_in else 0.0,
            "notes": bt["notes"] or "",
        })

    for pi in rows_to_list(conn.execute("SELECT * FROM payments_in ORDER BY payment_date ASC, id ASC").fetchall()):
        amt = round(float(pi["amount_received"] or 0), 2)
        if amt <= 0:
            continue
        entries.append({
            "id": f"pi:{pi['id']}",
            "account_id": route_account_id(pi.get("payment_mode") or ""),
            "date": pi["payment_date"],
            "sort_ts": f"{pi['payment_date']}T01:00:00:{int(pi['id']):06d}",
            "type": "Payment In",
            "txn_no": pi["payment_number"],
            "party_name": pi["customer_name"],
            "mode": pi.get("payment_mode") or "Cash",
            "paid": 0.0,
            "received": amt,
            "notes": pi.get("notes") or "",
        })

    for po in rows_to_list(conn.execute("SELECT * FROM payments_out ORDER BY payment_date ASC, id ASC").fetchall()):
        amt = round(float(po["amount"] or 0), 2)
        if amt <= 0:
            continue
        entries.append({
            "id": f"po:{po['id']}",
            "account_id": route_account_id(po.get("payment_mode") or ""),
            "date": po["payment_date"],
            "sort_ts": f"{po['payment_date']}T02:00:00:{int(po['id']):06d}",
            "type": "Payment Out",
            "txn_no": po["payment_number"],
            "party_name": po["supplier_name"],
            "mode": po.get("payment_mode") or "Bank Transfer",
            "paid": amt,
            "received": 0.0,
            "notes": po.get("notes") or "",
        })

    for ex in rows_to_list(conn.execute("SELECT * FROM expenses WHERE payment_status != 'UNPAID' ORDER BY expense_date ASC, id ASC").fetchall()):
        amt = round(float(ex["total_amount"] or 0), 2)
        if amt <= 0:
            continue
        entries.append({
            "id": f"ex:{ex['id']}",
            "account_id": route_account_id(ex.get("payment_mode") or ""),
            "date": ex["expense_date"],
            "sort_ts": f"{ex['expense_date']}T03:00:00:{int(ex['id']):06d}",
            "type": "Expense",
            "txn_no": ex["expense_number"],
            "party_name": ex.get("party_name") or ex["category"],
            "mode": ex.get("payment_mode") or "Cash",
            "paid": amt,
            "received": 0.0,
            "notes": ex.get("category") or "",
        })

    entries.sort(key=lambda x: x["sort_ts"])
    balances: dict[int | str, float] = {int(a["id"]): round(float(a["opening_balance"] or 0), 2) for a in accounts}
    balances["UNLINKED"] = 0.0
    for e in entries:
        aid = e["account_id"]
        balances[aid] = round(balances.get(aid, 0.0) + e["received"] - e["paid"], 2)
        e["running_balance"] = balances[aid]

    for a in accounts:
        a["current_balance"] = balances.get(int(a["id"]), 0.0)
    unlinked_balance = round(balances.get("UNLINKED", 0.0), 2)
    total_balance = round(sum(a["current_balance"] for a in accounts) + unlinked_balance, 2)
    return {
        "accounts": accounts,
        "unlinked_balance": unlinked_balance,
        "total_balance": total_balance,
        "transactions": list(reversed(entries)),
    }


def handle_get(handler, conn: sqlite3.Connection, user: dict, path: str, qs: dict) -> bool:
    if path == "/api/cash-bank":
        if not authorize(handler, user, "reports", "sales", "purchases", "expenses"):
            return True
        handler.send_json(compute_cash_bank_snapshot(conn))
        return True

    if path == "/api/automated-bills":
        if not authorize(handler, user, "sales", "view_sales"):
            return True
        rows = rows_to_list(conn.execute("SELECT * FROM automated_bills ORDER BY id DESC").fetchall())
        for r in rows:
            try:
                r["items"] = json.loads(r.get("items_json") or "[]")
            except Exception:
                r["items"] = []
        handler.send_json({"automated_bills": rows})
        return True

    if path == "/api/audit-logs":
        if not authorize(handler, user, "settings", "reports"):
            return True
        logs = rows_to_list(conn.execute("SELECT * FROM audit_logs ORDER BY id DESC LIMIT 120").fetchall())
        if len(logs) < 10:
            for b in conn.execute("SELECT bill_number, customer_name, grand_total, created_at FROM bills ORDER BY id DESC LIMIT 12").fetchall():
                logs.append({"id": 0, "actor_name": "Staff", "activity": "Sales Invoice", "details": f"{b['bill_number']} · {b['customer_name']} · ₹{b['grand_total']:.2f}", "created_at": b["created_at"]})
            for p in conn.execute("SELECT purchase_number, supplier_name, grand_total, created_at FROM purchase_invoices ORDER BY id DESC LIMIT 8").fetchall():
                logs.append({"id": 0, "actor_name": "Staff", "activity": "Purchase Invoice", "details": f"{p['purchase_number']} · {p['supplier_name']} · ₹{p['grand_total']:.2f}", "created_at": p["created_at"]})
            logs.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
        handler.send_json({"logs": logs[:120]})
        return True

    return False


def handle_post(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path == "/api/cash-bank/accounts":
        if not authorize(handler, user, "settings", "reports", "sales", "purchases"):
            return True
        name = (body.get("account_name") or "").strip()
        if not name:
            handler.send_json({"error": "Account name is required"}, 400)
            return True
        acct_no = (body.get("account_number") or "").strip()
        re_acct = (body.get("confirm_account_number") or "").strip()
        if acct_no and re_acct and acct_no != re_acct:
            handler.send_json({"error": "Bank Account Number and Re-Entered Account Number must match"}, 400)
            return True
        atype = "CASH" if (body.get("account_type") or "").upper() == "CASH" else "BANK"
        cur = conn.execute(
            """INSERT INTO bank_accounts(account_name, account_type, opening_balance, as_of_date, account_number, ifsc_code, holder_name, bank_name, branch_name, upi_id, is_active, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)""",
            (
                name, atype, round(float(body.get("opening_balance") or 0), 2),
                body.get("as_of_date") or today_str(), acct_no,
                (body.get("ifsc_code") or "").strip().upper(),
                (body.get("holder_name") or "").strip(),
                (body.get("bank_name") or "").strip(),
                (body.get("branch_name") or "").strip(),
                (body.get("upi_id") or "").strip(),
                now_iso(),
            ),
        )
        log_audit(conn, user, "Bank Account Added", f"{name} ({atype})")
        handler.send_json({"id": cur.lastrowid}, 201)
        return True

    if path == "/api/cash-bank/adjust":
        if not authorize(handler, user, "reports", "sales", "purchases", "expenses"):
            return True
        aid = int(body.get("account_id") or 0)
        acc = conn.execute("SELECT * FROM bank_accounts WHERE id = ? AND is_active = 1", (aid,)).fetchone()
        if not acc:
            handler.send_json({"error": "Selected Cash/Bank account not found"}, 404)
            return True
        amt = round(float(body.get("amount") or 0), 2)
        if amt <= 0:
            handler.send_json({"error": "Adjustment amount must be greater than zero"}, 400)
            return True
        mode_dir = (body.get("direction") or "ADD").strip().upper()
        txn_type = "ADJUST_REDUCE" if mode_dir == "REDUCE" else "ADJUST_ADD"
        tdate = body.get("txn_date") or today_str()
        tnum = next_serial(conn, "bank_txn_seq", "BTXN")
        conn.execute(
            """INSERT INTO bank_transactions(account_id, txn_type, txn_number, txn_date, party_name, payment_mode, amount, notes, created_by_user_id, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (aid, txn_type, tnum, tdate, acc["account_name"], "Cash" if acc["account_type"] == "CASH" else "Bank Transfer", amt, body.get("notes") or "", user["id"], now_iso()),
        )
        log_audit(conn, user, "Cash/Bank Adjust", f"{txn_type} ₹{amt:.2f} on {acc['account_name']}")
        handler.send_json({"ok": True, "txn_number": tnum}, 201)
        return True

    if path == "/api/cash-bank/transfer":
        if not authorize(handler, user, "reports", "sales", "purchases", "expenses"):
            return True
        from_id = int(body.get("from_account_id") or 0)
        to_id = int(body.get("to_account_id") or 0)
        if from_id == to_id:
            handler.send_json({"error": "Cannot transfer between same account."}, 400)
            return True
        from_acc = conn.execute("SELECT * FROM bank_accounts WHERE id = ? AND is_active = 1", (from_id,)).fetchone()
        to_acc = conn.execute("SELECT * FROM bank_accounts WHERE id = ? AND is_active = 1", (to_id,)).fetchone()
        if not from_acc or not to_acc:
            handler.send_json({"error": "Source and destination accounts are required"}, 404)
            return True
        amt = round(float(body.get("amount") or 0), 2)
        if amt <= 0:
            handler.send_json({"error": "Transfer amount must be greater than zero"}, 400)
            return True
        tdate = body.get("txn_date") or today_str()
        gid = secrets.token_hex(6)
        tnum_out = next_serial(conn, "bank_txn_seq", "BTXN")
        tnum_in = next_serial(conn, "bank_txn_seq", "BTXN")
        now = now_iso()
        notes = body.get("notes") or f"Transfer: {from_acc['account_name']} -> {to_acc['account_name']}"
        conn.execute(
            """INSERT INTO bank_transactions(account_id, transfer_group_id, txn_type, txn_number, txn_date, party_name, payment_mode, amount, notes, created_by_user_id, created_at)
               VALUES (?, ?, 'TRANSFER_OUT', ?, ?, ?, 'Contra', ?, ?, ?, ?)""",
            (from_id, gid, tnum_out, tdate, f"To {to_acc['account_name']}", amt, notes, user["id"], now),
        )
        conn.execute(
            """INSERT INTO bank_transactions(account_id, transfer_group_id, txn_type, txn_number, txn_date, party_name, payment_mode, amount, notes, created_by_user_id, created_at)
               VALUES (?, ?, 'TRANSFER_IN', ?, ?, ?, 'Contra', ?, ?, ?, ?)""",
            (to_id, gid, tnum_in, tdate, f"From {from_acc['account_name']}", amt, notes, user["id"], now),
        )
        log_audit(conn, user, "Contra Transfer", f"₹{amt:.2f} from {from_acc['account_name']} to {to_acc['account_name']}")
        handler.send_json({"ok": True, "transfer_group_id": gid}, 201)
        return True

    if path == "/api/automated-bills":
        if not authorize(handler, user, "sales"):
            return True
        items = body.get("items") or []
        cname = (body.get("customer_name") or "").strip()
        if not items or not cname:
            handler.send_json({"error": "Customer name and at least one item are required"}, 400)
            return True
        btype = resolve_bill_type(body)
        if btype == "B2B" and not (body.get("customer_gstin") or "").strip():
            handler.send_json({"error": "Customer GSTIN is required for B2B automated bills"}, 400)
            return True
        start_dt = body.get("start_date") or today_str()
        unit = body.get("repeat_unit") or "Months"
        if unit not in ("Days", "Weeks", "Months", "Years"):
            unit = "Months"
        every_n = max(1, int(body.get("repeat_every_n") or 1))
        b_state = (conn.execute("SELECT value FROM settings WHERE key='business_state'").fetchone() or {"value": "Haryana"})["value"]
        c_state = body.get("customer_state") or b_state
        totals = compute_voucher_totals(
            body,
            [{
                "product_id": it.get("product_id"),
                "sku": it.get("sku") or "",
                "item_name": it.get("item_name") or "",
                "hsn_code": it.get("hsn_code") or "",
                "unit": it.get("unit") or "Unit",
                "qty": int(it.get("qty") or 1),
                "unit_price": float(it.get("unit_price") or 0),
                "gst_rate": float(it.get("gst_rate") or 0),
                "discount_pct": float(it.get("discount_pct") or 0),
                "discount_amount": float(it.get("discount_amount") or 0),
            } for it in items],
            c_state.strip().lower() != b_state.strip().lower(),
        )
        snum = next_serial(conn, "autobill_seq", "AUTO")
        cur = conn.execute(
            """INSERT INTO automated_bills(
                   schedule_number, schedule_name, bill_type, customer_id, customer_name, customer_phone, customer_gstin,
                   customer_state, customer_address, start_date, end_date, repeat_every_n, repeat_unit, payment_terms_days,
                   next_run_date, status, items_json, delivery_cost, label_printing_cost, additional_charges,
                   additional_charge_label, additional_charge_gst_rate, discount_mode, discount_amount, auto_round_off,
                   grand_total, notes, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                snum, (body.get("schedule_name") or f"{cname} Recurring").strip(), btype,
                body.get("customer_id"), cname, body.get("customer_phone") or "", (body.get("customer_gstin") or "").strip().upper(),
                c_state, body.get("customer_address") or "", start_dt, body.get("end_date") or "", every_n, unit,
                int(body.get("payment_terms_days") if body.get("payment_terms_days") is not None else 7),
                start_dt, json.dumps(totals["parsed_items"]), totals["deliv"], totals["label_cost"],
                totals["additional"], body.get("additional_charge_label") or "", totals["addl_gst_rate"],
                totals["discount_mode"], totals["discount_amount"], 1 if body.get("auto_round_off") else 0,
                totals["grand"], body.get("notes") or "", now_iso(),
            ),
        )
        log_audit(conn, user, "Automated Bill Created", f"{snum} · {cname} · Every {every_n} {unit}")
        handler.send_json({"id": cur.lastrowid, "schedule_number": snum, "grand_total": totals["grand"]}, 201)
        return True

    if path.startswith("/api/automated-bills/") and path.endswith("/status"):
        if not authorize(handler, user, "sales"):
            return True
        aid = int(path.split("/")[3])
        st = (body.get("status") or "").strip().upper()
        if st not in ("ACTIVE", "PAUSED", "COMPLETED"):
            handler.send_json({"error": "Invalid status"}, 400)
            return True
        conn.execute("UPDATE automated_bills SET status = ? WHERE id = ?", (st, aid))
        handler.send_json({"ok": True, "status": st})
        return True

    if path.startswith("/api/automated-bills/") and path.endswith("/generate"):
        if not authorize(handler, user, "sales"):
            return True
        aid = int(path.split("/")[3])
        row = row_to_dict(conn.execute("SELECT * FROM automated_bills WHERE id = ?", (aid,)).fetchone())
        if not row:
            handler.send_json({"error": "Automated schedule not found"}, 404)
            return True
        items = json.loads(row.get("items_json") or "[]")
        conn.execute("BEGIN IMMEDIATE")
        try:
            run_date = today_str()
            bid, bnum, ptok = create_bill_in_tx(
                conn,
                {
                    "bill_type": row["bill_type"],
                    "customer_id": row["customer_id"],
                    "customer_name": row["customer_name"],
                    "customer_phone": row["customer_phone"],
                    "customer_gstin": row["customer_gstin"],
                    "customer_state": row["customer_state"],
                    "customer_address": row["customer_address"],
                    "bill_date": run_date,
                    "payment_terms_days": row["payment_terms_days"],
                    "delivery_cost": row["delivery_cost"],
                    "label_printing_cost": row["label_printing_cost"],
                    "additional_charges": row["additional_charges"],
                    "additional_charge_label": row["additional_charge_label"],
                    "additional_charge_gst_rate": row["additional_charge_gst_rate"],
                    "discount_mode": row["discount_mode"],
                    "discount_amount": row["discount_amount"],
                    "auto_round_off": bool(row["auto_round_off"]),
                    "notes": row["notes"] or f"Auto-generated from {row['schedule_number']}",
                    "items": items,
                },
            )
            next_dt = _advance_schedule_date(row["next_run_date"] or run_date, row["repeat_every_n"], row["repeat_unit"])
            new_st = "COMPLETED" if (row["end_date"] and next_dt > row["end_date"]) else row["status"]
            conn.execute(
                "UPDATE automated_bills SET generated_count = generated_count + 1, last_run_date = ?, next_run_date = ?, status = ? WHERE id = ?",
                (run_date, next_dt, new_st, aid),
            )
            log_audit(conn, user, "Automated Bill Generated", f"{row['schedule_number']} -> {bnum}")
            conn.execute("COMMIT")
            handler.send_json({"bill_id": bid, "bill_number": bnum, "public_token": ptok, "next_run_date": next_dt, "status": new_st})
        except Exception as ex:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            handler.send_json({"error": str(ex)}, 400)
        return True

    return False


def handle_put(handler, conn: sqlite3.Connection, user: dict, path: str, body: dict) -> bool:
    if path.startswith("/api/cash-bank/accounts/"):
        if not authorize(handler, user, "settings", "reports", "sales", "purchases"):
            return True
        aid = int(path.split("/")[4])
        acc = conn.execute("SELECT * FROM bank_accounts WHERE id = ?", (aid,)).fetchone()
        if not acc:
            handler.send_json({"error": "Account not found"}, 404)
            return True
        name = (body.get("account_name") or acc["account_name"]).strip()
        acct_no = (body.get("account_number") or "").strip()
        re_acct = (body.get("confirm_account_number") or "").strip()
        if acct_no and re_acct and acct_no != re_acct:
            handler.send_json({"error": "Bank Account Number and Re-Entered Account Number must match"}, 400)
            return True
        conn.execute(
            """UPDATE bank_accounts SET account_name=?, opening_balance=?, as_of_date=?, account_number=?, ifsc_code=?, holder_name=?, bank_name=?, branch_name=?, upi_id=? WHERE id=?""",
            (
                name,
                round(float(body.get("opening_balance") if body.get("opening_balance") is not None else acc["opening_balance"]), 2),
                body.get("as_of_date") or acc["as_of_date"],
                acct_no,
                (body.get("ifsc_code") or "").strip().upper(),
                (body.get("holder_name") or "").strip(),
                (body.get("bank_name") or "").strip(),
                (body.get("branch_name") or "").strip(),
                (body.get("upi_id") or "").strip(),
                aid,
            ),
        )
        log_audit(conn, user, "Bank Account Updated", name)
        handler.send_json({"ok": True})
        return True
    return False


def handle_delete(handler, conn: sqlite3.Connection, user: dict, path: str) -> bool:
    if path.startswith("/api/automated-bills/"):
        if not authorize(handler, user, "sales"):
            return True
        aid = int(path.split("/")[3])
        conn.execute("DELETE FROM automated_bills WHERE id = ?", (aid,))
        log_audit(conn, user, "Automated Bill Deleted", f"Schedule #{aid}")
        handler.send_json({"ok": True})
        return True
    return False
