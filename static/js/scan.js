/* Shared Gemini AI + local PDF bill scanning helper */
import { api, state } from "./state.js";

export function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error("Select a file first."));
    if (file.size > 5 * 1024 * 1024) return reject(new Error("File exceeds the 5 MB limit."));
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Unable to read selected file."));
    reader.readAsDataURL(file);
  });
}

export async function runBillScan(file, mode) {
  const dataUrl = await readFileAsBase64(file);
  const res = await api("/api/ai/scan-bill", {
    method: "POST",
    body: JSON.stringify({
      filename: file.name,
      mime_type: file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "image/jpeg"),
      data_base64: dataUrl,
      mode,
    }),
  });
  return res;
}

export function matchCatalogProduct(extractedItem) {
  const name = String(extractedItem?.item_name || "").trim().toLowerCase();
  const hsn = String(extractedItem?.hsn_code || "").trim();
  if (!name) return null;
  let match = state.products.find((p) => p.name.trim().toLowerCase() === name);
  if (!match) {
    match = state.products.find((p) => {
      const pn = p.name.trim().toLowerCase();
      return (pn.includes(name) || name.includes(pn)) && (!hsn || !p.hsn_code || p.hsn_code === hsn);
    });
  }
  return match || null;
}

export function matchPartyByNameOrGstin(name, gstin) {
  const g = String(gstin || "").trim().toUpperCase();
  const n = String(name || "").trim().toLowerCase();
  if (g) {
    const byGstin = state.customers.find((c) => String(c.gstin || "").trim().toUpperCase() === g);
    if (byGstin) return byGstin;
  }
  if (n) {
    return state.customers.find((c) => (c.company_name || c.name || "").trim().toLowerCase() === n || (c.name || "").trim().toLowerCase() === n) || null;
  }
  return null;
}
