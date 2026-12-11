/* Business settings, invoicing prefix, default due days, Gemini AI key, RBAC staff management, and password change */
import { api, closeModal, esc, openModal, state, toast, triggerLoadAll, triggerRender } from "../state.js";

let pendingSignatureData = null;
let staffUsersCache = null;
let rolePresetsCache = {
  admin: ["dashboard", "sales", "view_sales", "parties", "inventory", "purchases", "expenses", "reports", "ai_scan", "settings"],
  manager: ["dashboard", "sales", "view_sales", "parties", "inventory", "purchases", "expenses", "reports", "ai_scan", "settings"],
  biller: ["dashboard", "sales", "view_sales", "parties", "inventory", "ai_scan"],
  ca: ["dashboard", "view_sales", "parties", "purchases", "expenses", "reports"],
  accountant: ["dashboard", "view_sales", "parties", "purchases", "expenses", "reports", "ai_scan"],
};
let allPermissionsCache = ["dashboard", "sales", "view_sales", "parties", "inventory", "purchases", "expenses", "reports", "ai_scan", "settings"];

const PERM_LABELS = {
  dashboard: "Dashboard",
  sales: "Create / Edit Sales",
  view_sales: "View Sales (Read-only)",
  parties: "Parties & Client Portal",
  inventory: "Inventory & Stock",
  purchases: "Purchases & Pay Out",
  expenses: "Expenses & Label Costs",
  reports: "GST & Financial Reports",
  ai_scan: "AI Bill Scan",
  settings: "Settings & Manage Users",
};

export async function loadStaffUsers() {
  try {
    const res = await api("/api/users");
    staffUsersCache = res.users || [];
    if (res.role_presets) rolePresetsCache = res.role_presets;
    if (res.all_permissions) allPermissionsCache = res.all_permissions;
    triggerRender();
  } catch (err) {
    toast(err.message, true);
  }
}

export function clearPendingSignature() {
  pendingSignatureData = "";
  triggerRender();
}

export function handleSignatureFile(input) {
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    pendingSignatureData = reader.result;
    const prev = document.getElementById("sig-preview");
    if (prev) prev.innerHTML = `<img src="${pendingSignatureData}" style="max-height:64px;" />`;
  };
  reader.readAsDataURL(file);
}

function renderUsersTab() {
  if (staffUsersCache === null) {
    setTimeout(() => { if (staffUsersCache === null) loadStaffUsers(); }, 0);
    return `<div class="card"><p style="color:#64748b;margin:0;">Loading team members...</p></div>`;
  }
  const rows = staffUsersCache.map((u) => {
    const permTags = (u.permissions || []).map((p) => `<span class="badge badge-b2c">${esc(PERM_LABELS[p] || p)}</span>`).join("");
    return `<tr>
      <td><strong>${esc(u.full_name)}</strong><br><small class="muted">@${esc(u.username)}</small></td>
      <td>${esc(u.phone || "—")}</td>
      <td><span class="badge ${u.role === "admin" ? "badge-b2b" : "badge-paid"}">${esc(u.role.toUpperCase())}</span></td>
      <td><div style="display:flex;flex-wrap:wrap;gap:4px;min-width:150px;">${permTags || "—"}</div></td>
      <td><span class="badge ${u.is_active ? "badge-paid" : "badge-unpaid"}">${u.is_active ? "Active" : "Disabled"}</span></td>
      <td><button class="btn btn-sm btn-outline" onclick="openEditStaffModal(${u.id})">Edit / Access</button></td>
    </tr>`;
  }).join("");

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 style="margin:0;">Staff &amp; Role Access (${staffUsersCache.length})</h3>
          <small style="color:#64748b;">Team members can sign in with their registered Phone Number or Username &amp; Password.</small>
        </div>
        <button class="btn btn-primary" onclick="openCreateStaffModal()">+ Add User / Staff</button>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Phone</th><th>Role</th><th>Allowed Modules</th><th>Status</th><th>Action</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
}

function renderPermCheckboxes(selectedPerms = [], disabled = false) {
  const set = new Set(selectedPerms);
  return `<div class="perm-grid">${allPermissionsCache.map((p) => `
    <label class="perm-chip">
      <input type="checkbox" name="staff-perm" value="${esc(p)}" ${set.has(p) ? "checked" : ""} ${disabled ? "disabled" : ""} />
      <span>${esc(PERM_LABELS[p] || p)}</span>
    </label>`).join("")}</div>`;
}

