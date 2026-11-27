import { getStore } from "@netlify/blobs";
import webpush from "web-push";
import { createDecipheriv, createCipheriv, randomBytes } from "node:crypto";

const store = getStore("fdroid-web-data");
const API = "https://f-droid.org/api/v1/packages/";
const DEVICE_CONCURRENCY = 4;
const APP_CONCURRENCY = 25;
const packageCache = new Map();

const encryptionKey = () => {
  const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  return key;
};
const unseal = value => {
  if (!value) return null;
  const raw = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
};
const seal = value => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
};

async function latestFor(packageId) {
  if (!packageCache.has(packageId)) {
    packageCache.set(packageId, (async () => {
      const response = await fetch(API + encodeURIComponent(packageId), {
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(4000)
      });
      if (!response.ok) return null;
      const data = await response.json();
      const packages = Array.isArray(data) ? data : (Array.isArray(data.packages) ? data.packages : [data]);
      return packages.reduce((best, item) =>
        Number(item.versionCode || 0) > Number(best?.versionCode || 0) ? item : best, null);
    })().catch(() => null));
  }
  return packageCache.get(packageId);
}

async function processDevice({ key, value }, stats) {
  if (!value) return;
  let subscription = unseal(value.subscriptionEnc);
  const inventory = unseal(value.inventoryEnc) || [];
  if (!subscription || !Array.isArray(inventory)) return;
  let changed = false;

  const apps = inventory.filter(app => app.status === "installed");
  for (let offset = 0; offset < apps.length; offset += APP_CONCURRENCY) {
    await Promise.all(apps.slice(offset, offset + APP_CONCURRENCY).map(async app => {
      const latest = await latestFor(app.packageId);
      if (!latest) { stats.failed++; return; }
      stats.checked++;
      const code = Number(latest.versionCode || 0);
      if (!(code > Number(app.versionCode || 0) && code > Number(app.lastNotifiedCode || 0))) return;
      const payload = JSON.stringify({
        title: "F-Droid Web · Nueva actualización",
        body: `${app.name}: ${app.versionName || app.versionCode} → ${latest.versionName || code}`,
        packageId: app.packageId,
        tag: `fdroid-${app.packageId}-${code}`,
        url: `./?package=${encodeURIComponent(app.packageId)}`
      });
      try {
        await webpush.sendNotification(subscription, payload, { TTL: 86400 });
        app.lastNotifiedCode = code;
        changed = true;
        stats.notified++;
      } catch (error) {
        if ([404, 410].includes(error.statusCode)) {
          subscription = null;
          changed = true;
          stats.expired++;
        } else stats.failed++;
      }
    }));
  }

  value.lastCheckedAt = Date.now();
  value.inventoryEnc = seal(inventory);
  value.subscriptionEnc = subscription ? seal(subscription) : null;
  value.updatedAt = Date.now();
  await store.setJSON(key, value);
}

export default async () => {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return new Response("VAPID secrets are not configured", { status: 500 });
  webpush.setVapidDetails(subject, publicKey, privateKey);

  const listing = await store.list({ prefix: "device:" });
  const entries = listing.blobs || [];
  const stats = { devices: entries.length, checked: 0, notified: 0, expired: 0, failed: 0 };
  const records = await Promise.all(entries.map(async blob => ({
    key: blob.key,
    value: await store.get(blob.key, { type: "json" })
  })));

  for (let offset = 0; offset < records.length; offset += DEVICE_CONCURRENCY) {
    await Promise.all(records.slice(offset, offset + DEVICE_CONCURRENCY).map(record => processDevice(record, stats)));
  }

  console.log(JSON.stringify(stats));
  return new Response(JSON.stringify(stats), { headers: { "Content-Type": "application/json" } });
};

export const config = { schedule: "0 */6 * * *" };
