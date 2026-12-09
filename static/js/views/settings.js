/* Business settings, invoicing prefix, Gemini API key, roadmap toggle, and password change */
import { api, esc, state, toast, triggerLoadAll, triggerRender } from "../state.js";

let pendingSignatureData = null;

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

export function renderSettings() {
  const s = state.settings;
  const sig = pendingSignatureData !== null ? pendingSignatureData : (s.signature_data || "");
  return `
    <div class="topbar">
      <div><h2>Business Settings</h2><small style="color:#64748b;">Edit Your Company Settings, Invoice Prefix, AI Key, Phone Sync &amp; Password</small></div>
      <button class="btn btn-outline" onclick="openSyncCenterModal()">↻ Phone Sync &amp; Tailscale Guide</button>
    </div>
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
            <div class="field"><label>Gemini API Key (AI Bill Scan)</label><input id="s-gemini-key" type="password" value="${esc(s.gemini_api_key || "")}" placeholder="Paste Google AI Studio key" /></div>
          </div>
          <div class="form-grid">
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-einv" ${s.enable_einvoicing === "1" ? "checked" : ""} /> Enable e-Invoicing</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tds" ${s.enable_tds === "1" ? "checked" : ""} /> Enable TDS</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-tcs" ${s.enable_tcs === "1" ? "checked" : ""} /> Enable TCS</label>
            <label style="display:flex;align-items:center;gap:6px;font-size:13px;"><input type="checkbox" id="s-roadmap" ${s.show_roadmap_modules === "1" ? "checked" : ""} /> Show Roadmap / Coming Soon Modules</label>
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
        <button class="btn btn-outline" type="submit">Update Password</button>
      </form>
    </div>`;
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