export function applyStaffRolePreset(role) {
  const preset = new Set(rolePresetsCache[role] || []);
  const isAdmin = role === "admin";
  document.querySelectorAll("input[name='staff-perm']").forEach((el) => {
    el.checked = preset.has(el.value);
    el.disabled = isAdmin;
  });
}

export function openCreateStaffModal() {
  const canCreateAdmin = state.user?.role === "admin";
  const defaultRole = "biller";
  const roles = canCreateAdmin ? ["biller", "manager", "accountant", "ca", "admin"] : ["biller", "manager", "accountant", "ca"];
  openModal("Add Team Member / Staff", `
    <form onsubmit="submitCreateStaff(event)">
      <div class="form-grid">
        <div class="field"><label>Full Name *</label><input id="st-name" required placeholder="e.g. Rahul Sharma" /></div>
        <div class="field"><label>Phone Number *</label><input id="st-phone" required placeholder="10-digit mobile for login" /></div>
        <div class="field"><label>Username (Optional)</label><input id="st-user" placeholder="Defaults to phone number" /></div>
        <div class="field"><label>Password (min 6 chars) *</label><input id="st-pass" type="password" minlength="6" required /></div>
        <div class="field"><label>Role *</label>
          <select id="st-role" onchange="applyStaffRolePreset(this.value)">
            ${roles.map((r) => `<option value="${r}" ${r === defaultRole ? "selected" : ""}>${r.toUpperCase()}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Email (Optional)</label><input id="st-email" type="email" /></div>
      </div>
      <div class="field"><label>Module Permissions</label>${renderPermCheckboxes(rolePresetsCache[defaultRole])}</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">Create User</button>
      </div>
    </form>`);
}

export async function submitCreateStaff(e) {
  e.preventDefault();
  const perms = [...document.querySelectorAll("input[name='staff-perm']:checked")].map((el) => el.value);
  try {
    await api("/api/users", {
      method: "POST",
      body: JSON.stringify({
        full_name: document.getElementById("st-name").value.trim(),
        phone: document.getElementById("st-phone").value.trim(),
        username: document.getElementById("st-user").value.trim(),
        password: document.getElementById("st-pass").value,
        role: document.getElementById("st-role").value,
        email: document.getElementById("st-email").value.trim(),
        permissions: perms,
      }),
    });
    closeModal();
    toast("Staff account created!");
    await loadStaffUsers();
  } catch (err) {
    toast(err.message, true);
  }
}

export function openEditStaffModal(uid) {
  const u = (staffUsersCache || []).find((x) => Number(x.id) === Number(uid));
  if (!u) return;
  const canAssignAdmin = state.user?.role === "admin";
  const roles = canAssignAdmin ? ["admin", "manager", "biller", "accountant", "ca"] : ["manager", "biller", "accountant", "ca"];
  openModal(`Edit Access — ${u.full_name}`, `
    <form onsubmit="submitEditStaff(event, ${u.id})">
      <div class="form-grid">
        <div class="field"><label>Full Name *</label><input id="est-name" required value="${esc(u.full_name)}" /></div>
        <div class="field"><label>Phone Number</label><input id="est-phone" value="${esc(u.phone || "")}" /></div>
        <div class="field"><label>Role</label>
          <select id="est-role" onchange="applyStaffRolePreset(this.value)" ${u.role === "admin" && !canAssignAdmin ? "disabled" : ""}>
            ${roles.map((r) => `<option value="${r}" ${r === u.role ? "selected" : ""}>${r.toUpperCase()}</option>`).join("")}
          </select>
        </div>
        <div class="field"><label>Status</label>
          <select id="est-active">
            <option value="1" ${u.is_active ? "selected" : ""}>Active</option>
            <option value="0" ${!u.is_active ? "selected" : ""}>Disabled</option>
          </select>
        </div>
        <div class="field"><label>New Password (leave blank to keep)</label><input id="est-pass" type="password" minlength="6" placeholder="Optional reset" /></div>
        <div class="field"><label>Email</label><input id="est-email" value="${esc(u.email || "")}" /></div>
      </div>
      <div class="field"><label>Module Permissions</label>${renderPermCheckboxes(u.permissions, u.role === "admin")}</div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button type="button" class="btn btn-outline" onclick="closeModal()">Cancel</button>
        <button type="submit" class="btn btn-primary">Update User</button>
      </div>
    </form>`);
}

export async function submitEditStaff(e, uid) {
  e.preventDefault();
  const perms = [...document.querySelectorAll("input[name='staff-perm']:checked")].map((el) => el.value);
  const pw = document.getElementById("est-pass").value.trim();
  try {
    await api(`/api/users/${uid}`, {
      method: "PUT",
      body: JSON.stringify({
        full_name: document.getElementById("est-name").value.trim(),
        phone: document.getElementById("est-phone").value.trim(),
        role: document.getElementById("est-role").value,
        is_active: document.getElementById("est-active").value === "1",
        email: document.getElementById("est-email").value.trim(),
        password: pw || undefined,
        permissions: perms,
      }),
    });
    closeModal();
    toast("User access updated!");
    await loadStaffUsers();
  } catch (err) {
    toast(err.message, true);
  }
}

export function renderSettings() {
  const s = state.settings;
  const sig = pendingSignatureData !== null ? pendingSignatureData : (s.signature_data || "");
  const activeTab = state.settingsTab || "company";
  return `
    <div class="topbar">
      <div><h2>Settings</h2><small style="color:#64748b;">Company Profile, Invoice Defaults (+7 Days Due), AI Key, &amp; Team Role Permissions</small></div>
      <button class="btn btn-outline" onclick="openSyncCenterModal()">↻ Phone Sync &amp; Tailscale Guide</button>
    </div>
    <div class="tabs">
      <button class="tab-btn ${activeTab === "company" ? "active" : ""}" onclick="state.settingsTab='company';renderApp()">Company &amp; Invoicing</button>
      <button class="tab-btn ${activeTab === "users" ? "active" : ""}" onclick="state.settingsTab='users';loadStaffUsers()">Manage Users &amp; Roles</button>
    </div>
    ${activeTab === "users" ? renderUsersTab() : `
    <form onsubmit="saveSettings(event)">
      <div class="dash-split">
        <div class="card">
          <div class="field"><label>Business Name *</label><input id="s-bname" required value="${esc(s.business_name || "")}" /></div>
          <div class="form-grid">
            <div class="field"><label>Company Phone Number</label><input id="s-phone" value="${esc(s.business_phone || "")}" /></div>
            <div class="field"><label>Company E-Mail</label><input id="s-email" value="${esc(s.business_email || "")}" /></div>
          </div>
          <div class="field"><label>Billing Address</label><textarea id="s-addr" rows="2">${esc(s.business_address || "")}</textarea></div>
          <div class="form-grid">
            <div class="field"><label>State</label><input id="s-state" value="${esc(s.business_state || "Haryana")}" /></div>
            <div class="field"><label>Pincode</label><input id="s-pin" value="${esc(s.business_pincode || "")}" /></div>
            <div class="field"><label>City</label><input id="s-city" value="${esc(s.business_city || "")}" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label>Are you GST Registered?</label>
              <select id="s-gstreg"><option value="Yes" ${s.gst_registered !== "No" ? "selected" : ""}>Yes</option><option value="No" ${s.gst_registered === "No" ? "selected" : ""}>No</option></select>
            </div>
            <div class="field"><label>GSTIN</label><input id="s-gstin" value="${esc(s.business_gstin || "")}" /></div>
            <div class="field"><label>PAN Number</label><input id="s-pan" value="${esc(s.business_pan || "")}" /></div>
          </div>
          <div class="form-grid">
            <div class="field"><label>Sales Invoice Prefix</label><input id="s-inv-prefix" value="${esc(s.invoice_prefix || "VT/IN/26-27/")}" placeholder="e.g. VT/IN/26-27/" /></div>
            <div class="field"><label>Default Due Days (Credit Period)</label><input id="s-due-days" type="number" min="0" max="365" value="${esc(s.default_due_days || "7")}" /></div>
            <div class="field"><label>Gemini API Key (AI Bill Scan)</label><input id="s-gemini-key" type="password" value="${esc(s.gemini_api_key || "")}" placeholder="Leave empty to disable AI Scan" /></div>
          </div>
          <div class="form-grid">
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-einv" ${s.enable_einvoicing === "1" ? "checked" : ""} /> Enable e-Invoicing</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tds" ${s.enable_tds === "1" ? "checked" : ""} /> Enable TDS</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tcs" ${s.enable_tcs === "1" ? "checked" : ""} /> Enable TCS</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-roadmap" ${s.show_roadmap_modules === "1" ? "checked" : ""} /> Show Roadmap Modules</label>
          </div>
        </div>

        <div class="card">
          <div class="form-grid">
            <div class="field"><label>Business Type</label><input id="s-btype" value="${esc(s.business_type || "Distributor")}" /></div>
            <div class="field"><label>Industry Type</label><input id="s-ind" value="${esc(s.industry_type || "FMCG")}" /></div>
          </div>
          <div class="field"><label>Business Registration Type</label><input id="s-reg" value="${esc(s.registration_type || "Sole Proprietorship")}" /></div>
          <div class="field"><label>Brand Name</label><input id="s-brand" value="${esc(s.brand_name || "VanyaSure")}" /></div>
          <div class="field" style="margin-top:10px;">
            <label>Signature (shown on invoices &amp; paper bills)</label>
            <div id="sig-preview" style="border:1.5px dashed #cbd5e1;border-radius:8px;padding:12px;min-height:80px;display:flex;align-items:center;justify-content:center;background:#f8fafc;">
              ${sig ? `<img src="${sig}" style="max-height:64px;" />` : `<span style="color:#94a3b8;font-size:12px;">No signature uploaded</span>`}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <input type="file" accept="image/*" onchange="handleSignatureFile(this)" />
              ${sig ? `<button type="button" class="btn btn-sm btn-danger" onclick="clearPendingSignature()">Remove</button>` : ""}
            </div>
          </div>
          <button class="btn btn-primary" style="width:100%;justify-content:center;margin-top:14px;" type="submit">Save Changes</button>
        </div>
      </div>
    </form>

    <div class="card">
      <div class="card-header"><h3>Account Security (Change Login Password)</h3></div>
      <form onsubmit="changeAdminPassword(event)" class="form-grid" style="align-items:end;">
        <div class="field" style="margin:0;"><label>Current Password *</label><input id="pw-cur" type="password" required /></div>
        <div class="field" style="margin:0;"><label>New Password (min 6 chars) *</label><input id="pw-new" type="password" minlength="6" required /></div>
        <button class="btn btn-outline" type="submit" style="justify-self:start;">Update Password</button>
      </form>
    </div>`}`;
}

export async function saveSettings(e) {
  e.preventDefault();
  const payload = {
    business_name: document.getElementById("s-bname").value,
    brand_name: document.getElementById("s-brand").value,
    business_phone: document.getElementById("s-phone").value,
    business_email: document.getElementById("s-email").value,
    business_address: document.getElementById("s-addr").value,
    business_state: document.getElementById("s-state").value,
    business_pincode: document.getElementById("s-pin").value,
    business_city: document.getElementById("s-city").value,
    gst_registered: document.getElementById("s-gstreg").value,
    business_gstin: document.getElementById("s-gstin").value,
    business_pan: document.getElementById("s-pan").value,
    invoice_prefix: document.getElementById("s-inv-prefix").value,
    default_due_days: String(Math.max(0, parseInt(document.getElementById("s-due-days").value || "7", 10) || 7)),
    gemini_api_key: document.getElementById("s-gemini-key").value,
    business_type: document.getElementById("s-btype").value,
    industry_type: document.getElementById("s-ind").value,
    registration_type: document.getElementById("s-reg").value,
    enable_einvoicing: document.getElementById("s-einv").checked ? "1" : "0",
    enable_tds: document.getElementById("s-tds").checked ? "1" : "0",
    enable_tcs: document.getElementById("s-tcs").checked ? "1" : "0",
    show_roadmap_modules: document.getElementById("s-roadmap").checked ? "1" : "0",
  };
  if (pendingSignatureData !== null) payload.signature_data = pendingSignatureData;
  await api("/api/settings", { method: "POST", body: JSON.stringify(payload) });
  pendingSignatureData = null;
  toast("Business Settings saved!");
  await triggerLoadAll();
  triggerRender();
}

export async function changeAdminPassword(e) {
  e.preventDefault();
  try {
    await api("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({
        current_password: document.getElementById("pw-cur").value,
        new_password: document.getElementById("pw-new").value,
      }),
    });
    document.getElementById("pw-cur").value = "";
    document.getElementById("pw-new").value = "";
    toast("Password updated!");
  } catch (err) {
    toast(err.message, true);
  }
}
