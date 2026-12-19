/* Ritten-overzicht – static site, data decrypted in the browser with the club password. */
(() => {
  "use strict";

  // ------------------------------------------------------------ helpers
  const $ = (s, r = document) => r.querySelector(s);
  const NF0 = new Intl.NumberFormat("nl-BE", { maximumFractionDigits: 0 });
  const NF1 = new Intl.NumberFormat("nl-BE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const n0 = (x) => NF0.format(x), n1 = (x) => NF1.format(x);
  const hm = (s) => { const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60); return h ? `${h}u ${String(m).padStart(2, "0")}m` : `${m} min`; };
  const MONTHS = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const dateLong = (iso) => new Date(iso).toLocaleDateString("nl-BE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const dateShort = (iso) => new Date(iso).toLocaleDateString("nl-BE", { weekday: "short", day: "numeric", month: "short" });
  const timeOf = (iso) => iso.slice(11, 16);
  const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();

  /** h("div", {class:"x", onclick:fn}, "text", child) – text is always set as text, never as HTML. */
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else if (k === "style" && typeof v === "object") Object.assign(e.style, v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  const SVGNS = "http://www.w3.org/2000/svg";
  function s(tag, attrs, ...kids) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) if (v != null) e.setAttribute(k, v);
    for (const c of kids.flat()) if (c != null) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  }

  // tooltip
  const tip = $("#tip");
  function showTip(ev, parts) {
    tip.replaceChildren(...parts);
    tip.hidden = false;
    const x = (ev.touches ? ev.touches[0].clientX : ev.clientX), y = (ev.touches ? ev.touches[0].clientY : ev.clientY);
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.min(window.innerWidth - r.width - 8, Math.max(8, x + 14)) + "px";
    tip.style.top = Math.max(8, y - r.height - 12) + "px";
  }
  const hideTip = () => { tip.hidden = true; };

  // ------------------------------------------------------------ crypto + loading
  window.__enc = window.__enc || {};
  const b64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));
  const keyCache = new Map();
  let PASSWORD = null;

  async function keyFor(box, pw) {
    const id = box.salt + "|" + box.iter + "|" + pw;
    if (!keyCache.has(id)) {
      keyCache.set(id, (async () => {
        const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
        return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: b64(box.salt), iterations: box.iter },
          base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      })());
    }
    return keyCache.get(id);
  }
  async function decrypt(box, pw = PASSWORD) {
    const key = await keyFor(box, pw);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(box.iv) }, key, b64(box.ct));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  function loadScript(src) {
    return new Promise((ok, fail) => {
      const el = document.createElement("script");
      el.src = src; el.onload = () => { el.remove(); ok(); }; el.onerror = () => { el.remove(); fail(new Error(src)); };
      document.head.append(el);
    });
  }
  async function loadEnc(name, bust) {
    delete window.__enc[name];
    await loadScript(`data/${name}.enc.js?v=${encodeURIComponent(bust)}`);
    if (!window.__enc[name]) throw new Error("missing " + name);
    return decrypt(window.__enc[name]);
  }

  let INDEX = null, MAINT = null;
  const YEARS = {};
  async function getYear(y) {
    if (!YEARS[y]) YEARS[y] = loadEnc("y" + y, INDEX.generated).then((d) => {
      d.rides.forEach((r) => { r._d = new Date(r.start); });
      return d;
    });
    return YEARS[y];
  }

  // ------------------------------------------------------------ password gate
  const PW_KEY = "ritten_pw";
  const MAINT_SUFFIX = "_m"; // maintainer password = club password + "_m"
  /** Club password -> the site. Club password + "_m" -> the maintainer page (and the site). */
  async function tryPassword(pw) {
    try { INDEX = await decrypt(window.__enc.index, pw); PASSWORD = pw; return true; } catch { /* not the club password */ }
    if (!window.__enc.maint) return false;
    try { MAINT = await decrypt(window.__enc.maint, pw); } catch { return false; }
    if (pw.endsWith(MAINT_SUFFIX)) {
      const club = pw.slice(0, -MAINT_SUFFIX.length);
      try { INDEX = await decrypt(window.__enc.index, club); PASSWORD = club; } catch { /* site stays closed */ }
    }
    if (!INDEX || ["", "#", "#/"].includes(location.hash)) location.hash = "#/onderhoud";
    return true;
  }
  async function boot() {
    try { await loadScript(`data/index.enc.js?v=${Date.now()}`); }
    catch { document.body.replaceChildren(h("p", { class: "empty" }, "Geen gegevens gevonden. Draai eerst build.bat.")); return; }
    try { await loadScript(`data/maint.enc.js?v=${Date.now()}`); } catch { /* no maintainer list in this build */ }
    const saved = localStorage.getItem(PW_KEY) || sessionStorage.getItem(PW_KEY);
    if (saved && await tryPassword(saved)) return start();
    const gate = $("#gate"); gate.hidden = false; $("#pw").focus();
    $("#gate-form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const btn = $("#gate-btn"), pw = $("#pw").value;
      btn.disabled = true; $("#gate-msg").textContent = "";
      if (await tryPassword(pw)) {
        try { ($("#remember").checked ? localStorage : sessionStorage).setItem(PW_KEY, pw); } catch { /* storage blocked */ }
        gate.hidden = true; start();
      } else {
        $("#gate-msg").textContent = "Dat wachtwoord klopt niet.";
        btn.disabled = false; $("#pw").select();
      }
    });
  }
  $("#logout").addEventListener("click", () => {
    try { localStorage.removeItem(PW_KEY); sessionStorage.removeItem(PW_KEY); } catch { }
    location.hash = ""; location.reload();
  });

  async function start() {
    $("#topbar").hidden = false; $("#app").hidden = false;
    const club = INDEX ? INDEX.club : "";
    $("#brand-name").textContent = club ? `${club} · ritten` : "Ritten";
    document.title = `${club || "Club"} – ritten-overzicht`;
    window.addEventListener("hashchange", route);
    route();
  }

  // ------------------------------------------------------------ router
  let currentYear = null, cleanup = [];
  async function route() {
    const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    renderYearNav(parts[0]);
    if (MAINT && (parts[0] === "onderhoud" || !INDEX)) {
      closeRide(true);
      if (currentYear !== "maint") { currentYear = "maint"; renderMaint(); }
      return;
    }
    const years = INDEX.years.map((y) => y.year);
    if (!parts.length || !years.includes(+parts[0])) {
      closeRide(true);
      if (currentYear !== "home") { currentYear = "home"; renderHome(); }
      return;
    }
    const y = +parts[0];
    if (currentYear !== y) { currentYear = y; await renderYear(y); }
    if (parts[1]) openRide(y, parts[1]); else closeRide(true);
  }
  function renderYearNav(active) {
    const nav = $("#yearnav");
    nav.replaceChildren(
      ...(INDEX ? [h("a", { href: "#/", "aria-current": !active ? "page" : null }, "Overzicht"),
        ...INDEX.years.slice().reverse().map((y) => h("a", { href: `#/${y.year}`, "aria-current": String(y.year) === active ? "page" : null }, y.year))] : []),
      ...(MAINT ? [h("a", { href: "#/onderhoud", class: "maintlink", "aria-current": active === "onderhoud" ? "page" : null }, "✎ Onderhoud")] : [])
    );
  }
  function resetApp() {
    cleanup.forEach((f) => f()); cleanup = [];
    const app = $("#app"); app.replaceChildren(); window.scrollTo(0, 0); return app;
  }

  // ------------------------------------------------------------ home
  function renderHome() {
    const app = resetApp();
    const Y = INDEX.years;
    const tot = Y.reduce((a, y) => ({ km: a.km + y.km, climb: a.climb + y.climb_m, rides: a.rides + y.rides, mov: a.mov + y.moving_s }), { km: 0, climb: 0, rides: 0, mov: 0 });
    app.append(
      h("div", { class: "hero" },
        h("div", { class: "eyebrow" }, `${INDEX.club || "Club"} · sinds ${Y[0].year}`),
        h("h1", {}, `${n0(tot.km)} km samen gefietst`),
        h("p", {}, `${n0(tot.rides)} groepsritten, ${n0(tot.climb)} hoogtemeters en ${n0(tot.mov / 3600)} uur in het zadel. Kies een jaar voor het volledige overzicht.`)),
      h("section", {},
        h("div", { class: "years" }, Y.slice().reverse().map(yearCard)), missingLink(null)),
      h("footer", { class: "foot" }, `Bijgewerkt ${new Date(INDEX.generated).toLocaleString("nl-BE")}`)
    );
  }
  function yearCard(y) {
    const max = Math.max(...INDEX.years.flatMap((v) => v.months_km), 1);
    const W = 240, H = 48, bw = W / 12;
    const spark = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "none", "aria-hidden": "true" },
      y.months_km.map((v, i) => {
        const bh = v ? Math.max(3, (v / max) * (H - 2)) : 0;
        return s("rect", { x: i * bw + 2, y: H - bh, width: bw - 4, height: bh, rx: 3, fill: "var(--accent)" });
      }));
    return h("a", { class: "card yearcard", href: `#/${y.year}` },
      h("div", { class: "y" }, y.year),
      h("div", { class: "row" }, h("span", {}, h("b", { class: "num" }, n0(y.km)), " km"), h("span", {}, h("b", { class: "num" }, y.rides), " ritten"), h("span", {}, h("b", { class: "num" }, n0(y.climb_m)), " hm")),
      spark);
  }

  // ------------------------------------------------------------ year page
  async function renderYear(y) {
    const app = resetApp();
    app.append(h("p", { class: "empty" }, "Laden…"));
    const data = await getYear(y);
    if (currentYear !== y) return;
    const R = data.rides;
    const yi = INDEX.years.find((v) => v.year === y);
    const prev = INDEX.years.find((v) => v.year === y - 1);
    app.replaceChildren();

    const running = new Date().getFullYear() === y;
    app.append(h("div", { class: "hero" },
      h("div", { class: "eyebrow" }, `${INDEX.club || "Club"} · jaaroverzicht${running ? " (lopend jaar)" : ""}`),
      h("h1", {}, `${y} in de benen`),
      h("p", {}, `${R.length} groepsritten van ${dateShort(R[0].start)} tot ${dateShort(R[R.length - 1].start)}.`)));

    // tiles
    const delta = (cur, old) => {
      if (!old) return null;
      const p = Math.round((cur / old - 1) * 100);
      return h("span", { class: "delta " + (p >= 0 ? "up" : "down") }, `${p >= 0 ? "▲" : "▼"} ${Math.abs(p)}% t.o.v. ${y - 1}`);
    };
    const mov = R.reduce((a, r) => a + r.moving_s, 0), tot = R.reduce((a, r) => a + r.total_s, 0);
    const avg = yi.km / (mov / 3600);
    app.append(h("div", { class: "tiles" },
      tile("Kilometers", n0(yi.km), "km", delta(yi.km, prev && prev.km)),
      tile("Hoogtemeters", n0(yi.climb_m), "m", delta(yi.climb_m, prev && prev.climb_m)),
      tile("Groepsritten", yi.rides, "", delta(yi.rides, prev && prev.rides)),
      tile("Rijtijd", n0(mov / 3600), "uur", `+ ${n0((tot - mov) / 3600)} uur pauze`),
      tile("Gemiddelde", n1(avg), "km/u", "rijdend, zonder pauzes")));
    app.append(h("div", { class: "card fun" },
      h("span", {}, h("b", {}, n1(yi.climb_m / 8849) + "×"), " de Mount Everest"),
      h("span", {}, h("b", {}, n1(yi.climb_m / 1610) + "×"), " de Mont Ventoux (vanaf Bédoin)"),
      h("span", {}, h("b", {}, n0(yi.km / 40075 * 100) + "%"), " van een rondje rond de aarde"),
      h("span", {}, h("b", {}, n0(yi.km / R.length)), " km per rit gemiddeld")));

    // heat map
    const mapEl = h("div", { class: "map", id: "heatmap" });
    app.append(h("section", {}, h("h2", {}, "Alle ritten op één kaart"),
      h("p", { class: "sub" }, "Hoe feller de lijn, hoe vaker we er reden. Klik op een lijn om de rit te openen."), mapEl));
    drawHeat(mapEl, R, y);

    // month chart
    const monthEl = h("div", { class: "chart" });
    app.append(h("section", {}, h("h2", {}, "Kilometers per maand"),
      h("p", { class: "sub" }, prev ? `${y} vergeleken met ${y - 1}.` : `Verdeling over het jaar.`),
      h("div", { class: "card pad" },
        h("div", { class: "legend" }, h("span", {}, h("i", { style: { background: "var(--accent)" } }), y),
          prev ? h("span", {}, h("i", { class: "prev" }), y - 1) : null),
        monthEl)));
    const drawMonths = () => monthChart(monthEl, yi, prev, R);
    drawMonths(); onResize(drawMonths);

    // records
    app.append(h("section", {}, h("h2", {}, "Records van het jaar"),
      h("p", { class: "sub" }, "Klik op een record om de rit te bekijken."), recordsGrid(R, y)));

    // calendar
    app.append(h("section", {}, h("h2", {}, "Kalender"),
      h("p", { class: "sub" }, "Elk vakje is een dag; gekleurd als we samen reden."), calendar(R, y), missingLink(y)));

    // list
    app.append(h("section", {}, h("h2", {}, "Alle ritten"), rideTable(R, y), missingLink(y)));
    app.append(h("footer", { class: "foot" }, `Bijgewerkt ${new Date(INDEX.generated).toLocaleString("nl-BE")}`));
  }
  function tile(label, value, unit, foot) {
    return h("div", { class: "card tile" }, h("div", { class: "label" }, label),
      h("div", { class: "value num" }, value, unit ? h("small", {}, unit) : null),
      foot ? h("div", { class: "foot" }, foot) : null);
  }
  let resizeT;
  function onResize(fn) {
    let w = window.innerWidth;
    const f = () => { clearTimeout(resizeT); resizeT = setTimeout(() => { if (window.innerWidth !== w) { w = window.innerWidth; fn(); } }, 150); };
    window.addEventListener("resize", f); cleanup.push(() => window.removeEventListener("resize", f));
  }

  // ------------------------------------------------------------ maps
  const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;
  function baseMap(el, opts = {}) {
    const map = L.map(el, { zoomControl: true, scrollWheelZoom: false, preferCanvas: true, ...opts });
    addTiles(map);
    map.on("focus", () => map.scrollWheelZoom.enable());
    map.on("blur", () => map.scrollWheelZoom.disable());
    cleanup.push(() => map.remove());
    return map;
  }
  /** Background tiles: CARTO Voyager with a key (config.js), otherwise OpenStreetMap. Muted via CSS. */
  function addTiles(map) {
    const key = (window.SITE_CONFIG && window.SITE_CONFIG.cartoKey || "").trim();
    const layer = key
      ? L.tileLayer(`https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png?key=${encodeURIComponent(key)}`, {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>' })
      : L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
    layer.addTo(map);
    map.getContainer().classList.add("muted-tiles");
  }
  function drawHeat(el, R, y) {
    requestAnimationFrame(() => {
      const map = baseMap(el);
      const renderer = L.canvas({ tolerance: 6 });
      const color = css("--accent");
      const lines = R.map((r) => {
        const pl = L.polyline(r.track, { renderer, color, weight: 3, opacity: 0.28, lineJoin: "round" }).addTo(map);
        pl.on("mouseover", (ev) => { pl.setStyle({ opacity: 1, weight: 5 }); pl.bringToFront();
          showTip(ev.originalEvent, [h("b", {}, r.route), h("br"), `${dateShort(r.start)} · ${n1(r.dist_km)} km · ${n0(r.climb_m)} hm`]); });
        pl.on("mousemove", (ev) => showTip(ev.originalEvent, [h("b", {}, r.route), h("br"), `${dateShort(r.start)} · ${n1(r.dist_km)} km · ${n0(r.climb_m)} hm`]));
        pl.on("mouseout", () => { pl.setStyle({ opacity: 0.28, weight: 3 }); hideTip(); });
        pl.on("click", () => { hideTip(); location.hash = `#/${y}/${r.id}`; });
        return pl;
      });
      map.fitBounds(L.featureGroup(lines).getBounds(), { padding: [20, 20] });
    });
  }

  // ------------------------------------------------------------ month chart
  function monthChart(el, yi, prev, R) {
    const W = Math.max(320, el.clientWidth || 600), H = 240, m = { l: 44, r: 8, t: 8, b: 26 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const cur = yi.months_km, old = prev ? prev.months_km : null;
    const vmax = Math.max(...cur, ...(old || [0]), 1);
    const step = niceStep(vmax / 4);
    const top = Math.ceil(vmax / step) * step;
    const y = (v) => m.t + ih - (v / top) * ih;
    const bw = iw / 12, barW = Math.min(34, bw * 0.56);
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Kilometers per maand" });
    const grid = s("g", { class: "grid" });
    for (let v = 0; v <= top; v += step) {
      grid.append(s("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }),
        s("text", { x: m.l - 8, y: y(v) + 4, "text-anchor": "end" }, n0(v)));
    }
    svg.append(grid);
    const rideCount = Array(12).fill(0); R.forEach((r) => rideCount[r.month - 1]++);
    cur.forEach((v, i) => {
      const cx = m.l + bw * i + bw / 2;
      svg.append(s("text", { x: cx, y: H - 6, "text-anchor": "middle" }, MONTHS[i]));
      if (v > 0) {
        const bh = Math.max(4, y(0) - y(v));
        svg.append(s("path", { class: "bar", d: roundTop(cx - barW / 2, y(0) - bh, barW, bh, 4) }));
      }
      if (old && old[i] > 0) {
        const yy = y(old[i]);
        svg.append(s("line", { x1: cx - barW / 2 - 4, x2: cx + barW / 2 + 4, y1: yy, y2: yy, stroke: "var(--prev)", "stroke-width": 3, "stroke-linecap": "round" }));
      }
      const hit = s("rect", { class: "hit", x: m.l + bw * i, y: m.t, width: bw, height: ih });
      const tipParts = () => [h("b", {}, `${MONTHS[i]} ${yi.year}`), h("br"), `${n0(v)} km · ${rideCount[i]} ritten`,
        old ? h("br") : null, old ? `${yi.year - 1}: ${n0(old[i])} km` : null];
      hit.addEventListener("mousemove", (ev) => showTip(ev, tipParts()));
      hit.addEventListener("mouseleave", hideTip);
      svg.append(hit);
    });
    svg.append(s("line", { x1: m.l, x2: W - m.r, y1: y(0), y2: y(0), stroke: "var(--text-2)", "stroke-width": 1 }));
    el.replaceChildren(svg);
  }
  function niceStep(x) {
    const p = Math.pow(10, Math.floor(Math.log10(x))), f = x / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }
  function roundTop(x, y, w, hgt, r) {
    r = Math.min(r, w / 2, hgt);
    return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
  }

  // ------------------------------------------------------------ records
  function recordsGrid(R, y) {
    const by = (f, min = true) => R.filter((r) => f(r) != null).reduce((a, r) => (a == null || (min ? f(r) < f(a) : f(r) > f(a)) ? r : a), null);
    const maxBy = (f) => by(f, false), minBy = (f) => by(f, true);
    const tod = (r) => +r.start.slice(11, 13) * 60 + +r.start.slice(14, 16);
    // "FR 82 340 Blauberg" and "FR_82_340_Blauberg-1" -> "blauberg"
    const normRoute = (n) => n.toLowerCase().replace(/^(frenskes|fr)(?=[\s\d_]|$)/, "").replace(/\(.*?\)/g, "")
      .replace(/[\d_\-]+/g, " ").replace(/\s+/g, " ").trim() || n.toLowerCase();
    const nice = (k) => k.replace(/\b\w/g, (c) => c.toUpperCase());
    const cnt = new Map();
    R.forEach((r) => { const k = normRoute(r.route); const e = cnt.get(k) || { n: 0, last: r, k }; e.n++; e.last = r; cnt.set(k, e); });
    const pop = [...cnt.values()].sort((a, b) => b.n - a.n)[0];

    const recs = [
      ["Langste rit", "📏", maxBy((r) => r.dist_km), (r) => `${n1(r.dist_km)} km`],
      ["Meeste hoogtemeters", "⛰️", maxBy((r) => r.climb_m), (r) => `${n0(r.climb_m)} hm`],
      ["Snelste rit", "💨", maxBy((r) => (r.dist_km >= 30 ? r.avg_kmh : null)), (r) => `${n1(r.avg_kmh)} km/u gem.`],
      ["Hoogste topsnelheid", "🚀", maxBy((r) => r.max_kmh), (r) => `${n1(r.max_kmh)} km/u`],
      ["Steilste stuk", "📐", maxBy((r) => r.steepest && r.steepest.grade), (r) => `${n1(r.steepest.grade)}% over 500 m`],
      ["Langste koffiestop", "☕", maxBy((r) => r.longest_stop && r.longest_stop.s), (r) => hm(r.longest_stop.s)],
      ["Vroegste vertrek", "🌅", minBy(tod), (r) => timeOf(r.start)],
      ["Verst van de start", "🧭", maxBy((r) => r.farthest && r.farthest.km), (r) => `${n1(r.farthest.km)} km in vogelvlucht`],
    ];
    const grid = h("div", { class: "records" });
    for (const [k, ico, r, val] of recs) {
      if (!r) continue;
      grid.append(h("button", { class: "card record", onclick: () => { location.hash = `#/${y}/${r.id}`; } },
        h("span", { class: "ico", "aria-hidden": "true" }, ico), h("div", { class: "k" }, k),
        h("div", { class: "v num" }, val(r)), h("div", { class: "w" }, `${r.route} · ${dateShort(r.start)}`)));
    }
    if (pop && pop.n > 1) {
      grid.append(h("button", { class: "card record", onclick: () => { location.hash = `#/${y}/${pop.last.id}`; } },
        h("span", { class: "ico", "aria-hidden": "true" }, "🔁"), h("div", { class: "k" }, "Populairste bestemming"),
        h("div", { class: "v" }, nice(pop.k)), h("div", { class: "w" }, `${pop.n}× gereden · laatst ${dateShort(pop.last.start)}`)));
    }
    return grid;
  }

  // ------------------------------------------------------------ calendar
  function calendar(R, y) {
    const byDay = new Map();
    R.forEach((r) => { const d = r.date; const e = byDay.get(d) || { km: 0, rides: [] }; e.km += r.dist_km; e.rides.push(r); byDay.set(d, e); });
    const kms = [...byDay.values()].map((e) => e.km).sort((a, b) => a - b);
    const q = (p) => kms[Math.min(kms.length - 1, Math.floor(p * kms.length))];
    const cuts = [q(0.2), q(0.4), q(0.6), q(0.8)];
    const level = (km) => 1 + cuts.filter((c) => km > c).length;
    const jan1 = new Date(Date.UTC(y, 0, 1));
    const offset = (jan1.getUTCDay() + 6) % 7; // Monday = 0
    const days = (Date.UTC(y + 1, 0, 1) - jan1) / 864e5;
    const weeks = Math.ceil((days + offset) / 7);
    const grid = h("div", { class: "cal", style: { gridTemplateColumns: `28px repeat(${weeks}, minmax(10px, 1fr))` } });
    ["ma", "", "wo", "", "vr", "", "zo"].forEach((t, i) => grid.append(h("div", { style: { gridColumn: 1, gridRow: i + 2 } }, t)));
    for (let mo = 0; mo < 12; mo++) {
      const i = (Date.UTC(y, mo, 1) - jan1) / 864e5;
      grid.append(h("div", { class: "m", style: { gridColumn: `${Math.floor((i + offset) / 7) + 2} / span 4` } }, MONTHS[mo]));
    }
    for (let i = 0; i < days; i++) {
      const d = new Date(jan1.getTime() + i * 864e5);
      const iso = d.toISOString().slice(0, 10);
      const col = Math.floor((i + offset) / 7) + 2, row = ((i + offset) % 7) + 2;
      const e = byDay.get(iso);
      const cell = h("div", { class: "c" + (e ? " on" : ""), style: { gridColumn: col, gridRow: row } });
      if (e) {
        cell.style.background = `var(--seq-${level(e.km)})`;
        const parts = () => [h("b", {}, dateShort(iso)), ...e.rides.flatMap((r) => [h("br"), `${r.route} · ${n1(r.dist_km)} km`])];
        cell.addEventListener("mousemove", (ev) => showTip(ev, parts()));
        cell.addEventListener("mouseleave", hideTip);
        cell.addEventListener("click", () => { hideTip(); location.hash = `#/${y}/${e.rides[0].id}`; });
        cell.setAttribute("aria-label", `${iso}: ${e.rides.map((r) => r.route).join(", ")}`);
        cell.tabIndex = 0;
        cell.addEventListener("keydown", (ev) => { if (ev.key === "Enter") location.hash = `#/${y}/${e.rides[0].id}`; });
      }
      grid.append(cell);
    }
    const leg = h("div", { class: "cal-legend" }, "kort",
      [1, 2, 3, 4, 5].map((l) => h("span", { class: "c", style: { background: `var(--seq-${l})` } })), "lang",
      h("span", { style: { marginLeft: "14px" } }, ""), h("span", { class: "c", style: { background: "var(--surface-2)" } }), "geen rit");
    return h("div", { class: "card calwrap" }, grid, leg);
  }

  // ------------------------------------------------------------ ride table
  function rideTable(R, y) {
    const cols = [
      { k: "start", t: "Datum", v: (r) => r.start, f: (r) => `${dateShort(r.start)} ${timeOf(r.start)}` },
      { k: "route", t: "Route", v: (r) => r.route.toLowerCase(), f: (r) => r.route },
      { k: "km", t: "km", r: 1, v: (r) => r.dist_km, f: (r) => n1(r.dist_km) },
      { k: "hm", t: "hm", r: 1, v: (r) => r.climb_m, f: (r) => n0(r.climb_m) },
      { k: "avg", t: "km/u", r: 1, v: (r) => r.avg_kmh || 0, f: (r) => r.avg_kmh ? n1(r.avg_kmh) : "–" },
      { k: "mov", t: "Rijtijd", r: 1, v: (r) => r.moving_s, f: (r) => hm(r.moving_s) },
    ];
    let sortK = "start", dir = -1;
    const tbody = h("tbody");
    const thead = h("tr");
    const draw = () => {
      const c = cols.find((x) => x.k === sortK);
      const rows = R.slice().sort((a, b) => (c.v(a) > c.v(b) ? 1 : c.v(a) < c.v(b) ? -1 : 0) * dir);
      tbody.replaceChildren(...rows.map((r) => h("tr", { class: "click", tabindex: 0,
        onclick: () => { location.hash = `#/${y}/${r.id}`; },
        onkeydown: (ev) => { if (ev.key === "Enter") location.hash = `#/${y}/${r.id}`; } },
        cols.map((x) => h("td", { class: (x.r ? "r " : "") + "num" }, x.f(r))))));
      thead.querySelectorAll("th").forEach((th) => th.setAttribute("aria-sort", th.dataset.k === sortK ? (dir > 0 ? "ascending" : "descending") : "none"));
    };
    cols.forEach((c) => thead.append(h("th", { class: "sortable" + (c.r ? " r" : ""), "data-k": c.k,
      onclick: () => { if (sortK === c.k) dir = -dir; else { sortK = c.k; dir = c.k === "route" ? 1 : -1; } draw(); } }, c.t)));
    draw();
    return h("div", { class: "card tablewrap" }, h("table", {}, h("thead", {}, thead), tbody));
  }

  // ------------------------------------------------------------ ride drawer
  let rideMap = null, rideKeys = null;
  async function openRide(y, id) {
    const data = await getYear(y);
    const R = data.rides, i = R.findIndex((r) => r.id === id);
    if (i < 0) { location.hash = `#/${y}`; return; }
    const r = R[i], prevR = R[i - 1], nextR = R[i + 1];
    const drawer = $("#ride"), inner = $("#ride-inner");
    if (rideMap) { rideMap.remove(); rideMap = null; }
    const go = (x) => { if (x) location.hash = `#/${y}/${x.id}`; };
    const close = () => { location.hash = `#/${y}`; };

    const planned = r.planned_km ? ` · gepland ${r.planned_km} km / ${r.planned_m} hm` : "";
    const mapEl = h("div", { class: "map small" });
    const profEl = h("div", { class: "chart" });
    inner.replaceChildren(...[
      h("div", { class: "drawer-head" },
        h("div", { style: { flex: 1 } }, h("h2", { id: "ride-title" }, r.route),
          h("div", { class: "when" }, `${dateLong(r.start)} · vertrek ${timeOf(r.start)}${planned}`)),
        h("button", { class: "iconbtn", onclick: () => go(prevR), disabled: !prevR, title: "Vorige rit", "aria-label": "Vorige rit" }, "‹"),
        h("button", { class: "iconbtn", onclick: () => go(nextR), disabled: !nextR, title: "Volgende rit", "aria-label": "Volgende rit" }, "›"),
        h("button", { class: "iconbtn", onclick: close, title: "Sluiten", "aria-label": "Sluiten" }, "✕")),
      h("div", { class: "stats" },
        stat("Afstand", `${n1(r.dist_km)} km`), stat("Hoogtemeters", `${n0(r.climb_m)} m`),
        stat("Rijtijd", hm(r.moving_s)), stat("Pauzes", hm(r.stop_s)),
        stat("Gemiddeld", r.avg_kmh ? `${n1(r.avg_kmh)} km/u` : "–"), stat("Topsnelheid", r.max_kmh ? `${n1(r.max_kmh)} km/u` : "–"),
        r.steepest ? stat("Steilste 500 m", `${n1(r.steepest.grade)}%`) : null,
        r.longest_stop ? stat("Langste stop", hm(r.longest_stop.s)) : null),
      mapEl,
      h("div", { class: "maprow" },
      h("div", { class: "maplegend" },
        h("span", {}, h("span", { class: "pin start" }), "start"), h("span", {}, h("span", { class: "pin end" }), "aankomst"),
        r.steepest ? h("span", {}, h("span", { class: "pin steep" }), "steilste stuk") : null,
        r.longest_stop ? h("span", {}, h("span", { class: "pin stop" }), "langste stop") : null),
        h("button", { class: "gpxbtn", onclick: () => downloadGpx(r), title: "Route als GPX-bestand, om te laden in Garmin, Wahoo, Komoot, Strava…" }, "⬇ GPX downloaden")),
      h("div", { class: "h3" }, "Hoogteprofiel"),
      h("div", { class: "card pad" }, profEl),
      INDEX.report_email ? h("p", { class: "report" },
        h("a", { class: "linkbtn", href: reportMail(r) }, "✉ Hoort deze rit hier niet? Meld het"), "") : null,
    ].filter(Boolean));
    drawer.hidden = false;
    document.body.style.overflow = "hidden";
    inner.scrollTop = 0;

    if (!rideKeys) {
      rideKeys = (ev) => {
        if (drawer.hidden) return;
        if (ev.key === "Escape") close();
        if (ev.key === "ArrowLeft") $("#ride-inner .iconbtn:nth-of-type(1)").click();
        if (ev.key === "ArrowRight") $("#ride-inner .iconbtn:nth-of-type(2)").click();
      };
      document.addEventListener("keydown", rideKeys);
      drawer.addEventListener("click", (ev) => { if (ev.target === drawer) close(); });
    }

    requestAnimationFrame(() => {
      const map = L.map(mapEl, { scrollWheelZoom: false, preferCanvas: true });
      rideMap = map;
      addTiles(map);
      const line = L.polyline(r.track, { color: css("--accent"), weight: 4, opacity: 0.95 }).addTo(map);
      const pin = (cls, ll, title) => L.marker(ll, { title, zIndexOffset: cls === "start" || cls === "end" ? 1000 : 0, icon: L.divIcon({ className: "", html: `<div class="pin ${cls}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(map);
      pin("start", r.track[0], "Start");
      pin("end", r.track[r.track.length - 1], "Aankomst");
      if (r.steepest) pin("steep", [r.steepest.lat, r.steepest.lon], `Steilste stuk: ${r.steepest.grade}%`);
      if (r.longest_stop) pin("stop", [r.longest_stop.lat, r.longest_stop.lon], `Langste stop: ${hm(r.longest_stop.s)}`);
      map.fitBounds(line.getBounds(), { padding: [16, 16] });
      const cursor = L.marker(r.track[0], { interactive: false, icon: L.divIcon({ className: "", html: '<div class="pin cursor"></div>', iconSize: [16, 16], iconAnchor: [8, 8] }) });
      // cumulative distance along the simplified track, scaled to the ride's distance
      const cum = [0];
      for (let k = 1; k < r.track.length; k++) cum.push(cum[k - 1] + map.distance(r.track[k - 1], r.track[k]));
      const scale = cum[cum.length - 1] ? (r.dist_km * 1000) / cum[cum.length - 1] : 1;
      const at = (km) => {
        const d = (km * 1000) / scale;
        let k = cum.findIndex((c) => c >= d); if (k <= 0) return r.track[Math.max(0, k)];
        const f = (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
        return [r.track[k - 1][0] + f * (r.track[k][0] - r.track[k - 1][0]), r.track[k - 1][1] + f * (r.track[k][1] - r.track[k - 1][1])];
      };
      profile(profEl, r, (km) => {
        if (km == null) { cursor.remove(); return; }
        cursor.setLatLng(at(km)); if (!map.hasLayer(cursor)) cursor.addTo(map);
      });
    });
  }
  function missingMail(y) {
    const subject = `Ontbrekende rit voor het ritten-overzicht${y ? " " + y : ""}`;
    const body = `Hoi Thijs,\n\nDeze groepsrit ontbreekt volgens mij in het ritten-overzicht:\n\n` +
      `Datum: \nVertrekuur: \nRoute / naam: \n\n` +
      `Het GPX-bestand van de rit zit in de bijlage.\n` +
      `(Te downloaden uit bv. Strava, Garmin Connect of Komoot: open de rit en kies "Exporteer GPX".)\n`;
    return `mailto:${INDEX.report_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  function missingLink(y) {
    if (!INDEX.report_email) return null;
    return h("p", { class: "missing" }, "Mis je een groepsrit? ",
      h("a", { href: missingMail(y) }, "✉ Stuur het GPX-bestand"), " en hij wordt toegevoegd.");
  }
  function reportMail(r) {
    const when = dateLong(r.start);
    const subject = `Rit verwijderen: ${r.route} (${dateShort(r.start)} ${r.year})`;
    const body = `Hoi Thijs,\n\nDeze rit hoort volgens mij niet in het ritten-overzicht:\n\n` +
      `Rit: ${r.route}\nDatum: ${when}, vertrek ${timeOf(r.start)}\nAfstand: ${n1(r.dist_km)} km\nRit-ID: ${r.id}\n\n` +
      `Reden: \n`;
    return `mailto:${INDEX.report_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }
  /** GPX of the ride as shown on the site: the simplified track (~8 m) with elevation from the profile.
      It has no timestamps, so apps treat it as a route/course to ride, not as a recorded activity. */
  function downloadGpx(r) {
    const xml = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const R = 6371000, rad = Math.PI / 180;
    const hav = (a, b) => {
      const dLa = (b[0] - a[0]) * rad, dLo = (b[1] - a[1]) * rad;
      const x = Math.sin(dLa / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLo / 2) ** 2;
      return 2 * R * Math.asin(Math.sqrt(x));
    };
    const T = r.track, P = r.profile || [];
    const cum = [0];
    for (let i = 1; i < T.length; i++) cum.push(cum[i - 1] + hav(T[i - 1], T[i]));
    const scale = cum[cum.length - 1] ? (r.dist_km * 1000) / cum[cum.length - 1] : 1;
    let k = 0;
    const eleAt = (m) => {  // elevation at distance m (metres) along the ride, from the profile
      if (P.length < 2) return null;
      const km = m / 1000;
      while (k < P.length - 2 && P[k + 1][0] < km) k++;
      const [d0, e0] = P[k], [d1, e1] = P[k + 1];
      const f = d1 > d0 ? Math.min(1, Math.max(0, (km - d0) / (d1 - d0))) : 0;
      return e0 + f * (e1 - e0);
    };
    const name = r.route;
    const pts = T.map((p, i) => {
      const e = eleAt(cum[i] * scale);
      return `      <trkpt lat="${p[0].toFixed(5)}" lon="${p[1].toFixed(5)}">${e == null ? "" : `<ele>${e.toFixed(1)}</ele>`}</trkpt>`;
    }).join("\n");
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="${xml(INDEX.club || "Club")} ritten-overzicht" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${xml(name)}</name>
    <desc>${xml(`${dateLong(r.start)} · ${n1(r.dist_km)} km · ${n0(r.climb_m)} hm`)}</desc>
  </metadata>
  <trk>
    <name>${xml(name)}</name>
    <trkseg>
${pts}
    </trkseg>
  </trk>
</gpx>
`;
    const slug = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "") || "rit";
    const url = URL.createObjectURL(new Blob([gpx], { type: "application/gpx+xml" }));
    const a = h("a", { href: url, download: `${r.date}_${slug}.gpx` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  function stat(l, v) { return h("div", { class: "stat" }, h("div", { class: "l" }, l), h("div", { class: "v num" }, v)); }
  function closeRide(silent) {
    const d = $("#ride");
    if (d.hidden) return;
    d.hidden = true; document.body.style.overflow = "";
    if (rideMap) { rideMap.remove(); rideMap = null; }
    hideTip();
  }

  // ------------------------------------------------------------ elevation profile
  function profile(el, r, onKm) {
    const P = r.profile;
    if (!P || P.length < 2) { el.replaceChildren(h("p", { class: "muted" }, "Geen hoogtegegevens.")); return; }
    const W = Math.max(300, el.clientWidth || 600), H = 180, m = { l: 40, r: 8, t: 10, b: 24 };
    const iw = W - m.l - m.r, ih = H - m.t - m.b;
    const emin = Math.min(...P.map((p) => p[1])), emax = Math.max(...P.map((p) => p[1]));
    const lo = Math.floor((emin - 5) / 10) * 10, hi = Math.max(lo + 40, Math.ceil((emax + 5) / 10) * 10);
    const dmax = P[P.length - 1][0];
    const x = (d) => m.l + (d / dmax) * iw, y = (e) => m.t + ih - ((e - lo) / (hi - lo)) * ih;
    const line = P.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `Hoogteprofiel, van ${emin} tot ${emax} meter` });
    const st = niceStep((hi - lo) / 3);
    for (let v = Math.ceil(lo / st) * st; v <= hi; v += st)
      svg.append(s("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: "var(--line)" }),
        s("text", { x: m.l - 6, y: y(v) + 4, "text-anchor": "end" }, `${v} m`));
    const ks = niceStep(dmax / 6);
    for (let d = 0; d <= dmax; d += ks) svg.append(s("text", { x: x(d), y: H - 6, "text-anchor": "middle" }, `${d} km`));
    svg.append(s("path", { d: `${line}L${x(dmax)},${y(lo)}L${x(0)},${y(lo)}Z`, fill: "var(--accent)", opacity: 0.18 }),
      s("path", { d: line, fill: "none", stroke: "var(--accent)", "stroke-width": 2, "stroke-linejoin": "round" }));
    const vline = s("line", { y1: m.t, y2: m.t + ih, stroke: "var(--text)", "stroke-width": 1, opacity: 0 });
    const dot = s("circle", { r: 4.5, fill: "var(--accent)", stroke: "var(--surface)", "stroke-width": 2, opacity: 0 });
    const hit = s("rect", { x: m.l, y: m.t, width: iw, height: ih, fill: "transparent", style: "cursor:crosshair" });
    svg.append(vline, dot, hit);
    const move = (ev) => {
      const box = svg.getBoundingClientRect();
      const cx = ((ev.touches ? ev.touches[0].clientX : ev.clientX) - box.left) * (W / box.width);
      const d = Math.max(0, Math.min(dmax, ((cx - m.l) / iw) * dmax));
      let k = P.findIndex((p) => p[0] >= d); if (k < 0) k = P.length - 1;
      const e = P[k][1];
      vline.setAttribute("x1", x(P[k][0])); vline.setAttribute("x2", x(P[k][0])); vline.setAttribute("opacity", 0.5);
      dot.setAttribute("cx", x(P[k][0])); dot.setAttribute("cy", y(e)); dot.setAttribute("opacity", 1);
      showTip(ev, [h("b", {}, `${n1(P[k][0])} km`), ` · ${e} m`]);
      onKm(P[k][0]);
    };
    const leave = () => { vline.setAttribute("opacity", 0); dot.setAttribute("opacity", 0); hideTip(); onKm(null); };
    hit.addEventListener("mousemove", move); hit.addEventListener("touchmove", move, { passive: true });
    hit.addEventListener("mouseleave", leave); hit.addEventListener("touchend", leave);
    el.replaceChildren(svg);
  }

  // ------------------------------------------------------------ maintainer page (#/onderhoud)
  /* The maintainer ticks rides on/off and renames routes. Nothing is saved on the site: the changes
     are mailed (or copied) as a block that Thijs pastes into the management page (beheer.bat). */
  const MSTATUS = { group: "In overzicht", added: "Handmatig toegevoegd", upload: "Geüpload", removed: "Verwijderd", other: "Genegeerd" };
  const counts0 = (r) => r.status === "group" || r.status === "added" || r.status === "upload";
  function maintStore() {
    const key = "ritten_maint";
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(key) || "{}"); } catch { saved = {}; }
    const st = { toggles: new Map(Object.entries(saved.toggles || {})), renames: new Map(Object.entries(saved.renames || {})) };
    // drop changes that the published data already contains (Thijs processed them)
    for (const [id, on] of [...st.toggles]) { const r = MAINT.rides.find((x) => x.id === id); if (!r || counts0(r) === on) st.toggles.delete(id); }
    for (const [name, to] of [...st.renames]) {
      const r = MAINT.rides.find((x) => x.name === name);
      if (!r || (r.display || r.name) === to || (!r.display && to === name)) st.renames.delete(name);
    }
    st.save = () => { try { localStorage.setItem(key, JSON.stringify({ toggles: Object.fromEntries(st.toggles), renames: Object.fromEntries(st.renames) })); } catch { } };
    return st;
  }
  function maintLooksLikeGroup(r, R) {
    const n = r.name.toLowerCase();
    if (/frensk|\bfr\b|club|groep/.test(n)) return true;
    const wd = new Date(r.date).getDay(), hr = +r.time.slice(0, 2);
    if (wd === 0 && hr >= 7 && hr <= 10 && r.km >= 40) return true;
    const core = n.replace(/[^a-zà-ÿ ]+/g, " ").replace(/\s+/g, " ").trim();
    return core.length >= 4 && R.some((x) => x.status === "group" && x.name.toLowerCase().includes(core));
  }
  function changeBlock(R, st) {
    const byId = new Map(R.map((r) => [r.id, r]));
    const lines = ["--- FR-OVERZICHT WIJZIGINGEN v1 ---"];
    for (const [id, on] of st.toggles) {
      const r = byId.get(id); if (!r) continue;
      lines.push(`${on ? "+" : "-"} ${id} | ${r.name} | ${r.date}`);
    }
    for (const [name, nw] of st.renames) lines.push(`~ ${name} => ${nw}`);
    lines.push("--- EINDE ---");
    return lines.join("\n");
  }
  function renderMaint() {
    const app = resetApp();
    const R = MAINT.rides, st = maintStore();
    const years = [...new Set(R.map((r) => r.year))].sort((a, b) => b - a);
    let filter = "site";
    const q = h("input", { type: "search", placeholder: "Zoek op naam of rit-ID…", class: "m-search" });
    const ysel = h("select", { class: "m-year" }, h("option", { value: "" }, "Alle jaren"), years.map((y) => h("option", { value: y }, y)));
    ysel.value = years[0] || "";
    const seg = h("div", { class: "m-seg", role: "group" });
    const tabs = [["site", "In overzicht"], ["other", "Genegeerd"], ["removed", "Verwijderd"], ["all", "Alle"]];
    tabs.forEach(([f, t]) => seg.append(h("button", { "data-f": f, "aria-pressed": f === filter ? "true" : "false",
      onclick: () => { filter = f; seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.f === f)); draw(); } }, t, h("span", { class: "cnt" }))));
    const tbody = h("tbody");
    const info = h("p", { class: "sub" });
    const bar = h("div", { class: "m-bar" });
    const pre = h("pre", { class: "m-pre" });
    const on = (r) => (st.toggles.has(r.id) ? st.toggles.get(r.id) : counts0(r));
    const nChanges = () => st.toggles.size + st.renames.size;

    function row(r) {
      const cb = h("input", { type: "checkbox", "aria-label": `${r.name} telt mee` });
      cb.checked = on(r);
      cb.addEventListener("change", () => {
        if (cb.checked === counts0(r)) st.toggles.delete(r.id); else st.toggles.set(r.id, cb.checked);
        st.save(); draw();
      });
      const cur = st.renames.has(r.name) ? st.renames.get(r.name) : (r.display || "");
      const rn = h("input", { class: "m-rn", value: cur, placeholder: r.name, "aria-label": `Naam op de site voor ${r.name}` });
      rn.addEventListener("change", () => {
        const v = rn.value.trim();
        if (v === (r.display || "") || (!v && !r.display)) st.renames.delete(r.name);
        else st.renames.set(r.name, v || r.name);  // empty = back to the original name
        st.save(); draw();
      });
      const statusTxt = st.toggles.has(r.id) ? (on(r) ? "wordt toegevoegd" : "wordt verwijderd") : MSTATUS[r.status];
      const hint = !on(r) && r.status === "other" && maintLooksLikeGroup(r, R) ? h("div", { class: "m-hint" }, "★ mogelijk groepsrit") : null;
      const changed = st.toggles.has(r.id) || st.renames.has(r.name);
      return h("tr", { class: (changed ? "m-changed " : "") + (on(r) ? "" : "m-dim") },
        h("td", {}, cb),
        h("td", { class: "num" }, `${dateShort(r.date)} ${r.year} ${r.time}`),
        h("td", {}, r.name),
        h("td", {}, rn),
        h("td", { class: "r num" }, n1(r.km)),
        h("td", {}, h("span", { class: "m-pill m-" + (st.toggles.has(r.id) ? (on(r) ? "plus" : "min") : r.status) }, statusTxt), hint));
    }
    function draw() {
      const qq = q.value.trim().toLowerCase(), y = ysel.value;
      const inYear = R.filter((r) => !y || String(r.year) === y);
      const cnt = { site: 0, other: 0, removed: 0, all: inYear.length };
      inYear.forEach((r) => { if (counts0(r)) cnt.site++; else if (r.status === "removed") cnt.removed++; else cnt.other++; });
      seg.querySelectorAll("button").forEach((b) => { b.querySelector(".cnt").textContent = ` (${cnt[b.dataset.f]})`; });
      const rows = (qq ? R.filter((r) => r.id.includes(qq) || r.name.toLowerCase().includes(qq) || (st.renames.get(r.name) || r.display || "").toLowerCase().includes(qq)) : inYear)
        // tabs follow the published state, so a ticked/unticked row stays where it is
        .filter((r) => qq || filter === "all" || (filter === "site" ? counts0(r) : filter === "removed" ? r.status === "removed" : r.status === "other"));
      tbody.replaceChildren(...rows.map(row));
      info.textContent = qq ? `${rows.length} zoekresultaten (alle jaren)` : `${rows.length} ritten`;
      const n = nChanges();
      const block = changeBlock(R, st);
      pre.textContent = block;
      bar.hidden = n === 0;
      bar.replaceChildren(
        h("span", {}, h("b", {}, n), ` wijziging${n === 1 ? "" : "en"} — nog niet doorgestuurd`),
        h("span", { class: "m-actions" },
          h("button", { class: "m-btn ghost", onclick: () => { if (confirm("Alle wijzigingen wissen?")) { st.toggles.clear(); st.renames.clear(); st.save(); draw(); } } }, "Wissen"),
          h("button", { class: "m-btn ghost", onclick: () => copyBlock(block) }, "Kopiëren"),
          ...(MAINT.report_email ? [h("button", { class: "m-btn", onclick: () => mailBlock(block, n) }, "✉ Mailen naar Thijs")] : [])));
    }
    async function copyBlock(block) {
      try { await navigator.clipboard.writeText(block); alert("Gekopieerd. Plak het in een mail naar Thijs."); }
      catch { prompt("Kopieer deze tekst:", block); }
    }
    async function mailBlock(block, n) {
      const subject = `Wijzigingen ritten-overzicht (${n})`;
      const intro = "Hoi Thijs,\n\nHier zijn wijzigingen voor het ritten-overzicht. Plak deze hele mail in de beheerpagina (Wijzigingen plakken).\n\n";
      let body = intro + block + "\n";
      let href = `mailto:${MAINT.report_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      if (href.length > 1900) {  // too long for a mail link in some mail apps: copy and paste instead
        try { await navigator.clipboard.writeText(block); } catch { }
        body = intro + "(De lijst was te lang voor een maillink. Plak ze hieronder met Ctrl+V / plakken.)\n\n";
        href = `mailto:${MAINT.report_email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        alert("De lijst is gekopieerd. Je mailprogramma opent nu: plak de lijst in de mail (Ctrl+V of lang drukken → plakken).");
      }
      location.href = href;
    }
    q.addEventListener("input", draw);
    ysel.addEventListener("change", draw);

    app.append(
      h("div", { class: "hero" },
        h("div", { class: "eyebrow" }, "Onderhoud"),
        h("h1", {}, "Ritten-lijst"),
        h("p", {}, "Alle opgenomen ritten, ook die niet op de site staan. Vink aan wat moet meetellen, vink uit wat weg moet, en geef routes eventueel een betere naam. ",
          "Niets verandert meteen: stuur je wijzigingen naar Thijs, die ze verwerkt.")),
      h("div", { class: "m-filters" }, q, ysel, seg),
      info,
      h("div", { class: "card tablewrap" }, h("table", { class: "m-table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Telt"), h("th", {}, "Datum"), h("th", {}, "Route (zoals opgenomen)"), h("th", {}, "Naam op de site"), h("th", { class: "r" }, "km"), h("th", {}, "Status"))),
        tbody)),
      h("details", { class: "m-details" }, h("summary", {}, "Tekst die doorgestuurd wordt"), pre),
      bar,
      h("footer", { class: "foot" }, `Stand van ${new Date(MAINT.generated).toLocaleString("nl-BE")}. Wijzigingen blijven op dit toestel bewaard tot je ze wist.`));
    draw();
  }

  boot();
})();
