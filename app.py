#!/usr/bin/env python3
"""
VanyaBill - Local-First Billing, Inventory, Purchases & Client Portal System.
Thin entrypoint delegating to the modular `vanyabill` package.
"""

from vanyabill.auth import hash_password, verify_password  # noqa: F401
from vanyabill.db import (  # noqa: F401
    BASE_DIR,
    DATA_DIR,
    DB_PATH,
    HOST,
    PORT,
    STATIC_DIR,
    get_db,
    init_db,
    next_invoice_number,
    next_serial,
    now_iso,
    row_to_dict,
    rows_to_list,
    today_str,
)
from vanyabill.server import VanyaBillHandler, run_server  # noqa: F401

if __name__ == "__main__":
    run_server()
