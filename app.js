/* F-Droid Web — vanilla JS client */
(() => {
  "use strict";

  // Cambia esta URL si en el futuro renombras o sustituyes el proxy.
  const PROXY_BASE = "https://fdroidcorsproxy.netlify.app";
  const PROXY_ENDPOINT = `${PROXY_BASE}/.netlify/functions/fdroid`;
  const INDEX_PATH = "/repo/index-v2.json";
  const API_PATH = "/api/v1/packages/";

  const PAGE_SIZE = 48;
  const DB_NAME = "fdroid-web-client";
  const DB_VERSION = 1;

  const state = {
    packages: [],
    byId: new Map(),
    filtered: [],
    visible: PAGE_SIZE,
    filter: "all",
    query: "",
    sort: "name",
    inventory: {},
    favorites: new Set(),
    index: null,
    loading: false
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    catalog: $("catalog"), search: $("searchInput"), sort: $("sortSelect"),
    status: $("statusText"), dot: $("statusDot"), count: $("appCount"),
    empty: $("emptyState"), more: $("loadMoreBtn"), dialog: $("appDialog"),
    dialogContent: $("dialogContent"), toast: $("toast")
  };

  function proxyUrl(path) {
    return `${PROXY_ENDPOINT}?path=${encodeURIComponent(path)}`;
  }

  async function fetchJson(path) {
    const response = await fetch(proxyUrl(path), { headers: { "Accept": "application/json" } });
    if (!response.ok) throw new Error(`HTTP ${response.status} al consultar ${path}`);
    return response.json();
  }

  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains("state")) db.createObjectStore("state");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function dbGet(key, fallback) {
    try {
      const db = await openDb();
      return await new Promise((resolve) => {
        const tx = db.transaction("state", "readonly");
        const req = tx.objectStore("state").get(key);
        req.onsuccess = () => { db.close(); resolve(req.result ?? fallback); };
        req.onerror = () => { db.close(); resolve(fallback); };
      });
    } catch { return fallback; }
  }

  async function dbSet(key, value) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction("state", "readwrite");
        tx.objectStore("state").put(value, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch { toast("No se pudo guardar en el almacenamiento local."); }
  }

  function text(value) {
    return value == null ? "" : String(value);
  }

  function cleanHtml(value) {
    const node = document.createElement("div");
    node.innerHTML = text(value);
    return node.textContent || node.innerText || "";
  }

  function localized(value) {
    if (value == null) return "";
    if (typeof value === "string" || typeof value === "number") return String(value);
    if (Array.isArray(value)) return value.length ? localized(value[0]) : "";
    if (typeof value === "object") {
      // F-Droid index-v2 usa códigos BCP-47 (p. ej. en-US), no sólo "en"/"es".
      const preferred = ["es", "es-ES", "en", "en-US"];
      for (const key of preferred) {
        if (value[key] != null) {
          const result = localized(value[key]);
          if (result) return result;
        }
      }
      for (const item of Object.values(value)) {
        const result = localized(item);
        if (result) return result;
      }
    }
    return "";
  }

  function metadataOf(pkg) {
    return pkg?.metadata || pkg || {};
  }

  function getAppName(pkg, id) {
    const meta = metadataOf(pkg);
    return localized(meta.name) || id;
  }

  function getSummary(pkg) {
    const meta = metadataOf(pkg);
    return cleanHtml(localized(meta.summary) || localized(meta.description)).replace(/\s+/g, " ").trim();
  }

  function getIcon(pkg) {
    const meta = metadataOf(pkg);
    const icon = meta.icon;
    let path = "";
    if (typeof icon === "string") path = icon;
    else if (icon && typeof icon === "object") {
      // En index-v2 el icono suele ser un objeto con name/sha256/size.
      path = icon.name || icon.path || "";
      if (!path) {
        const first = Object.values(icon).find(v => typeof v === "string");
        path = first || "";
      }
    }
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return `https://f-droid.org/repo/${String(path).replace(/^\/+/, "")}`;
  }

  function getVersions(pkg) {
    const versions = pkg?.versions || {};
    return Object.entries(versions).map(([key, value]) => {
      const manifest = value?.manifest || {};
      const file = value?.file || {};
      return {
        key,
        ...value,
        versionName: manifest.versionName ?? value.versionName ?? "",
        versionCode: manifest.versionCode ?? value.versionCode ?? (Number(key) || 0),
        apkName: file.name ?? value.apkName ?? value.apkname ?? value.apk ?? "",
        sha256: file.sha256 ?? value.sha256 ?? "",
        size: file.size ?? value.size ?? 0,
        added: value.added ?? 0
      };
    }).sort((a, b) => Number(b.versionCode || 0) - Number(a.versionCode || 0));
  }

  function getCurrentVersion(pkg) {
    return getVersions(pkg)[0] || null;
  }

  function getApkUrl(version) {
    if (!version) return "";
    const path = version.apkName || version.apkname || version.apk || version.file?.name;
    if (!path) return "";
    if (/^https?:\/\//i.test(path)) return path;
    return `https://f-droid.org/repo/${String(path).replace(/^\/+/, "")}`;
  }

  function normalizeIndex(index) {
    const packages = index.packages || {};
    return Object.entries(packages).map(([id, pkg]) => {
      const meta = metadataOf(pkg);
      const latest = getCurrentVersion(pkg);
      return {
        id,
        raw: pkg,
        name: getAppName(pkg, id),
        summary: getSummary(pkg),
        icon: getIcon(pkg),
        author: localized(meta.authorName) || localized(meta.author) || "",
        license: text(localized(meta.license)),
        categories: Array.isArray(meta.categories) ? meta.categories : [],
        source: text(meta.sourceName || meta.sourceCode),
        web: text(meta.webSite || meta.website),
        added: Number(meta.added || 0),
        lastUpdated: Number(meta.lastUpdated || meta.lastUpdatedDate || 0),
        latest,
        latestCode: Number(latest?.versionCode || 0),
        latestName: text(latest?.versionName || "")
      };
    });
  }

  function formatDate(seconds) {
    if (!seconds) return "Fecha no disponible";
    const date = new Date(Number(seconds) * 1000);
    if (Number.isNaN(date.getTime())) return "Fecha no disponible";
    return new Intl.DateTimeFormat("es-ES", { year: "numeric", month: "short", day: "numeric" }).format(date);
  }

  function escapeHtml(value) {
    return text(value).replace(/[&<>"']/g, ch => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[ch]));
  }

  function appCard(app) {
    const fav = state.favorites.has(app.id);
    const inv = state.inventory[app.id]?.status === "installed";
    const icon = app.icon
      ? `<img src="${escapeHtml(app.icon)}" alt="" loading="lazy" onerror="this.style.display='none'">`
      : `<span class="fallback-icon">${escapeHtml((app.name[0] || "?").toUpperCase())}</span>`;
    return `
      <article class="app-card" data-id="${escapeHtml(app.id)}">
        <button class="favorite-btn ${fav ? "selected" : ""}" data-favorite="${escapeHtml(app.id)}" aria-label="${fav ? "Quitar de favoritas" : "Añadir a favoritas"}">${fav ? "★" : "☆"}</button>
        <button class="card-main" data-open="${escapeHtml(app.id)}">
          <span class="app-icon">${icon}</span>
          <span class="app-info">
            <strong class="app-name">${escapeHtml(app.name)}</strong>
            <span class="app-id">${escapeHtml(app.id)}</span>
            <span class="app-summary">${escapeHtml(app.summary || "Sin descripción disponible.")}</span>
          </span>
        </button>
        <div class="card-meta">
          <span>${escapeHtml(app.license || "Licencia desconocida")}</span>
          <span class="version">${escapeHtml(app.latestName || "Sin versión")}</span>
          ${inv ? '<span class="installed-pill">En inventario</span>' : ""}
        </div>
      </article>`;
  }

  function applyFilters() {
    const q = state.query.toLocaleLowerCase("es");
    let list = state.packages.filter(app => {
      if (state.filter === "favorites" && !state.favorites.has(app.id)) return false;
      if (state.filter === "installed" && state.inventory[app.id]?.status !== "installed") return false;
      if (state.filter === "updates") {
        const item = state.inventory[app.id];
        if (!item || item.status !== "installed" || Number(item.versionCode || 0) >= app.latestCode) return false;
      }
      if (!q) return true;
      return [app.name, app.id, app.summary, app.author, app.license, ...(app.categories || [])]
        .join(" ").toLocaleLowerCase("es").includes(q);
    });

    if (state.sort === "updated") list.sort((a, b) => b.lastUpdated - a.lastUpdated || a.name.localeCompare(b.name, "es"));
    else if (state.sort === "package") list.sort((a, b) => a.id.localeCompare(b.id));
    else list.sort((a, b) => a.name.localeCompare(b.name, "es"));
    state.filtered = list;
    state.visible = PAGE_SIZE;
    render();
  }

  function render() {
    const visible = state.filtered.slice(0, state.visible);
    el.catalog.innerHTML = visible.map(appCard).join("");
    el.empty.classList.toggle("hidden", state.filtered.length !== 0);
    el.more.classList.toggle("hidden", state.visible >= state.filtered.length);
    el.count.textContent = state.filtered.length
      ? `${state.filtered.length.toLocaleString("es-ES")} resultados`
      : "";
    if (!state.filtered.length) el.catalog.innerHTML = "";
  }

  function detailHtml(app) {
    const versions = getVersions(app.raw);
    const installed = state.inventory[app.id];
    const latest = app.latest;
    const icon = app.icon ? `<img src="${escapeHtml(app.icon)}" alt="">` : `<span class="fallback-icon big">${escapeHtml((app.name[0] || "?").toUpperCase())}</span>`;
    const categories = (app.categories || []).map(c => `<span class="tag">${escapeHtml(c)}</span>`).join("");
    const versionRows = versions.slice(0, 12).map(v => {
      const url = getApkUrl(v);
      return `<div class="version-row">
        <div><strong>${escapeHtml(v.versionName || "Versión desconocida")}</strong><small>Code ${escapeHtml(v.versionCode || "—")} · ${escapeHtml(v.apkName || "APK no indicado")}</small></div>
        ${url ? `<a class="btn small" href="${escapeHtml(url)}" target="_blank" rel="noopener" download>Descargar APK ↗</a>` : '<span class="muted">Sin APK</span>'}
      </div>`;
    }).join("");

    return `
      <div class="detail-head">
        <div class="detail-icon">${icon}</div>
        <div><p class="eyebrow">APLICACIÓN ANDROID</p><h2>${escapeHtml(app.name)}</h2><p class="detail-package">${escapeHtml(app.id)}</p></div>
      </div>
      <p class="detail-summary">${escapeHtml(app.summary || "Sin descripción disponible.")}</p>
      <div class="detail-actions">
        <button class="btn primary" data-inventory="${escapeHtml(app.id)}">${installed?.status === "installed" ? "Quitar del inventario" : "Marcar como instalada"}</button>
        <button class="btn secondary" data-favorite="${escapeHtml(app.id)}">${state.favorites.has(app.id) ? "★ Favorita" : "☆ Añadir a favoritas"}</button>
        ${latest && getApkUrl(latest) ? `<a class="btn secondary" href="${escapeHtml(getApkUrl(latest))}" target="_blank" rel="noopener">Descargar última versión ↗</a>` : ""}
      </div>
      <div class="detail-facts">
        <div><small>Versión actual</small><strong>${escapeHtml(app.latestName || "Desconocida")}</strong></div>
        <div><small>Licencia</small><strong>${escapeHtml(app.license || "Desconocida")}</strong></div>
        <div><small>Última actualización</small><strong>${escapeHtml(formatDate(app.lastUpdated))}</strong></div>
        <div><small>Autor</small><strong>${escapeHtml(app.author || "No indicado")}</strong></div>
      </div>
      ${categories ? `<div class="tags">${categories}</div>` : ""}
      ${app.raw.description ? `<section class="detail-section"><h3>Descripción</h3><p class="long-description">${escapeHtml(cleanHtml(localized(app.raw.description)))}</p></section>` : ""}
      <section class="detail-section"><h3>Versiones disponibles</h3><div class="version-list">${versionRows || '<p class="muted">No hay versiones publicadas en el índice.</p>'}</div></section>
      ${app.web ? `<p class="external-link"><a href="${escapeHtml(app.web)}" target="_blank" rel="noopener">Sitio web del proyecto ↗</a></p>` : ""}
      <p class="notice">El inventario es local y virtual. Marcar una aplicación como instalada no comprueba si está instalada realmente en Android.</p>`;
  }

  function openDetails(id) {
    const app = state.byId.get(id);
    if (!app) return;
    el.dialogContent.innerHTML = detailHtml(app);
    el.dialog.showModal();
  }

  async function loadCatalog(force = false) {
    if (state.loading) return;
    state.loading = true;
    setStatus("Conectando con F-Droid…", "loading");
    $("refreshBtn").disabled = true;
    try {
      const cached = !force ? await dbGet("indexCache", null) : null;
      let index;
      if (cached?.savedAt && Date.now() - cached.savedAt < 6 * 60 * 60 * 1000) {
        index = cached.data;
        setStatus("Catálogo cargado desde caché local", "ok");
      } else {
        index = await fetchJson(INDEX_PATH);
        await dbSet("indexCache", { data: index, savedAt: Date.now() });
        setStatus("Catálogo actualizado desde F-Droid", "ok");
      }
      state.index = index;
      state.packages = normalizeIndex(index);
      state.byId = new Map(state.packages.map(app => [app.id, app]));
      applyFilters();
      el.status.textContent = `Catálogo listo · ${state.packages.length.toLocaleString("es-ES")} aplicaciones`;
    } catch (error) {
      console.error(error);
      setStatus(`No se pudo cargar el catálogo: ${error.message}`, "error");
      const cached = await dbGet("indexCache", null);
      if (cached?.data) {
        state.packages = normalizeIndex(cached.data);
        state.byId = new Map(state.packages.map(app => [app.id, app]));
        applyFilters();
        setStatus("Sin conexión: mostrando el último catálogo guardado", "warn");
      } else {
        el.catalog.innerHTML = `<div class="error-card"><strong>No se pudo cargar F-Droid</strong><p>${escapeHtml(error.message)}</p><button class="btn secondary" id="retryBtn">Reintentar</button></div>`;
        $("retryBtn")?.addEventListener("click", () => loadCatalog(true));
      }
    } finally {
      state.loading = false;
      $("refreshBtn").disabled = false;
    }
  }

  function setStatus(message, kind) {
    el.status.textContent = message;
    el.dot.className = `status-dot ${kind || ""}`;
  }

  let toastTimer;
  function toast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2600);
  }

  async function toggleFavorite(id) {
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    await dbSet("favorites", [...state.favorites]);
    applyFilters();
    if (el.dialog.open && state.byId.has(id)) openDetails(id);
  }

  async function toggleInventory(id) {
    const current = state.inventory[id];
    if (current?.status === "installed") {
      delete state.inventory[id];
      toast("Aplicación retirada del inventario virtual.");
    } else {
      const app = state.byId.get(id);
      state.inventory[id] = {
        status: "installed",
        versionCode: app?.latestCode || 0,
        versionName: app?.latestName || "",
        markedAt: Date.now()
      };
      toast("Aplicación añadida al inventario virtual.");
    }
    await dbSet("inventory", state.inventory);
    applyFilters();
    if (el.dialog.open && state.byId.has(id)) openDetails(id);
  }

  document.addEventListener("click", async (event) => {
    const open = event.target.closest("[data-open]");
    const fav = event.target.closest("[data-favorite]");
    const inv = event.target.closest("[data-inventory]");
    if (open) openDetails(open.dataset.open);
    if (fav) await toggleFavorite(fav.dataset.favorite);
    if (inv) await toggleInventory(inv.dataset.inventory);
  });

  $("closeDialog").addEventListener("click", () => el.dialog.close());
  el.dialog.addEventListener("click", (event) => {
    if (event.target === el.dialog) el.dialog.close();
  });
  $("refreshBtn").addEventListener("click", () => loadCatalog(true));
  $("loadMoreBtn").addEventListener("click", () => {
    state.visible += PAGE_SIZE;
    render();
  });
  $("clearSearch").addEventListener("click", () => {
    el.search.value = "";
    state.query = "";
    applyFilters();
  });
  el.search.addEventListener("input", () => {
    state.query = el.search.value.trim();
    applyFilters();
  });
  el.sort.addEventListener("change", () => {
    state.sort = el.sort.value;
    applyFilters();
  });
  document.querySelectorAll(".tab").forEach(tab => tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.toggle("active", t === tab));
    state.filter = tab.dataset.filter;
    applyFilters();
  }));
  $("themeBtn").addEventListener("click", () => {
    const dark = document.documentElement.dataset.theme !== "light";
    document.documentElement.dataset.theme = dark ? "light" : "dark";
    localStorage.setItem("fdroid-theme", dark ? "light" : "dark");
  });
  document.addEventListener("keydown", event => {
    if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
      event.preventDefault();
      el.search.focus();
    }
    if (event.key === "Escape" && el.dialog.open) el.dialog.close();
  });

  async function init() {
    const savedTheme = localStorage.getItem("fdroid-theme");
    if (savedTheme) document.documentElement.dataset.theme = savedTheme;
    state.favorites = new Set(await dbGet("favorites", []));
    state.inventory = await dbGet("inventory", {});
    await loadCatalog();
  }

  init();
})();