/* IndexedDB local snapshot and offline mutation outbox store */

const DB_NAME = "vanyabill_offline_v1";
const DB_VERSION = 1;

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB unavailable"));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("outbox")) db.createObjectStore("outbox", { keyPath: "op_id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function kvGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readonly");
    const req = tx.objectStore("kv").get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function kvSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("kv", "readwrite");
    tx.objectStore("kv").put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export function getDeviceId() {
  let id = localStorage.getItem("vb_device_id");
  if (!id) {
    id = "MOB-" + Math.random().toString(36).slice(2, 8).toUpperCase();
    localStorage.setItem("vb_device_id", id);
  }
  return id;
}

export function nextTempNumber(prefix = "MOB") {
  const key = `vb_temp_seq_${prefix}`;
  const num = parseInt(localStorage.getItem(key) || "1", 10);
  localStorage.setItem(key, String(num + 1));
  return `${prefix}-${String(num).padStart(3, "0")}`;
}

export async function saveSnapshot(snapshot) {
  await kvSet("snapshot", snapshot);
}

export async function loadSnapshot() {
  return kvGet("snapshot");
}

export async function saveAuthCache(user, token) {
  await kvSet("auth", { user, token, cachedAt: new Date().toISOString() });
}

export async function loadAuthCache() {
  return kvGet("auth");
}

export async function clearAuthCache() {
  await kvSet("auth", null);
}

export async function enqueueOutbox(op) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    tx.objectStore("outbox").put(op);
    tx.oncomplete = () => resolve(op);
    tx.onerror = () => reject(tx.error);
  });
}

export async function listOutbox() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readonly");
    const req = tx.objectStore("outbox").getAll();
    req.onsuccess = () => {
      const items = (req.result || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeOutboxOps(opIds) {
  if (!opIds.length) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    opIds.forEach((id) => store.delete(id));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function appendSyncHistory(entries) {
  if (!entries.length) return;
  const current = (await kvGet("sync_history")) || [];
  const merged = [...entries, ...current].slice(0, 50);
  await kvSet("sync_history", merged);
}

export async function getSyncHistory() {
  return (await kvGet("sync_history")) || [];
}
