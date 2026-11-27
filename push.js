/* Web Push: requiere HTTPS, permiso explícito y claves VAPID configuradas en Netlify. */
(() => {
  "use strict";
  const BACKEND_BASE = (window.FDROID_CONFIG?.backendBase || "https://fdroidcorsproxy.netlify.app").replace(/\/$/, "");
  const API = `${BACKEND_BASE}/.netlify/functions/device`;
  const b64 = value => {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return Uint8Array.from(atob(normalized + "=".repeat((4 - normalized.length % 4) % 4)), c => c.charCodeAt(0));
  };
  async function request(path, options = {}) {
    const response = await fetch(`${API}${path}`, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  async function enable(inventory) {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("Este navegador no admite Web Push.");
    const permission = await Notification.requestPermission();
    if (permission !== "granted") throw new Error("No se concedió permiso para notificaciones.");
    const config = await request("?action=vapid");
    if (!config.publicKey) throw new Error("Falta configurar la clave pública VAPID en Netlify.");
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(config.publicKey) });
    await window.FDroidDevice.sync({ inventory, subscription: subscription.toJSON() });
    localStorage.setItem("fdroid-push-enabled", "1");
    return true;
  }
  async function disable() {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (subscription) {
      try { await window.FDroidDevice.sync({ subscription: null, removeSubscription: true }); } catch {}
      await subscription.unsubscribe();
    }
    localStorage.removeItem("fdroid-push-enabled");
  }
  window.FDroidPush = { enable, disable };
})();
