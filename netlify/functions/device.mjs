import { getStore } from "@netlify/blobs";
import { createHash, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const store = getStore("fdroid-web-data");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Max-Age": "86400" };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const hash = value => createHash("sha256").update(value).digest("hex");
const encryptionKey = () => {
  const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("DATA_ENCRYPTION_KEY debe ser una clave base64 de 32 bytes.");
  return key;
};
const seal = value => {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
};
const unseal = value => {
  if (!value) return null;
  const raw = Buffer.from(value, "base64"), iv = raw.subarray(0, 12), tag = raw.subarray(12, 28), data = raw.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), iv); decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"));
};
const validId = value => typeof value === "string" && /^[a-f0-9-]{36}$/i.test(value);
const cleanInventory = value => {
  if (!Array.isArray(value) || value.length > 150) throw new Error("Inventario no válido o demasiado grande.");
  return value.map(item => {
    if (!item || typeof item.packageId !== "string" || !/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)+$/.test(item.packageId)) throw new Error("Package ID no válido.");
    const versionCode = Number(item.versionCode);
    if (!Number.isSafeInteger(versionCode) || versionCode < 0) throw new Error("versionCode no válido.");
    return { packageId: item.packageId, name: String(item.name || item.packageId).slice(0, 120), versionCode, versionName: String(item.versionName || "").slice(0, 80), status: ["installed", "pending_install"].includes(item.status) ? item.status : "unknown", lastNotifiedCode: Number(item.lastNotifiedCode || 0) };
  });
};

export default async request => {
  const url = new URL(request.url);
  if (request.method === "GET" && url.searchParams.get("action") === "vapid") return json({ publicKey: process.env.VAPID_PUBLIC_KEY || "" });
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST" && request.method !== "DELETE") return json({ error: "Método no permitido." }, 405);
  try {
    const body = await request.json();
    const id = body.deviceId;
    const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") || body.deviceToken;
    if (!validId(id) || typeof token !== "string" || token.length < 32 || token.length > 200) return json({ error: "Credenciales de dispositivo no válidas." }, 401);
    const key = `device:${id}`;
    let record = await store.get(key, { type: "json" });
    if (body.create === true) {
      if (record) return json({ error: "El dispositivo ya existe." }, 409);
      record = { id, tokenHash: hash(token), inventoryEnc: seal([]), subscriptionEnc: null, createdAt: Date.now(), updatedAt: Date.now() };
    } else {
      if (!record || record.tokenHash !== hash(token)) return json({ error: "No autorizado." }, 401);
    }
    if (request.method === "DELETE" || body.deleteDevice === true) {
      await store.delete(key);
      return json({ ok: true, deleted: true });
    }
    let inventory = unseal(record.inventoryEnc) || [];
    let subscription = unseal(record.subscriptionEnc);
    if (body.inventory !== undefined) {
      const previous = new Map(inventory.map(item => [item.packageId, Number(item.lastNotifiedCode || 0)]));
      inventory = cleanInventory(body.inventory).map(item => ({ ...item, lastNotifiedCode: Math.max(item.lastNotifiedCode, previous.get(item.packageId) || 0) }));
      record.inventoryEnc = seal(inventory);
    }
    if (body.subscription !== undefined) {
      if (body.subscription === null || body.removeSubscription === true) subscription = null;
      else {
        const sub = body.subscription;
        if (!sub || typeof sub.endpoint !== "string" || !sub.endpoint.startsWith("https://") || !sub.keys?.p256dh || !sub.keys?.auth || sub.endpoint.length > 2048) return json({ error: "Suscripción Push no válida." }, 400);
        subscription = { endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) } };
      }
      record.subscriptionEnc = subscription ? seal(subscription) : null;
    }
    record.updatedAt = Date.now();
    await store.setJSON(key, record);
    return json({ ok: true, deviceId: id, inventoryCount: inventory.length, notificationsEnabled: !!subscription });
  } catch (error) {
    return json({ error: error.message || "Error interno." }, 400);
  }
};
