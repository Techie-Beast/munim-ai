/* Two-way Mac sync, optimistic offline replay, and Tailscale setup modal */
import { api, esc, fmtINR, openModal, state, toast, triggerLoadAll, triggerRender } from "./state.js";
import {
  appendSyncHistory,
  enqueueOutbox,
  getDeviceId,
  getSyncHistory,
  listOutbox,
  loadSnapshot,
  nextTempNumber,
  removeOutboxOps,
  saveSnapshot,
} from "./offline_db.js";

export function isNetworkError(err) {
  return !navigator.onLine || err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(String(err?.message || ""));
}

export async function persistStateSnapshot() {
  if (!state.user || state.user.role !== "admin") return;
  try {
    await saveSnapshot({
      syncedAt: new Date().toISOString(),
      products: state.products,
      customers: state.customers,
      bills: state.bills,
      purchases: state.purchases,
      paymentsOut: state.paymentsOut,
      expenses: state.expenses,
      quotations: state.quotations,
      clients: state.clients,
      mfgCosts: state.mfgCosts,
      settings: state.settings,
      dashboard: state.dashboard,
    });
  } catch (_) {}
}

export async function queueOfflineMutation(type, tempPrefix, payload) {
  const tempNumber = tempPrefix ? nextTempNumber(tempPrefix) : "";
  const op = {
    op_id: `${getDeviceId()}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    type,
    temp_number: tempNumber,
    payload,
    created_at: new Date().toISOString(),
  };
  await enqueueOutbox(op);
  await applyPendingOutboxToState();
  return op;
}

export async function applyPendingOutboxToState() {
  let pending = [];
  try {
    pending = await listOutbox();
  } catch (_) {
    return 0;
  }
  state.pendingSyncCount = pending.length;
  for (const op of pending) {
    if (op.type === "CREATE_BILL" && !state.bills.some((b) => b.offline_op_id === op.op_id)) {
      const p = op.payload || {};
      const items = (p.items || []).map((it) => {
        const sub = Number(it.qty || 0) * Number(it.unit_price || 0);
        const gst = sub * Number(it.gst_rate || 0) / 100;
        return { ...it, gst_amount: gst, line_total: sub + gst };
      });
      const subtotal = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
      const gstTotal = items.reduce((s, i) => s + Number(i.gst_amount || 0), 0);
      const grand = Math.max(0, subtotal + gstTotal + Number(p.delivery_cost || 0) + Number(p.label_printing_cost || 0) - Number(p.discount_amount || 0));
      state.bills.unshift({
        id: -Date.now(),
        offline_op_id: op.op_id,
        bill_number: `${op.temp_number} (Offline)`,
        bill_type: p.bill_type || (p.customer_gstin ? "B2B" : "B2C"),
        customer_name: p.customer_name || "Customer",
        customer_phone: p.customer_phone || "",
        customer_gstin: p.customer_gstin || "",
        customer_address: p.customer_address || "",
        bill_date: p.bill_date || op.created_at.slice(0, 10),
        due_date: p.due_date || "",
        subtotal,
        gst_total: gstTotal,
        grand_total: grand,
        amount_received: Number(p.amount_received || 0),
        payment_status: p.payment_status || "UNPAID",
        payment_mode: p.payment_mode || "Cash",
        delivery_status: "PENDING",
        public_token: "",
        items,
      });
      items.forEach((it) => {
        const prod = state.products.find((pr) => Number(pr.id) === Number(it.product_id));
        if (prod) {
          prod.stock_qty = Math.max(0, Number(prod.stock_qty || 0) - Number(it.qty || 0));
          prod.available_qty = Math.max(0, prod.stock_qty - Number(prod.reserved_qty || 0));
        }
      });
    } else if (op.type === "CREATE_EXPENSE" && !state.expenses.some((e) => e.offline_op_id === op.op_id)) {
      const p = op.payload || {};
      const sub = Number(p.subtotal || 0);
      const gst = p.with_gst ? sub * Number(p.gst_rate || 0) / 100 : 0;
      state.expenses.unshift({
        id: -Date.now(),
        offline_op_id: op.op_id,
        expense_number: `${op.temp_number} (Offline)`,
        expense_date: p.expense_date || op.created_at.slice(0, 10),
        category: p.category || "General",
        party_name: p.party_name || "",
        party_gstin: p.party_gstin || "",
        original_invoice_no: p.original_invoice_no || "",
        with_gst: p.with_gst ? 1 : 0,
        subtotal: sub,
        gst_rate: Number(p.gst_rate || 0),
        gst_amount: gst,
        total_amount: sub + gst,
        payment_mode: p.payment_mode || "Cash",
        payment_status: p.payment_status || "PAID",
        notes: p.notes || "",
      });
    } else if (op.type === "CREATE_PURCHASE" && !state.purchases.some((pi) => pi.offline_op_id === op.op_id)) {
      const p = op.payload || {};
      const items = p.items || [];
      const sub = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
      const gst = items.reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0) * Number(i.gst_rate || 0) / 100, 0);
      const grand = Math.max(0, sub + gst + Number(p.delivery_cost || 0) + Number(p.other_charges || 0) - Number(p.discount_amount || 0));
      state.purchases.unshift({
        id: -Date.now(),
        offline_op_id: op.op_id,
        purchase_number: `${op.temp_number} (Offline)`,
        supplier_name: p.supplier_name || "Supplier",
        supplier_invoice_no: p.supplier_invoice_no || "",
        supplier_gstin: p.supplier_gstin || "",
        purchase_date: p.purchase_date || op.created_at.slice(0, 10),
        gst_total: gst,
        grand_total: grand,
        amount_paid: Number(p.amount_paid || 0),
        payment_status: Number(p.amount_paid || 0) >= grand && grand > 0 ? "PAID" : Number(p.amount_paid || 0) > 0 ? "PARTIAL" : "UNPAID",
        items,
      });
    } else if (op.type === "CREATE_PARTY" && !state.customers.some((c) => c.offline_op_id === op.op_id)) {
      const p = op.payload || {};
      state.customers.unshift({ id: -Date.now(), offline_op_id: op.op_id, ...p });
    }
  }
  return pending.length;
}

export async function restoreOfflineSnapshotToState() {
  const snap = await loadSnapshot();
  if (!snap) return false;
  state.products = snap.products || [];
  state.customers = snap.customers || [];
  state.bills = snap.bills || [];
  state.purchases = snap.purchases || [];
  state.paymentsOut = snap.paymentsOut || [];
  state.expenses = snap.expenses || [];
  state.quotations = snap.quotations || [];
  state.clients = snap.clients || [];
  state.mfgCosts = snap.mfgCosts || [];
  state.settings = snap.settings || {};
  state.dashboard = snap.dashboard || {};
  state.lastSyncedAt = snap.syncedAt || "";
  state.offlineMode = true;
  await applyPendingOutboxToState();
  return true;
}

export async function syncWithMac(silent = false) {
  if (!state.user || state.user.role !== "admin") return;
  let pending = [];
  try {
    pending = await listOutbox();
  } catch (_) {}

  if (!pending.length) {
    await triggerLoadAll();
    state.offlineMode = false;
    state.lastSyncedAt = new Date().toISOString();
    triggerRender();
    if (!silent) toast("Synced latest snapshot from Mac.");
    return;
  }

  try {
    const res = await api("/api/sync/push", {
      method: "POST",
      body: JSON.stringify({ device_id: getDeviceId(), operations: pending }),
    });
    const syncedIds = (res.applied || []).map((a) => a.op_id);
    await removeOutboxOps(syncedIds);
    await appendSyncHistory(
      (res.applied || []).concat((res.conflicts || []).filter((c) => c.status === "REJECTED"))
        .map((x) => ({ ...x, synced_at: res.snapshot_time }))
    );
    await triggerLoadAll();
    state.offlineMode = false;
    state.lastSyncedAt = res.snapshot_time || new Date().toISOString();
    triggerRender();
    const conflictCount = (res.conflicts || []).length;
    toast(`Synced ${syncedIds.length} offline change(s) to Mac${conflictCount ? ` (${conflictCount} conflict note(s) logged)` : ""}.`);
  } catch (err) {
    if (!silent) toast(isNetworkError(err) ? "Mac is unreachable right now. Changes stay safely queued on this device." : err.message, true);
  }
}

export async function exportSyncBundle() {
  const pending = await listOutbox().catch(() => []);
  const bundle = { device_id: getDeviceId(), exported_at: new Date().toISOString(), operations: pending };
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `vanyabill_sync_${getDeviceId()}_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Exported ${pending.length} queued operation(s).`);
}

export async function importSyncBundle(input) {
  const file = input.files?.[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    const res = await api("/api/sync/push", {
      method: "POST",
      body: JSON.stringify({ device_id: data.device_id || "imported-file", operations: data.operations || [] }),
    });
    await appendSyncHistory((res.applied || []).map((x) => ({ ...x, synced_at: res.snapshot_time })));
    await triggerLoadAll();
    triggerRender();
    toast(`Imported ${(res.applied || []).length} operation(s) into Mac database.`);
  } catch (err) {
    toast(err.message, true);
  }
}

export async function openSyncCenterModal() {
  const pending = await listOutbox().catch(() => []);
  const localHistory = await getSyncHistory().catch(() => []);
  let serverLogs = [];
  if (navigator.onLine) {
    try {
      const res = await api("/api/sync/logs");
      serverLogs = res.logs || [];
    } catch (_) {}
  }
  const combinedLogs = serverLogs.length ? serverLogs : localHistory;
  const logRows = combinedLogs.slice(0, 20).map((l) => `<tr>
    <td><small>${esc(l.created_at || l.synced_at || "")}</small></td>
    <td>${esc(l.entity_type || l.type || "")}</td>
    <td>${esc(l.temp_number || "—")} → <strong>${esc(l.assigned_number || "—")}</strong></td>
    <td><span class="badge ${l.status === "APPLIED" ? "badge-paid" : l.status === "CONFLICT_RESOLVED" ? "badge-partial" : "badge-unpaid"}">${esc(l.status)}</span></td>
    <td><small>${esc(l.note || "")}</small></td>
  </tr>`).join("");

  const pendingRows = pending.map((op) => `<li><strong>${esc(op.temp_number || op.type)}</strong> · ${esc(op.type)} <small class="muted">(${esc(op.created_at)})</small></li>`).join("");

  openModal("Phone Offline Sync & Tailscale HTTPS", `
    <div class="card" style="margin-bottom:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
        <div>
          <strong>Status: ${navigator.onLine && !state.offlineMode ? "Connected to Mac" : "Offline Field Mode"}</strong><br>
          <small class="muted">Device ID: <code>${esc(getDeviceId())}</code> · Last sync: ${esc(state.lastSyncedAt || "Just now")}</small>
        </div>
        <button class="btn btn-primary" onclick="syncWithMac(false).then(openSyncCenterModal)">↻ Sync with Mac Now (${pending.length})</button>
      </div>
      ${pending.length ? `<ul style="margin:10px 0 0 18px;font-size:12.5px;">${pendingRows}</ul>` : `<p style="margin:10px 0 0;font-size:12.5px;color:#64748b;">No pending offline edits queued on this device.</p>`}
    </div>
    <div class="card" style="margin-bottom:12px;">
      <strong style="font-size:13px;">Install on iPhone / Android via Tailscale HTTPS</strong>
      <p style="font-size:12px;color:#475569;margin:6px 0;">Run <code>./start_tailscale.sh</code> on your Mac, open your <code>https://&lt;mac-name&gt;.ts.net</code> URL in Safari (iPhone) or Chrome (Android), and tap <strong>Add to Home Screen</strong>. The app caches your catalog &amp; parties locally for offline use.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
        <button class="btn btn-sm btn-outline" onclick="exportSyncBundle()">Export Offline Outbox (.json)</button>
        <label class="btn btn-sm btn-outline" style="cursor:pointer;">Import Outbox Bundle (.json)<input type="file" hidden accept=".json" onchange="importSyncBundle(this)" /></label>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Time</th><th>Action</th><th>Number Mapping</th><th>Status</th><th>Note</th></tr></thead>
        <tbody>${logRows || `<tr><td colspan="5" class="invoice-empty">No sync events recorded yet.</td></tr>`}</tbody>
      </table>
    </div>`);
}
