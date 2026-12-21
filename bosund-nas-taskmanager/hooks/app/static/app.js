/* NAS Task Manager – brugerflade. Ingen afhængigheder. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Faste farver pr. ressource (samme som CSS-variablerne).
const C = { cpu: "#5b8cff", mem: "#a78bfa", read: "#2dd4bf", write: "#fbbf24", rx: "#38bdf8", tx: "#f472b6", arc: "#34d399", l2: "#fb923c",
  temp: "#f87171", power: "#facc15", gpu: "#a3e635", violet: "#c084fc", slate: "#94a3b8", ok: "#22c55e", warn: "#f5a524", crit: "#f43f5e" };
const COLORS = ["#5b8cff", "#2dd4bf", "#fbbf24", "#c084fc", "#fb7185", "#38bdf8", "#a3e635", "#f472b6", "#94a3b8", "#facc15"];
const LIVE_SECONDS = 600;

const S = {
  lang: localStorage.getItem("ntm.lang") || "",
  dict: {}, en: {},
  range: localStorage.getItem("ntm.range") || "10m",
  tab: location.hash.slice(1) || "overview",
  sample: null, flat: {}, insights: [], sys: null, disks: null, settings: null,
  charts: [], timers: [], meta: {}, sparks: {},
};

// --- Ikoner (egne, enkle streger i et 24×24-gitter) ----------------------------------
const ICONS = {
  overview: "M4 4h7v7H4zM13 4h7v4h-7zM13 10h7v10h-7zM4 13h7v7H4z",
  performance: "M3 12h4l3-8 4 16 3-8h4",
  processes: "M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01",
  apps: "M12 3l8.5 4.5L12 12 3.5 7.5zM3.5 7.5v9L12 21l8.5-4.5v-9M12 12v9",
  memory: "M3 7h18v9H3zM7 7v9M11 7v9M15 7v9M5 16v3M19 16v3M9 16v3M13 16v3",
  zfs: "M12 3l9 4.5-9 4.5-9-4.5zM3 12l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5",
  disks: "M4 13h16v6H4zM5 13l2.5-8h9L19 13M8 16h.01M12 16h.01",
  health: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-4.5",
  network: "M7 20V4M3 8l4-4 4 4M17 4v16M13 16l4 4 4-4",
  sensors: "M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM12 9v7",
  system: "M3 4h18v6H3zM3 14h18v6H3zM7 7h.01M7 17h.01M11 7h6M11 17h6",
  settings: "M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4",
  nvme: "M3 8h18v8H3zM6 11h2v2H6zM11 11h7M11 13h5M21 10v4",
  hdd: "M4 13h16v6H4zM5 13l2.5-8h9L19 13M8 16h.01M12 16h.01",
  check: "M5 12.5l4.5 4.5L19 7",
  alert: "M12 9v4M12 16.5h.01M10.3 3.9 2.4 18a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
  info: "M12 8h.01M11 12h1v5h1M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z",
  stop: "M12 7v6M12 16.5h.01M8 3h8l5 5v8l-5 5H8l-5-5V8z",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  cpu: "M7 7h10v10H7zM10 10h4v4h-4zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4",
  gpu: "M3 6h18v12H3zM7 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 10h6M12 14h6",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  play: "M7 5l12 7-12 7z",
  refresh: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  log: "M5 4h14v16H5zM8 8h8M8 12h8M8 16h5",
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M17 3.5a4 4 0 0 1 0 7.5M22 21a7 7 0 0 0-4-6.3",
  link: "M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1",
  fan: "M12 12m-2 0a2 2 0 1 0 4 0 2 2 0 1 0-4 0M12 10c0-4 1-7 4-7 2 0 3 2 1 4l-3 3M14 12c4 0 7 1 7 4 0 2-2 3-4 1l-3-3M12 14c0 4-1 7-4 7-2 0-3-2-1-4l3-3M10 12c-4 0-7-1-7-4 0-2 2-3 4-1l3 3",
  vm: "M3 4h18v12H3zM8 20h8M12 16v4",
  chev: "M9 6l6 6-6 6",
  close: "M6 6l12 12M18 6L6 18",
  github: "M9 19c-4.3 1.4-4.3-2.5-6-3m12 5v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21",
  globe: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z",
};
const ic = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name] || ""}"/></svg>`;

// --- i18n og formatering -------------------------------------------------------

function t(key, params) {
  let s = S.dict[key] ?? S.en[key] ?? key;
  if (params) s = s.replace(/\{(\w+)\}/g, (_, k) => fmtParam(k, params[k], params));
  return s;
}
function fmtParam(k, v, all = {}) {
  if (v === null || v === undefined) return "–";
  if ((k === "now" || k === "normal") && all.fmt && FMT[all.fmt]) return FMT[all.fmt](v);
  if (k === "what") return t("bl.what." + v);
  if (k === "basis") return t("bl.basis." + v);
  if (k === "eta") return fmtDays(v);
  if (["swapped", "arc", "size", "read", "written"].includes(k)) return fmtBytes(v);
  if (k === "rate") return fmtRate(v);
  if (k === "counter") return t("ctr." + v);
  if (k === "kind") return t("test.kind." + v);
  if (k === "from" || k === "to") return t("st." + v);
  if (k === "origin") return t("test.origin." + v);
  if (k === "reason" && typeof v === "object") return t(v.key, v.params);
  if (k === "passed") return v ? t("test.passed") : t("test.failed");
  if (k === "app") return appName(v);
  if (typeof v === "number") return fmtNum(v, Number.isInteger(v) ? 0 : 1);
  return String(v);
}
const nf = {};
function fmtNum(v, d = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return "–";
  const key = S.lang + d;
  nf[key] ??= new Intl.NumberFormat(S.lang || undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });
  return nf[key].format(v);
}
function fmtBytes(v, d = 1) {
  if (v === null || v === undefined) return "–";
  const u = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0, x = Math.abs(v);
  while (x >= 1000 && i < u.length - 1) { x /= 1000; i++; }
  return fmtNum(Math.sign(v) * x, x >= 100 || i === 0 ? 0 : d) + " " + u[i];
}
function fmtIBytes(v) {
  if (v === null || v === undefined) return "–";
  const u = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0, x = v;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return fmtNum(x, x >= 100 ? 0 : 1) + " " + u[i];
}
const fmtRate = (v) => (v === null || v === undefined ? "–" : fmtBytes(v) + "/s");
const fmtPct = (v, d = 1) => (v === null || v === undefined ? "–" : fmtNum(v, d) + " %");
const fmtTemp = (v) => (v === null || v === undefined ? "–" : fmtNum(v, 0) + " °C");
const fmtW = (v) => (v === null || v === undefined ? "–" : fmtNum(v, 1) + " W");
const fmtMs = (v) => (v === null || v === undefined ? "–" : fmtNum(v, v < 10 ? 2 : 0) + " ms");
const fmtCount = (v) => (v === null || v === undefined ? "–" : v >= 1e6 ? fmtNum(v / 1e6, 1) + " M" : v >= 1e4 ? fmtNum(v / 1e3, 1) + " k" : fmtNum(v, 0));
function fmtDur(sec) {
  if (sec === null || sec === undefined) return "–";
  sec = Math.max(0, Math.round(sec));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} ${t("u.d")} ${h} ${t("u.h")}`;
  if (h) return `${h} ${t("u.h")} ${m} ${t("u.m")}`;
  return `${m} ${t("u.m")} ${sec % 60} ${t("u.s")}`;
}
function fmtHours(h) {
  if (h === null || h === undefined) return "–";
  return `${fmtNum(h, 0)} ${t("u.h")} (${fmtNum(h / 8766, 1)} ${t("u.y")})`;
}
function fmtTime(ts, withDate = true) {
  if (!ts) return "–";
  const d = new Date(typeof ts === "number" ? ts * 1000 : ts);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString(S.lang || undefined, withDate
    ? { dateStyle: "short", timeStyle: "short" } : { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
/** Klokkeslæt uden sekunder; med dato, hvis det ikke er fra i dag. */
function fmtSince(ts) {
  const d = new Date(ts * 1000);
  const today = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(S.lang || undefined, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
const FMT = { bytes: fmtBytes, rate: fmtRate, pct: fmtPct, temp: fmtTemp, w: fmtW, ms: fmtMs, count: fmtCount, num: (v) => fmtNum(v, 1), mhz: (v) => fmtNum(v, 0) + " MHz", rpm: (v) => fmtNum(v, 0) + " RPM" };

// --- API ------------------------------------------------------------------------

/** Gentagne opdateringer springes over, mens fanen er skjult (de køres igen, når den bliver synlig). */
const RESUME = new Map();
function every(fn, ms) {
  const id = setInterval(() => { if (!document.hidden) fn(); }, ms);
  RESUME.set(id, fn);
  return id;
}
function stopEvery(id) { clearInterval(id); RESUME.delete(id); }

async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    // X-NTM-Bg: kald fra en skjult fane holder ikke appen på NAS'en vågen.
    headers: { "X-NTM": "1", ...(document.hidden ? { "X-NTM-Bg": "1" } : {}), ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || j.message || r.statusText), { data: j, status: r.status });
  return j;
}
const post = (path, body) => api(path, { method: "POST", body: JSON.stringify(body || {}) });

function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// --- Graf -------------------------------------------------------------------------

class Chart {
  /** series: [{key, label, color, off}] eller fn(flat)->series; opts: fmt, min, max, stacked, size, legend.
   *  off: serien er skjult, indtil brugeren sætter flueben i forklaringen. Valget gemmes pr. graf (el.id). */
  constructor(el, series, opts = {}) {
    this.el = el; this.opts = opts; this.seriesDef = series; this.data = {};
    this.hideKey = el.id ? "ntm.legend." + el.id : null;
    try { this.hidden = (this.hideKey && JSON.parse(localStorage.getItem(this.hideKey) || "{}")) || {}; } catch { this.hidden = {}; }
    this.el.classList.add("chart");
    if (opts.size) this.el.classList.add(opts.size);
    this.compact = opts.size === "small" || opts.size === "mini";
    this.canvas = document.createElement("canvas");
    this.el.appendChild(this.canvas);
    if (opts.legend !== false && opts.size !== "mini") {
      this.legendEl = document.createElement("div");
      this.legendEl.className = "legend";
      this.el.after(this.legendEl);
      this.legendEl.addEventListener("change", (e) => {
        const key = e.target.closest("[data-key]")?.dataset.key;
        if (!key) return;
        this.hidden[key] = !e.target.checked;
        this.saveHidden();
      });
      this.legendEl.addEventListener("click", (e) => {
        const act = e.target.closest("[data-act]")?.dataset.act;
        if (!act) return;
        for (const x of this.series) this.hidden[x.key] = act === "none";
        this.saveHidden();
      });
    }
    this.canvas.addEventListener("mousemove", (e) => this.hover(e));
    this.canvas.addEventListener("mouseleave", () => { this.hoverX = null; hideTip(); this.draw(); });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
    if (!opts.own) S.charts.push(this);
  }
  /** Periode: grafens egen (fx i et detaljevindue) eller sidens. */
  get rng() { return this.opts.range || S.range; }
  get series() {
    const list = (typeof this.seriesDef !== "function" ? this.seriesDef : this.stable(this.seriesDef(S.flat))).map((x) => ({ ...x }));
    // Farver uden fast farve gives først til de viste serier, så de er forskellige; skjulte får resten.
    let i = 0;
    for (const pass of [false, true]) for (const x of list) if (!x.color && this.isOff(x) === pass) x.color = COLORS[i++ % COLORS.length];
    return list;
  }
  /** Serier fra en funktion (fx top-6 apps) skifter højst hvert 30. sekund, og en serie
   *  beholder sin plads og farve, så længe den er med. En ny overtager en ledig plads. */
  stable(list) {
    const now = Date.now();
    this._defs ??= new Map();
    for (const x of list) this._defs.set(x.key, x);
    if (!this._slots?.length || now - this._slotsAt > 30000) {
      const keys = list.map((x) => x.key);
      const keep = (this._slots || []).map((k) => (keys.includes(k) ? k : null));
      const fresh = keys.filter((k) => !keep.includes(k));
      for (let i = 0; i < keep.length; i++) if (keep[i] === null && fresh.length) keep[i] = fresh.shift();
      this._slots = [...keep.filter((k) => k !== null), ...fresh];
      this._slotsAt = now;
      for (const k of this._defs.keys()) if (!this._slots.includes(k)) this._defs.delete(k);
    }
    return this._slots.map((k) => this._defs.get(k)).filter(Boolean);
  }
  keys() { return this.series.flatMap((s) => s.deps || [s.key]); }
  isOff(s) { const v = this.hidden[s.key]; return v === undefined ? !!s.off : v; }
  saveHidden() {
    if (this.hideKey) localStorage.setItem(this.hideKey, JSON.stringify(this.hidden));
    this.draw();
  }
  get shown() { return this.series.filter((s) => !this.isOff(s)); }
  setHistory(h) {
    this.data = {};
    for (const s of this.series) {
      if (s.value && s.deps) {
        // Afledt serie (fx sum af flere interfaces): byg et "flat" pr. tidspunkt.
        const at = new Map();
        for (const d of s.deps) for (const [ts, v] of h[d] || []) { if (!at.has(ts)) at.set(ts, {}); at.get(ts)[d] = v; }
        this.data[s.key] = [...at.keys()].sort((a, b) => a - b).map((ts) => [ts * 1000, s.value(at.get(ts))]).filter((p) => p[1] !== null && p[1] !== undefined);
      } else {
        this.data[s.key] = (h[s.key] || []).map(([t, v]) => [t * 1000, v]);
      }
    }
    this.draw();
  }
  push(ts, flat) {
    const cutoff = ts - LIVE_SECONDS * 1000;
    for (const s of this.series) {
      const v = s.value ? s.value(flat) : flat[s.key];
      const arr = (this.data[s.key] ??= []);
      if (v !== undefined && v !== null && !Number.isNaN(v)) arr.push([ts, v]);
      while (arr.length && arr[0][0] < cutoff) arr.shift();
    }
    this.draw();
  }
  fmt(v) { return (FMT[this.opts.fmt] || FMT.num)(v); }
  draw() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const all = this.series;
    const series = all.filter((s) => !this.isOff(s));
    const now = Date.now();
    const span = { "10m": 600, "1h": 3600, "24h": 86400, "7d": 604800 }[this.rng] * 1000;
    const x0 = now - span, x1 = now;
    let vmax = this.opts.max ?? 0, vmin = this.opts.min ?? 0;
    const stacked = this.opts.stacked;
    const sums = new Map();
    for (const s of series) {
      for (const [ts, v] of this.data[s.key] || []) {
        if (ts < x0) continue;
        if (stacked) { const k = Math.round(ts / 1000); sums.set(k, (sums.get(k) || 0) + v); }
        else if (this.opts.max === undefined) vmax = Math.max(vmax, v);
        vmin = Math.min(vmin, v);
      }
    }
    if (stacked && this.opts.max === undefined) for (const v of sums.values()) vmax = Math.max(vmax, v);
    // Mindste skala, så tomgang ikke ligner fuld belastning.
    const floor = { rate: 10000, bytes: 1e6, pct: 1, temp: 10, w: 1 }[this.opts.fmt] || 1;
    if (this.opts.max === undefined) vmax = niceMax(Math.max(vmax, floor) * (this.compact ? 1.08 : 1));
    const mini = this.opts.size === "mini";
    const padL = this.compact ? 0 : 2, padR = this.compact ? 0 : 60, padT = this.compact ? 3 : 8, padB = this.compact ? 0 : 20;
    const W = w - padL - padR, H = h - padT - padB;
    const X = (ts) => padL + ((ts - x0) / (x1 - x0)) * W;
    const Y = (v) => padT + H - ((v - vmin) / (vmax - vmin || 1)) * H;
    if (!mini) {
      g.strokeStyle = themeVar("--chart-grid"); g.lineWidth = 1; g.setLineDash([2, 4]);
      g.fillStyle = themeVar("--chart-label"); g.font = "11px system-ui"; g.textAlign = "left"; g.textBaseline = "middle";
      const steps = this.compact ? 1 : 3;
      for (let i = 0; i <= steps; i++) {
        const v = vmin + ((vmax - vmin) * i) / steps, y = Math.round(Y(v)) + 0.5;
        g.beginPath(); g.moveTo(padL, y); g.lineTo(padL + W, y); g.stroke();
        if (!this.compact) g.fillText(this.fmt(v), padL + W + 8, y);
      }
      g.setLineDash([]);
      if (!this.compact) {
        g.textAlign = "center"; g.textBaseline = "top";
        for (let i = 0; i <= 4; i++) {
          const ts = x0 + (span * i) / 4;
          g.fillText(axisTime(ts, span), Math.min(Math.max(X(ts), 22), padL + W - 22), h - padB + 6);
        }
      }
    }
    // Let udglatning i live-visningen, så sekund-støj ikke dominerer.
    const smooth = this.rng === "10m" && this.opts.smooth !== false && !stacked ? 3 : 1;
    const base = new Map();
    const fillAll = series.length <= 3 || stacked;
    series.forEach((s) => {
      let pts = (this.data[s.key] || []).filter((p) => p[0] >= x0 - 60000);
      if (!pts.length) return;
      if (smooth > 1) pts = pts.map((p, i) => { let a = 0, n = 0; for (let j = Math.max(0, i - smooth + 1); j <= i; j++) { a += pts[j][1]; n++; } return [p[0], a / n]; });
      const gapMs = Math.max(span / 120, { "10m": 5000, "1h": 180000, "24h": 180000, "7d": 2700000 }[this.rng]);
      const segs = [];
      let cur = [], prev = null;
      for (const [ts, v] of pts) {
        const k = Math.round(ts / 1000);
        const b = stacked ? base.get(k) || 0 : 0;
        const val = v + b;
        if (stacked) base.set(k, val);
        if (prev && ts - prev > gapMs && cur.length) { segs.push(cur); cur = []; }
        cur.push([X(ts), Y(val), Y(b)]);
        prev = ts;
      }
      if (cur.length) segs.push(cur);
      for (const seg of segs) {
        if (fillAll) {
          g.beginPath();
          seg.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
          for (let i = seg.length - 1; i >= 0; i--) g.lineTo(seg[i][0], stacked ? seg[i][2] : Y(vmin));
          g.closePath();
          const grad = g.createLinearGradient(0, padT, 0, padT + H);
          grad.addColorStop(0, s.color + (stacked ? "60" : "48")); grad.addColorStop(1, s.color + (stacked ? "18" : "00"));
          g.fillStyle = grad; g.fill();
        }
        g.beginPath();
        seg.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.strokeStyle = s.color; g.lineWidth = mini ? 1.4 : 1.7; g.lineJoin = "round"; g.lineCap = "round"; g.stroke();
      }
      // Prik for seneste værdi.
      const last = segs[segs.length - 1]?.slice(-1)[0];
      if (last && !mini && now - prev < 15000) {
        g.beginPath(); g.arc(last[0], last[1], 2.8, 0, Math.PI * 2); g.fillStyle = s.color; g.fill();
        g.lineWidth = 2; g.strokeStyle = themeVar("--panel"); g.stroke();
      }
    });
    if (this.hoverX !== null && this.hoverX !== undefined) {
      g.strokeStyle = themeVar("--chart-cursor"); g.lineWidth = 1; g.beginPath();
      g.moveTo(Math.round(this.hoverX) + 0.5, padT); g.lineTo(Math.round(this.hoverX) + 0.5, padT + H); g.stroke();
    }
    this.geom = { X, x0, x1, padL, W };
    this.drawLegend(all);
  }
  drawLegend(series) {
    if (!this.legendEl) return;
    const html = series.map((s) => {
      const arr = this.data[s.key] || [];
      const last = arr.length ? arr[arr.length - 1][1] : null;
      const on = !this.isOff(s);
      return `<label class="${on ? "" : "off"}" title="${esc(s.label)}" data-key="${esc(s.key)}"><input type="checkbox"${on ? " checked" : ""}><i style="background:${s.color}"></i><em>${esc(s.label)}</em><b>${this.fmt(last)}</b></label>`;
    }).join("") + (series.length >= 3 ? `<div class="lg-act"><button type="button" class="btn sm" data-act="all">${esc(t("lg.all"))}</button><button type="button" class="btn sm" data-act="none">${esc(t("lg.none"))}</button></div>` : "");
    if (this.legendEl._h !== html) { this.legendEl.innerHTML = html; this.legendEl._h = html; }
  }
  hover(e) {
    if (!this.geom) return;
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left;
    const { x0, x1, padL, W } = this.geom;
    const ts = x0 + ((x - padL) / W) * (x1 - x0);
    this.hoverX = x;
    this.draw();
    const rows = this.shown.map((s) => {
      const arr = this.data[s.key] || [];
      let best = null, bd = Infinity;
      for (const p of arr) { const d = Math.abs(p[0] - ts); if (d < bd) { bd = d; best = p; } }
      return best && bd < (x1 - x0) / 50 ? `<div class="tt-row"><span><i style="background:${s.color}"></i>${esc(s.label)}</span><b>${this.fmt(best[1])}</b></div>` : "";
    }).join("");
    if (!rows) return hideTip();
    showTip(e.clientX, e.clientY, `<div class="tt-time">${fmtTime(ts / 1000, this.rng === "7d" || this.rng === "24h")}</div>${rows}`);
  }
  destroy() { this.ro.disconnect(); }
}
function niceMax(v) {
  if (v <= 0) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (v <= m * e) return m * e;
  return 10 * e;
}
function axisTime(ts, span) {
  const d = new Date(ts);
  if (span > 2 * 86400000) return d.toLocaleDateString(S.lang || undefined, { weekday: "short", day: "numeric" });
  return d.toLocaleTimeString(S.lang || undefined, { hour: "2-digit", minute: "2-digit" });
}
function showTip(x, y, html) {
  const tip = $("#tooltip");
  tip.innerHTML = html; tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(x + 14, innerWidth - r.width - 8) + "px";
  tip.style.top = Math.min(y + 14, innerHeight - r.height - 8) + "px";
}
function hideTip() { $("#tooltip").hidden = true; }

async function loadHistoryFor(charts, range) {
  const keys = new Set();
  for (const c of charts) for (const k of c.keys()) keys.add(k);
  if (!keys.size) return;
  const list = [...keys];
  const h = {};
  for (let i = 0; i < list.length; i += 120) {
    Object.assign(h, await api(`/api/history?range=${range}&metrics=${encodeURIComponent(list.slice(i, i + 120).join(","))}`));
  }
  for (const c of charts) c.setHistory(h);
}
function loadHistory() { return loadHistoryFor(S.charts, S.range); }

/** Tema: auto (følger systemet), mørkt eller lyst. Graferne læser farverne fra CSS. */
const THEME_CACHE = {};
function themeVar(name) {
  return (THEME_CACHE[name] ??= getComputedStyle(document.documentElement).getPropertyValue(name).trim());
}
const lightMQ = window.matchMedia("(prefers-color-scheme: light)");
function applyTheme() {
  const pref = localStorage.getItem("ntm.theme") || "auto";
  const mode = pref === "auto" ? (lightMQ.matches ? "light" : "dark") : pref;
  document.documentElement.dataset.theme = mode;
  for (const k of Object.keys(THEME_CACHE)) delete THEME_CACHE[k];
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", mode === "light" ? "#f3f5f9" : "#06080c");
  for (const c of [...S.charts, ...PANEL.charts]) c.draw();
}
lightMQ.addEventListener?.("change", applyTheme);

/** Varighed i dage som "12 dage", "5 måneder" eller "2,5 år". */
function fmtDays(d) {
  if (d === null || d === undefined) return "–";
  if (d < 60) return t("f.days", { n: Math.max(1, Math.round(d)) });
  if (d < 730) return t("f.months", { n: Math.round(d / 30.44) });
  return t("f.years", { n: fmtNum(d / 365.25, d < 3650 ? 1 : 0) });
}
/** Kort tekst om, hvornår en pool bliver fuld. */
function forecastText(fc) {
  if (!fc) return "";
  if (fc.d100 !== undefined && fc.d100 !== null) return t("f.full_in", { d: fmtDays(fc.d100) });
  if (fc.growing === false) return t("f.not_growing");
  if ((fc.days || 0) < 7) return t("f.wait", { n: 7 - (fc.days || 0) });
  return "";
}
/** "normalt 12 %" til et nøgletal, ud fra serverens normalniveau. */
function normText(name, fmt) {
  const b = S.baseline?.[name];
  if (!b) return "";
  const v = (FMT[fmt] || FMT.num)(b.normal);
  return `<span class="norm ${b.unusual ? "hi" : ""}" title="${esc(t("bl.title", { basis: b.basis, n: b.days }))}">${esc(t("bl.normal", { v }))}</span>`;
}

/** Lille sparkline i sidebjælken (egen ringbuffer, uafhængig af fanen). */
function drawSpark(canvas, arr, color, max) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1, w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
  const g = canvas.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  if (arr.length < 2) return;
  const m = max || niceMax(Math.max(...arr, 1e-9) * 1.1);
  const n = 60, step = w / (n - 1), off = n - arr.length;
  g.beginPath();
  arr.forEach((v, i) => { const x = (i + off) * step, y = h - 1 - (Math.min(v, m) / m) * (h - 2); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = color; g.lineWidth = 1.3; g.stroke();
  g.lineTo(w, h); g.lineTo(off * step, h); g.closePath();
  g.fillStyle = color + "26"; g.fill();
}

// --- Små byggeklodser -----------------------------------------------------------------

const cardH = (title, icon, sub) => `<div class="card-h"><h3>${icon ? ic(icon) : ""}${esc(title)}</h3>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
const card = (title, body, cls = "", sub = "", icon = "") => `<div class="card ${cls}">${title ? cardH(title, icon, sub) : ""}${body}</div>`;
const kv = (rows, cls = "") => `<dl class="kv ${cls}">${rows.filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const pill = (status, label, cls = "") => `<span class="pill ${esc(status)} ${cls}">${esc(label ?? t("st." + status))}</span>`;
const stat = (label, value, sub = "", id = "") => `<div class="stat"><div class="l">${esc(label)}</div><div class="v"${id ? ` id="${id}"` : ""}>${value}</div>${sub !== null ? `<div class="s"${id ? ` id="${id}-s"` : ""}>${sub}</div>` : ""}</div>`;
function bar(parts, total, cls = "") {
  return `<div class="bar ${cls}">${parts.map((p) => `<span style="width:${Math.max(0, (100 * (p.v || 0)) / (total || 1))}%;background:${p.c}" title="${esc(p.l)}"></span>`).join("")}</div>
  <div class="stack-legend">${parts.map((p) => `<span><i style="background:${p.c}"></i>${esc(p.l)}<b>${p.f ?? fmtIBytes(p.v)}</b></span>`).join("")}</div>`;
}
const barOne = (pct, color, cls = "thin") => `<div class="bar ${cls}"><span style="width:${Math.max(0, Math.min(100, pct || 0))}%;background:${color}"></span></div>`;
function set(id, html) { const el = document.getElementById(id); if (el && el._h !== html) { el.innerHTML = html; el._h = html; } }
function chartIn(id, series, opts) { return new Chart(document.getElementById(id), series, opts); }
const levelRank = { critical: 0, warning: 1, info: 2 };
const levelIcon = { critical: "stop", warning: "alert", info: "info", ok: "check" };
const usageColor = (r) => (r >= 0.9 ? C.crit : r >= 0.75 ? C.warn : null);
function physNets(s) {
  return Object.entries(s?.net || {}).filter(([n, v]) => v.kind === "physical" || v.kind === "vpn").filter(([n]) => !hiddenIface(n));
}
function hiddenIface(n) {
  const pats = S.settings?.hidden_ifaces || ["veth*"];
  return pats.some((p) => (p.endsWith("*") ? n.startsWith(p.slice(0, -1)) : n === p));
}
function sumBy(obj, f) { return Object.values(obj || {}).reduce((a, v) => a + (f(v) || 0), 0); }
function cpuSensor(s) { return (s?.sensors || []).find((x) => x.chip === "k10temp" || x.chip === "coretemp" || x.chip === "cpu_thermal"); }
function cpuTemp(s) { return cpuSensor(s)?.value ?? null; }
function memPct(m) { return m && m.total ? (100 * (m.total - m.available)) / m.total : null; }
function diskInfo(dev) { return (S.sys?.disks || []).find((x) => x.name === dev); }
function diskLabel(dev) { const d = diskInfo(dev); return d ? `${dev} · ${d.model || ""}` : dev; }
function diskRole(dev) {
  for (const p of S.sys?.zfs?.pools || []) {
    const v = (p.vdevs || []).find((x) => x.disk === dev);
    if (v) return { kind: "pool", label: t("z.class." + v.class), pool: p.name };
  }
  if (dev === S.sys?.system_disk) return { kind: "system", label: t("sy.system_disk") };
  return { kind: "free", label: t("bay.free") };
}
function gpuPowerLabel(i) { return S.sample?.gpu?.[i]?.integrated ? t("p.apu_power") : "GPU"; }
function appMeta(id) { return S.sys?.apps_meta?.[id]; }
function appName(id) {
  return appMeta(id)?.name || String(id || "").replace(/^bosund-/, "").replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function appIcon(id, sm = false) {
  const m = appMeta(id);
  const cls = `app-ic${sm ? " sm" : ""}`;
  if (m?.icon) return `<img class="${cls}" src="${esc(m.icon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">`;
  return `<span class="${cls} ph">${esc(appName(id).slice(0, 1))}</span>`;
}
const appCell = (id, extra = "", sm = false) => `<span class="app-cell">${appIcon(id, sm)}<span>${esc(appName(id))}</span>${extra}</span>`;
const inlineBar = (r, color) => `<span class="inline-bar"><i style="width:${Math.max(2, Math.min(100, r * 100))}%;background:${color}"></i></span>`;
function worstDisk() {
  return Object.values(S.disks?.disks || {}).reduce((w, d) => (d.status === "critical" ? "critical" : d.status === "warning" && w !== "critical" ? "warning" : w), "ok");
}
const INS_TAB = { io_pressure: "disks", iowait: "disks", disk_busy: "disks", top_io_app: "apps", disk_health: "health", unused_disk: "health", test_running: "health",
  swapping: "memory", mem_pressure: "memory", oom: "memory", arc_low: "zfs", l2_low: "zfs", scrub_never: "zfs", scrub_old: "zfs", scrub_running: "zfs",
  pool_full: "zfs", pool_errors: "zfs", pool_state: "zfs", app_cpu: "apps", app_restarts: "apps", app_unhealthy: "apps", cpu_hot: "sensors",
  failed_unit: "system", link_slow: "network", tcp_retrans: "network" };
function insightHtml(list, limit) {
  if (!list || !list.length) return `<div class="ins ok"><span class="ic">${ic("check")}</span><div class="msg">${t("ins.none")}</div></div>`;
  const sorted = list.slice().sort((a, b) => (levelRank[a.level] ?? 3) - (levelRank[b.level] ?? 3));
  return sorted.slice(0, limit || sorted.length).map((i) => {
    const tip = S.dict[i.key + ".tip"] ?? S.en[i.key + ".tip"];
    const go = INS_TAB[i.key.replace(/^ins\./, "")];
    const since = i.since ? `<span class="since" title="${esc(fmtTime(i.since))}">${esc(t("ins.since", { time: fmtSince(i.since) }))}</span>` : "";
    return `<div class="ins ${i.level}"><span class="ic">${ic(levelIcon[i.level] || "info")}</span><div><div class="msg">${esc(t(i.key, i.params))}</div>${tip ? `<div class="tip">${esc(t(i.key + ".tip", i.params))}</div>` : ""}</div><div class="side-col">${go ? `<a class="go" href="#${go}">${esc(t("tab." + go))} →</a>` : ""}${since}</div></div>`;
  }).join("");
}

/** Temperaturer samlet pr. komponent, med fornuftige grænser. */
function tempGroups(s) {
  const groups = { cpu: [], gpu: [], board: [], ram: [], nvme: [], hdd: [], net: [], other: [] };
  for (const x of s.sensors || []) {
    if (x.kind !== "temp" || x.chip === "smart") continue; // harddiske: se nedenfor
    const ok = (v) => v !== undefined && v !== null && v > 20 && v < 150 ? v : null;
    const item = { name: sensorLabel(x), short: x.chip === "nvme" ? `${x.disk || x.dev} · ${x.label || ""}` : x.chip === "spd5118" ? `DIMM ${x.dev}` : x.chip.startsWith("r8169") ? x.chip.replace(/^r8169_/, "NIC ") : x.label || sensorLabel(x),
      value: x.value, max: ok(x.max), crit: ok(x.crit) };
    if (x.chip === "n5_ec") { item.short = t("ec." + x.key); item.crit ??= 100; groups.board.push(item); }
    else if (x.chip === "k10temp" || x.chip === "coretemp" || x.chip === "cpu_thermal") { item.crit ??= 100; groups.cpu.push(item); }
    else if (x.chip === "acpitz") groups.cpu.push(item);
    else if (x.chip === "amdgpu" || x.chip === "i915") { item.crit ??= 100; groups.gpu.push(item); }
    else if (x.chip === "spd5118" || x.chip === "jc42") { item.crit ??= 85; groups.ram.push(item); }
    else if (x.chip === "nvme") { item.crit ??= 80; groups.nvme.push(item); }
    else if (x.chip.startsWith("r8169") || x.chip.includes("eth")) { item.crit ??= 110; groups.net.push(item); }
    else groups.other.push(item);
  }
  const live = Object.fromEntries((s.sensors || []).filter((x) => x.chip === "smart").map((x) => [x.disk, x.value]));
  for (const d of Object.values(S.disks?.disks || {})) {
    if (d.nvme || d.temp === undefined || d.temp === null) continue;
    const fam = (d.info?.family || d.family || d.model || "").replace(/^Seagate |^Western Digital |^WDC /, "");
    groups.hdd.push({ name: `${d.dev} · ${fam}`, short: `${d.dev} · ${fam}`, value: live[d.dev] ?? d.temp, max: 50, crit: 60, standby: d.standby });
  }
  return groups;
}
function tempMeter(x, useShort) {
  const nm = useShort && x.short ? x.short : x.name;
  const lim = x.crit || x.max || 100;
  const r = x.value / lim;
  const col = x.crit && x.value >= x.crit ? C.crit : (x.max && x.value >= x.max) || r >= 0.85 ? C.warn : r >= 0.7 ? "#eab308" : C.ok;
  const mk = x.max && x.crit && x.max < x.crit ? `<span class="mk" style="left:${(100 * x.max) / lim}%" title="max ${fmtTemp(x.max)}"></span>` : "";
  return `<div class="meter thermo"><span class="n" title="${esc(x.name)}">${esc(nm)}</span>
    <div class="bar thin"><span style="width:${Math.min(100, r * 100)}%;background:${col}"></span>${mk}</div>
    <span class="x" style="color:${col === C.ok ? "var(--text)" : col}">${fmtTemp(x.value)}</span></div>`;
}
function sensorLabel(x) {
  if (x.chip === "n5_ec") return `EC · ${t("ec." + x.key)}`;
  if (x.chip === "smart") return `HDD ${x.disk}`;
  const chipNames = { k10temp: "CPU", coretemp: "CPU", amdgpu: "iGPU", nvme: "NVMe", spd5118: "RAM", acpitz: "ACPI" };
  let base = chipNames[x.chip] || (x.chip.startsWith("r8169") ? t("l.nic") : x.chip);
  if (x.disk) base += " " + x.disk;
  else if (x.chip === "spd5118") base += " " + x.dev;
  else if (x.chip.startsWith("r8169")) base += " " + x.chip.replace(/^r8169_/, "");
  return x.label ? `${base} · ${x.label}` : base;
}
function sensorKey(x) {
  const lbl = x.label || x.id.split(".").pop();
  return `${x.chip}-${x.disk || x.dev || ""}-${x.kind}-${lbl}`.replace(/[^A-Za-z0-9_.:+-]/g, "_");
}
function sumNet(f, k) {
  let v = 0, any = false;
  for (const [n] of physNets(S.sample)) { const val = f[`net.${n}.${k}`]; if (val !== undefined) { v += val; any = true; } }
  return any ? v : null;
}
function sumDisk(f, k) {
  let v = 0, any = false;
  for (const key in f) if (key.startsWith("disk.") && key.endsWith("." + k)) { v += f[key]; any = true; }
  return any ? v : null;
}
const netDeps = (k) => physNets(S.sample).map(([n]) => `net.${n}.${k}`);
const diskDeps = (k) => Object.keys(S.sample?.disks || {}).map((n) => `disk.${n}.${k}`);
const netSeries = () => [
  { key: "x.net.rx", label: t("l.rx"), color: C.rx, value: (f) => sumNet(f, "rx"), deps: netDeps("rx") },
  { key: "x.net.tx", label: t("l.tx"), color: C.tx, value: (f) => sumNet(f, "tx"), deps: netDeps("tx") }];
const diskSeries = () => [
  { key: "x.disk.read", label: t("l.read"), color: C.read, value: (f) => sumDisk(f, "read"), deps: diskDeps("read") },
  { key: "x.disk.write", label: t("l.write"), color: C.write, value: (f) => sumDisk(f, "write"), deps: diskDeps("write") }];
const memSeries = () => [{ key: "x.mem.pct", label: t("k.mem"), color: C.mem, deps: ["mem.available"],
  value: (f) => (f["mem.available"] !== undefined && S.sample?.mem?.total ? 100 * (1 - f["mem.available"] / S.sample.mem.total) : null) }];

// --- Faner ----------------------------------------------------------------------------

const TABS = {};

function tile(id, label, color, go) {
  return `<div class="card tile" style="--tc:${color}" ${go ? `data-go="${go}"` : ""}><div class="l"><i style="background:${color}"></i>${esc(label)}<span id="${id}-n" class="norm-slot"></span></div>
    <div class="v" id="${id}">–</div><div class="d" id="${id}-d"></div><div id="${id}-c"></div></div>`;
}

TABS.overview = {

  render() {
    const hasGpu = (S.sample?.gpu || []).length > 0;
    return `
    <div class="card hero" id="o-hero">
      <div class="status-ring" id="o-ring"></div>
      <div class="hero-text"><div class="t1" id="o-t1"></div><div class="t2" id="o-t2"></div>
        <div class="hero-meta" id="o-meta"></div><div class="pool-line" id="o-pool"></div></div>
      <div class="bay" id="o-bay"></div>
    </div>
    <div class="grid tiles ${hasGpu ? "n8" : ""}" style="margin-top:16px">
      ${tile("k-cpu", t("k.cpu"), C.cpu, "performance")}${tile("k-mem", t("k.mem"), C.mem, "memory")}${tile("k-arc", t("k.arc"), C.arc, "zfs")}
      ${tile("k-disk", t("c.diskio"), C.read, "disks")}${tile("k-net", t("c.network"), C.rx, "network")}${tile("k-temp", t("k.temp"), C.temp, "sensors")}${tile("k-power", t("k.power"), C.power, "performance")}
      ${hasGpu ? tile("k-gpu", S.sample.gpu[0].integrated ? "iGPU" : "GPU", C.gpu, "performance") : ""}
    </div>
    <div class="grid two">
      ${card(t("c.insights"), `<div class="insights" id="o-ins"></div>`, "", `<span id="o-ins-n"></span>`, "alert")}
      ${card(t("c.top_apps"), `<div id="o-apps"></div>`, "", `<a href="#apps">${esc(t("tab.apps"))} →</a>`, "apps")}
    </div>
    <div class="grid two">
      ${card(t("c.cpu"), `<div id="o-cpu"></div>`, "", "", "cpu")}
      ${card(t("c.memory"), `<div id="o-mem"></div>`, "", "", "memory")}
      ${card(t("c.network"), `<div id="o-net"></div>`, "", "", "network")}
      ${card(t("c.diskio"), `<div id="o-disk"></div>`, "", "", "disks")}
      ${card(t("c.cache_hit"), `<div id="o-arc"></div>`, "", "", "zfs")}
      ${card(t("c.temps"), `<div id="o-temps"></div>`, "", `<a href="#sensors">${esc(t("tab.sensors"))} →</a>`, "sensors")}
    </div>`;
  },
  mount() {
    $("#view").onclick = (e) => {
      const tl = e.target.closest("[data-go]");
      if (tl) location.hash = tl.dataset.go;
      if (e.target.closest("#o-more")) {
        openPanel("ins", `${ic("alert")} ${esc(t("c.insights"))}`, esc(t("o.ins_sub", { n: (S.insights || []).length })),
          () => `<div class="insights">${insightHtml(S.insights)}</div><div class="sub-title">${t("il.recent")}</div>${insightLogHtml((S.ilog || []).filter((r) => !r.end || r.end > Date.now() / 1000 - 86400))}
            <div class="small" style="margin-top:10px"><a href="#system">${t("il.all")} →</a></div>`);
        loadInsightLog();
      }
    };
    chartIn("k-cpu-c", [{ key: "cpu.busy", label: "CPU", color: C.cpu }], { fmt: "pct", max: 100, size: "mini" });
    chartIn("k-mem-c", memSeries, { fmt: "pct", max: 100, size: "mini" });
    chartIn("k-arc-c", [{ key: "arc.hit_pct", label: "ARC", color: C.arc }], { fmt: "pct", max: 100, size: "mini" });
    chartIn("k-disk-c", diskSeries, { fmt: "rate", size: "mini" });
    chartIn("k-net-c", netSeries, { fmt: "rate", size: "mini" });
    const cs = cpuSensor(S.sample);
    chartIn("k-temp-c", cs ? [{ key: "sensor." + sensorKey(cs), label: "CPU", color: C.temp }] : [], { fmt: "temp", size: "mini" });
    if (document.getElementById("k-gpu-c")) chartIn("k-gpu-c", [{ key: "gpu.0.busy", label: t("l.busy"), color: C.gpu }], { fmt: "pct", max: 100, size: "mini" });
    chartIn("k-power-c", () => Object.keys(S.flat).filter((k) => k.startsWith("power.")).slice(0, 1).map((k) => ({ key: k, label: "SoC", color: C.power })), { fmt: "w", size: "mini" });
    chartIn("o-cpu", [{ key: "cpu.busy", label: t("l.busy"), color: C.cpu }, { key: "cpu.iowait", label: t("l.iowait"), color: C.write }], { fmt: "pct", max: 100 });
    chartIn("o-mem", [{ key: "mem.used", label: t("l.apps_os"), color: C.mem }, { key: "mem.arc", label: "ZFS ARC", color: C.arc }, { key: "mem.cached", label: t("l.cache"), color: C.slate }], { fmt: "bytes", stacked: true });
    chartIn("o-net", netSeries, { fmt: "rate" });
    chartIn("o-disk", diskSeries, { fmt: "rate" });
    chartIn("o-arc", [{ key: "arc.hit_pct", label: "ARC", color: C.arc }, { key: "l2.hit_pct", label: "L2ARC", color: C.l2 }, { key: "prefetch.hit_pct", label: t("l.prefetch"), color: C.violet }], { fmt: "pct", max: 100 });
  },
  update(s) {
    const ins = S.insights || [];
    const worst = ins.some((i) => i.level === "critical") ? "critical" : ins.some((i) => i.level === "warning") ? "warning" : "ok";
    const nIssues = ins.filter((i) => i.level !== "info").length;
    const col = { ok: C.ok, warning: C.warn, critical: C.crit }[worst];
    const circ = 2 * Math.PI * 40;
    const frac = worst === "ok" ? 1 : Math.max(0.12, 1 - nIssues / Math.max(ins.length, 1));
    set("o-ring", `<svg viewBox="0 0 92 92"><circle cx="46" cy="46" r="40" fill="none" stroke="var(--chart-grid)" stroke-width="7"/>
      <circle cx="46" cy="46" r="40" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${circ * frac} ${circ}"/></svg>
      <div class="c" style="color:${col}">${worst === "ok" ? `<div>${ic("check")}<span>${t("o.ok")}</span></div>` : `<div><b>${nIssues}</b><span>${t("o.issues")}</span></div>`}</div>`);
    set("o-t1", worst === "ok" ? t("o.all_ok") : t("o.attention", { n: nIssues }));
    const os = S.sys?.os || {};
    set("o-t2", [os.hostname, os.umbrel ? "umbrelOS " + os.umbrel : "", `${t("l.uptime")} ${fmtDur(s.uptime)}`].filter(Boolean).map(esc).join(" · "));
    const m = s.mem || {};
    set("o-meta", [[ "CPU", esc((S.meta.cpu_model || "").replace(/ w\/.*$/, "")) ], ["RAM", fmtIBytes(m.total)],
      [t("o.drives"), String((S.sys?.disks || []).length)], ["Apps", String((s.apps || []).length)]].map(([k, v]) => `<span>${esc(k)} <b>${v}</b></span>`).join(""));
    const p = (S.sys?.zfs?.pools || [])[0];
    set("o-pool", p ? `<div class="row"><span>${ic("zfs")} ${esc(p.name)}</span><span><b>${fmtIBytes(p.alloc)}</b> / ${fmtIBytes(p.size)} · ${fmtNum(p.cap, 0)} %${forecastText(S.sys?.forecast?.[p.name]) ? ` <span class="faint">· ${esc(forecastText(S.sys.forecast[p.name]))}</span>` : ""}</span></div>${barOne(p.cap, usageColor(p.cap / 100) || C.cpu, "")}` : "");
    set("o-bay", bayHtml());
    const c = s.cpu || {};
    set("k-cpu", `${fmtNum(c.busy, 0)}<small>%</small>`);
    set("k-cpu-d", `${t("l.load")} ${s.load?.map((x) => fmtNum(x, 1)).join(" · ")}`);
    set("k-mem", `${fmtNum(memPct(m), 0)}<small>%</small>`);
    set("k-mem-d", `${fmtIBytes(m.total - m.available)} / ${fmtIBytes(m.total)} · ARC ${fmtIBytes(m.arc)}`);
    set("k-arc", s.arc ? `${fmtNum(s.arc.hit_total_pct, 1)}<small>%</small>` : "–");
    set("k-arc-d", s.arc ? `L2ARC ${fmtPct(s.l2?.hit_total_pct)} · ${fmtIBytes(s.arc.size)}` : t("na"));
    const nets = physNets(s);
    set("k-disk", fmtRate(sumBy(s.disks, (d) => d.read) + sumBy(s.disks, (d) => d.write)));
    set("k-disk-d", `↓ ${fmtRate(sumBy(s.disks, (d) => d.read))} · ↑ ${fmtRate(sumBy(s.disks, (d) => d.write))}`);
    set("k-net", fmtRate(nets.reduce((a, [, v]) => a + (v.rx || 0) + (v.tx || 0), 0)));
    set("k-net-d", `↓ ${fmtRate(nets.reduce((a, [, v]) => a + (v.rx || 0), 0))} · ↑ ${fmtRate(nets.reduce((a, [, v]) => a + (v.tx || 0), 0))}`);
    const ct = cpuTemp(s);
    set("k-temp", ct !== null ? `${fmtNum(ct, 0)}<small>°C</small>` : "–");
    const hot = Object.values(tempGroups(s)).flat().sort((a, b) => b.value / (b.crit || 100) - a.value / (a.crit || 100))[0];
    set("k-temp-d", hot ? `${t("o.hottest")}: ${esc(hot.name)}` : "");
    const pw = Object.values(s.power || {})[0];
    const gp = (s.gpu || [])[0]?.power;
    set("k-power", pw !== undefined ? `${fmtNum(pw, 0)}<small>W</small>` : "–");
    set("k-power-d", pw !== undefined ? `${t("l.soc")}${gp && !(s.gpu || [])[0]?.integrated ? ` · GPU ${fmtW(gp)}` : ""}` : t("na"));
    const g0 = (s.gpu || [])[0];
    if (g0) {
      const gt = g0.temp ?? null;
      const tcol = gt === null ? "" : gt >= 95 ? C.crit : gt >= 85 ? C.warn : "";
      set("k-gpu", `${fmtNum(g0.busy, 0)}<small>%</small>${gt !== null ? `<span class="v2" style="${tcol ? `color:${tcol}` : ""}">${fmtNum(gt, 0)}<small>°C</small></span>` : ""}`);
      set("k-gpu-d", [g0.vram_total ? `VRAM ${fmtIBytes(g0.vram_used)} / ${fmtIBytes(g0.vram_total)}` : "", g0.freq_mhz ? `${fmtNum(g0.freq_mhz / 1000, 2)} GHz` : "",
        g0.power && !g0.integrated ? fmtW(g0.power) : ""].filter(Boolean).join(" · "));
    }
    set("k-cpu-n", normText("cpu", "pct")); set("k-disk-n", normText("disk", "rate")); set("k-net-n", normText("net", "rate"));
    set("k-power-n", normText("power", "w")); set("k-temp-n", normText("temp", "temp"));
    set("o-ins-n", ins.length ? `${ins.length}` : "");
    set("o-ins", insightHtml(ins, 5) + `<button class="more-link" id="o-more">${ins.length > 5 ? t("o.show_all", { n: ins.length }) : t("o.show_history")}</button>`);
    refreshPanel("ins");
    const apps = (s.apps || []).slice(0, 7);
    const maxCpu = Math.max(1, ...apps.map((a) => a.cpu || 0)), maxMem = Math.max(1, ...apps.map((a) => a.mem || 0));
    set("o-apps", `<table class="t fixed"><thead><tr><th>${t("l.app")}</th><th class="num" style="width:118px">CPU</th><th class="num" style="width:138px">RAM</th><th class="num" style="width:96px">${t("l.diskio")}</th></tr></thead><tbody>${apps.map((a) =>
      `<tr><td>${appCell(a.app)}</td><td class="num">${fmtPct(a.cpu, 0)}${inlineBar(a.cpu / maxCpu, C.cpu)}</td><td class="num">${fmtIBytes(a.mem)}${inlineBar(a.mem / maxMem, C.mem)}</td><td class="num">${fmtRate((a.read || 0) + (a.write || 0))}</td></tr>`).join("")}</tbody></table>`);
    const g = tempGroups(s);
    const key = [...g.cpu.filter((x) => !x.name.startsWith("ACPI")), ...g.gpu.slice(-1), ...(g.ram.length ? [g.ram.reduce((a, b) => (b.value > a.value ? b : a))] : []),
      ...g.nvme.filter((x) => /Composite/.test(x.name)), ...g.hdd];
    const fans = (s.sensors || []).filter((x) => x.kind === "fan");
    set("o-temps", (key.map((x) => tempMeter(x)).join("") || `<div class="empty">${t("na")}</div>`) + (fans.length ? `<div class="sub-title">${t("c.fans")}</div>${fanMeters(s)}` : ""));
  },
};

function bayHtml() {
  const list = (S.sys?.disks || []).slice().sort((a, b) => (b.rotational - a.rotational) || a.name.localeCompare(b.name));
  return list.map((d) => {
    const h = S.disks?.disks?.[d.name] || {};
    const st = h.standby && !h.counters ? "standby" : h.status || "unknown";
    const role = diskRole(d.name);
    const busy = S.sample?.disks?.[d.name]?.util || 0;
    return `<a class="slot ${st} ${busy < 1 ? "idle" : ""}" href="#health" title="${esc(d.model || "")} · ${esc(t("st." + st))}">
      <span class="led"></span><div class="nm">${esc(d.name)}</div><div class="grill"></div>
      <div class="tp">${d.rotational ? "HDD" : "SSD"} · ${h.temp !== undefined && h.temp !== null ? fmtTemp(h.temp) : fmtBytes(d.size, 0)}</div>
      <div class="use">${esc(role.label)}</div></a>`;
  }).join("");
}

TABS.performance = {
  render() {
    return `
    ${card(t("c.cpu_breakdown"), `<div id="p-cpu" class="tall"></div>`, "", `<span id="p-model"></span>`, "cpu")}
    ${card(t("c.cores"), `<div class="cores" id="p-cores"></div>`, "", `<span id="p-cores-s"></span>`, "cpu")}
    <div class="grid two">
      ${card(t("c.load"), `<div id="p-load"></div><div class="stat-row" id="p-load-s" style="margin-top:12px"></div>`, "", "", "performance")}
      ${card(t("c.sched"), `<div id="p-sched"></div><div class="stat-row" id="p-sched-s" style="margin-top:12px"></div>`, "", "", "processes")}
      ${card(t("c.gpu"), `<div id="p-gpu"></div><div class="stat-row" id="p-gpu-s" style="margin-top:12px"></div>`, "", "", "gpu")}
      ${card(t("c.power"), `<div id="p-power"></div><div id="p-energy" style="margin-top:12px"></div>`, "", "", "bolt")}
    </div>`;
  },
  mount() {
    chartIn("p-cpu", [{ key: "cpu.user", label: "user", color: C.cpu }, { key: "cpu.system", label: "system", color: C.violet }, { key: "cpu.iowait", label: "iowait", color: C.write },
      { key: "cpu.irq", label: "irq", color: C.tx }, { key: "cpu.steal", label: "steal", color: C.crit }], { fmt: "pct", stacked: true, max: 100, size: "tall" });
    chartIn("p-sched", [{ key: "sched.ctxt", label: t("l.ctxt"), color: C.cpu }, { key: "sched.intr", label: t("l.intr"), color: C.read }], { fmt: "count" });
    chartIn("p-load", [{ key: "load.1", label: t("l.load1"), color: C.cpu }], { fmt: "num" });
    chartIn("p-gpu", [{ key: "gpu.0.busy", label: t("l.busy"), color: C.gpu }], { fmt: "pct", max: 100 });
    chartIn("p-power", () => Object.keys(S.flat).filter((k) => k.startsWith("power.") || /^gpu\.\d+\.power$/.test(k)).map((k) => ({ key: k, label: k.startsWith("gpu") ? gpuPowerLabel(+k.split(".")[1]) : t("l.soc"), color: k.startsWith("gpu") ? C.violet : C.power })), { fmt: "w" });
    this.energy();
    S.timers.push(every(() => this.energy(), 60000));
  },
  async energy() {
    try {
      const e = await api("/api/energy");
      const rows = Object.entries(e.energy);
      set("p-energy", rows.length ? `<div class="stat-row">${rows.map(([k, v]) => stat(k.startsWith("gpu") ? "GPU" : t("l.soc"),
        `${fmtNum(v.kwh_day, 2)} <small>kWh/${t("u.d")}</small>`, `≈ ${fmtNum(v.cost, 2)} ${esc(e.currency)}/${t("u.d")} · ${fmtNum(v.kwh_day * 365, 0)} kWh/${t("u.y")}`)).join("")}</div>
        <div class="help">${t("p.energy_note", { price: e.price_kwh, cur: e.currency })}</div>` : `<div class="empty">${t("p.energy_wait")}</div>`);
    } catch { /* ignoreres */ }
  },
  update(s) {
    set("p-model", `${esc(S.meta.cpu_model || "")} · ${S.meta.ncpu} ${t("l.threads")}`);
    const freqs = Object.values(s.freq || {});
    const avgF = freqs.length ? freqs.reduce((a, b) => a + b, 0) / freqs.length : null;
    set("p-cores-s", avgF ? `${t("l.avg_freq")} ${fmtNum(avgF, 0)} MHz` : "");
    set("p-cores", (s.cores || []).map((c, i) => {
      const f = s.freq?.["cpu" + i];
      const col = c.busy > 90 ? C.crit : c.busy > 70 ? C.warn : C.cpu;
      return `<div class="core"><div class="fill" style="height:${c.busy}%;background:${col}"></div><div class="h"><span>#${i}</span>${c.iowait > 1 ? `<span title="iowait">io ${fmtNum(c.iowait, 0)}</span>` : ""}</div>
        <div class="p">${fmtNum(c.busy, 0)}<small style="font-size:11px;color:var(--muted)">%</small></div><div class="f">${f ? fmtNum(f / 1000, 2) + " GHz" : ""}</div></div>`;
    }).join(""));
    const sc = s.sched || {};
    set("p-sched-s", [stat(t("l.tasks"), fmtNum(s.tasks, 0)), stat(t("l.running"), fmtNum(sc.running, 0)), stat(t("l.blocked"), fmtNum(sc.blocked, 0), "", ""), stat(t("l.forks"), fmtNum(sc.forks, 1) + "/s")].join(""));
    const ld = s.load || [];
    set("p-load-s", [stat("1 min", fmtNum(ld[0], 2), `${fmtNum((100 * ld[0]) / (S.meta.ncpu || 1), 0)} % ${t("p.of_threads")}`), stat("5 min", fmtNum(ld[1], 2)), stat("15 min", fmtNum(ld[2], 2)),
      stat(t("l.freq"), avgF ? fmtNum(avgF / 1000, 2) + " <small>GHz</small>" : "–")].join(""));
    const g = (s.gpu || [])[0];
    set("p-gpu-s", g ? [stat(t("l.busy"), fmtPct(g.busy, 0)), stat("VRAM", fmtIBytes(g.vram_used), `/ ${fmtIBytes(g.vram_total)}`), stat(gpuPowerLabel(0), fmtW(g.power), g.integrated ? t("p.ppt_note") : ""),
      stat(t("l.temp"), fmtTemp(g.temp), g.freq_mhz ? fmtNum(g.freq_mhz, 0) + " MHz" : "")].join("") : `<div class="empty">${t("na.gpu")}</div>`);
  },
};

TABS.processes = {
  state: { sort: "cpu", asc: false, q: "", view: "list", kthreads: false },
  render() {
    const st = this.state;
    return `<div class="toolbar">
      <div class="search">${ic("search")}<input type="text" id="pr-q" placeholder="${esc(t("pr.search"))}" value="${esc(st.q)}"></div>
      <div class="seg" id="pr-view">${["list", "tree", "group"].map((v) => `<button data-v="${v}" class="${st.view === v ? "on" : ""}">${t("pr.view." + v)}</button>`).join("")}</div>
      <label><input type="checkbox" id="pr-k" ${st.kthreads ? "checked" : ""}> ${t("pr.kthreads")}</label>
      <span class="faint small" id="pr-count" style="margin-left:auto"></span></div>
      <div class="card flush"><div class="table-wrap" id="pr-table"></div></div>`;
  },
  mount() {
    const st = this.state;
    $("#pr-q").oninput = (e) => { st.q = e.target.value.toLowerCase(); this.draw(); };
    $("#pr-view").onclick = (e) => {
      const b = e.target.closest("button[data-v]");
      if (!b) return;
      st.view = b.dataset.v;
      $$("#pr-view button").forEach((x) => x.classList.toggle("on", x === b));
      this.draw();
    };
    $("#pr-k").onchange = (e) => { st.kthreads = e.target.checked; this.draw(); };
    $("#pr-table").onclick = (e) => {
      const th = e.target.closest("th[data-k]");
      if (!th) return;
      if (st.sort === th.dataset.k) st.asc = !st.asc; else { st.sort = th.dataset.k; st.asc = ["name", "user", "app", "pid", "state"].includes(st.sort); }
      this.draw();
    };
    const load = async () => { try { this.list = await api("/api/processes"); this.draw(); } catch { /* */ } };
    load();
    S.timers.push(every(load, 2500));
  },
  cols() {
    return [["pid", "PID", 1], ["name", t("pr.name")], ["app", t("l.app")], ["cpu", "CPU", 1], ["rss", "RAM", 1],
      ["read", t("l.read"), 1], ["write", t("l.write"), 1], ["threads", t("pr.threads"), 1], ["fds", t("pr.fds"), 1], ["user", t("pr.user")], ["nice", "Nice", 1],
      ["state", t("pr.state")], ["start", t("pr.start")], ["cmd", t("pr.cmd")]];
  },
  draw() {
    if (!this.list) return;
    const st = this.state;
    let L = this.list.filter((p) => st.kthreads || !p.kthread);
    if (st.q) L = L.filter((p) => `${p.pid} ${p.name} ${p.cmd} ${p.app} ${appName(p.app)} ${p.user} ${p.container}`.toLowerCase().includes(st.q));
    const cmp = (a, b) => {
      const x = a[st.sort], y = b[st.sort];
      const r = typeof x === "string" || typeof y === "string" ? String(x ?? "").localeCompare(String(y ?? "")) : (x ?? -1) - (y ?? -1);
      return st.asc ? r : -r;
    };
    const memTotal = S.sample?.mem?.total || 1;
    // Varmefarve: 100 % = én fuld kerne, 10 % af RAM, 50 MB/s.
    const heat = (v, full) => `--h:${Math.min(0.42, (0.42 * (v || 0)) / full)}`;
    const user = (u) => (String(u).length > 14 ? `<span title="${esc(u)}">${esc(String(u).slice(0, 12))}…</span>` : esc(u));
    const row = (p, indent = 0) => `<tr>
      <td class="num dim">${p.pid}</td><td style="padding-left:${10 + indent * 16}px" title="${esc(p.cmd)}">${indent ? '<span class="faint">└ </span>' : ""}${esc(p.name)}</td>
      <td>${p.app ? appCell(p.app, "", true) : ""}</td>
      <td class="num heat" style="${heat(p.cpu, 100)}"><span>${fmtPct(p.cpu)}</span></td>
      <td class="num heat" style="${heat(p.rss, memTotal / 10)}"><span>${fmtIBytes(p.rss)}</span></td>
      <td class="num heat" style="${heat(p.read, 5e7)}"><span>${p.read ? fmtRate(p.read) : ""}</span></td>
      <td class="num heat" style="${heat(p.write, 5e7)}"><span>${p.write ? fmtRate(p.write) : ""}</span></td>
      <td class="num">${p.threads}</td><td class="num dim">${p.fds ?? ""}</td><td>${user(p.user)}</td><td class="num dim">${p.nice}</td>
      <td class="dim">${esc(S.dict["ps." + p.state] ?? S.en["ps." + p.state] ?? p.state)}</td>
      <td class="dim">${fmtTime(p.start)}</td><td class="cmd" title="${esc(p.cmd)}">${esc(p.cmd)}</td></tr>`;
    let body = "";
    if (st.view === "group") {
      const groups = new Map();
      for (const p of L) { const k = p.app || (p.kthread ? "_kernel" : "_system"); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const gl = [...groups.entries()].map(([k, ps]) => ({ k, ps, cpu: ps.reduce((a, p) => a + (p.cpu || 0), 0), rss: ps.reduce((a, p) => a + p.rss, 0),
        read: ps.reduce((a, p) => a + (p.read || 0), 0), write: ps.reduce((a, p) => a + (p.write || 0), 0) }));
      gl.sort((a, b) => (st.sort === "rss" ? b.rss - a.rss : b.cpu - a.cpu));
      for (const g of gl) {
        const nm = g.k === "_kernel" ? esc(t("pr.kernel")) : g.k === "_system" ? esc(t("pr.system")) : appCell(g.k);
        body += `<tr class="group"><td></td><td colspan="2">${nm} <span class="faint">(${g.ps.length})</span></td><td class="num">${fmtPct(g.cpu)}</td><td class="num">${fmtIBytes(g.rss)}</td><td class="num">${fmtRate(g.read)}</td><td class="num">${fmtRate(g.write)}</td><td colspan="7"></td></tr>`;
        body += g.ps.sort(cmp).slice(0, 200).map((p) => row(p, 1)).join("");
      }
    } else if (st.view === "tree") {
      const kids = new Map(), byPid = new Map(L.map((p) => [p.pid, p]));
      for (const p of L) { const k = byPid.has(p.ppid) ? p.ppid : 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(p); }
      const walk = (pid, d) => (kids.get(pid) || []).sort(cmp).forEach((p) => { body += row(p, d); if (d < 12) walk(p.pid, d + 1); });
      walk(0, 0);
    } else {
      body = L.sort(cmp).slice(0, 600).map((p) => row(p)).join("");
    }
    const W = { pid: 74, name: 170, app: 170, cpu: 74, rss: 86, read: 90, write: 90, threads: 64, fds: 64, user: 90, nice: 52, state: 64, start: 128 };
    const head = this.cols().map(([k, l, num]) => `<th data-k="${k}" class="${num ? "num" : ""} ${st.sort === k ? "sorted" + (st.asc ? " asc" : "") : ""}"${W[k] ? ` style="width:${W[k]}px"` : ""}>${esc(l)}</th>`).join("");
    const wrap = $("#pr-table");
    const top = wrap.scrollTop;
    wrap.innerHTML = `<table class="t fixed"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    wrap.scrollTop = top;
    set("pr-count", t("pr.count", { n: L.length, total: this.list.length }));
  },
  update() {},
};

TABS.apps = {
  render() {
    return `<div class="grid two">
      ${card(t("c.app_cpu"), `<div id="a-cpu"></div>`, "", "", "cpu")}
      ${card(t("c.app_mem"), `<div id="a-mem"></div>`, "", "", "memory")}
      ${card(t("c.app_io"), `<div id="a-io"></div>`, "", "", "disks")}
      ${card(t("c.app_net"), `<div id="a-net"></div>`, "", "", "network")}
    </div>
    <div class="card flush" style="margin-top:16px"><div class="table-wrap" id="a-table"></div></div>
    <div id="a-vms"></div>`;
  },
  topApps(k, n = 6) {
    return (S.sample?.apps || []).slice().sort((a, b) => (b[k] || 0) - (a[k] || 0)).slice(0, n).map((a) => ({ key: `app.${a.app}.${k}`, label: appName(a.app) }));
  },
  mount() {
    chartIn("a-cpu", () => this.topApps("cpu"), { fmt: "pct" });
    chartIn("a-mem", () => this.topApps("mem"), { fmt: "bytes" });
    chartIn("a-io", () => (S.sample?.apps || []).slice().sort((a, b) => ((b.read || 0) + (b.write || 0)) - ((a.read || 0) + (a.write || 0))).slice(0, 6)
      .map((a) => ({ key: `x.app.${a.app}.io`, label: appName(a.app), deps: [`app.${a.app}.read`, `app.${a.app}.write`], value: (f) => (f[`app.${a.app}.read`] || 0) + (f[`app.${a.app}.write`] || 0) })), { fmt: "rate" });
    chartIn("a-net", () => (S.sample?.apps || []).slice().sort((a, b) => ((b.rx || 0) + (b.tx || 0)) - ((a.rx || 0) + (a.tx || 0))).slice(0, 6)
      .map((a) => ({ key: `x.app.${a.app}.net`, label: appName(a.app), deps: [`app.${a.app}.rx`, `app.${a.app}.tx`], value: (f) => (f[`app.${a.app}.rx`] || 0) + (f[`app.${a.app}.tx`] || 0) })), { fmt: "rate" });
    $("#a-table").onclick = (e) => {
      const tr = e.target.closest("tr[data-app]");
      if (!tr) return;
      const a = tr.dataset.app;
      openPanel("app:" + a, `${appIcon(a)} ${esc(appName(a))}`, `<span class="mono">${esc(a)}</span>`, () => this.details(a),
        { static: appHistoryStatic(), mount: () => mountAppHistory(a) });
    };
    const vms = async () => {
      try {
        const ps = await api("/api/processes");
        this.ps = ps;
        refreshPanel("app:");
        const v = ps.filter((p) => /qemu|kvm/.test(p.name));
        set("a-vms", v.length ? card(t("c.vms"), `<table class="t"><thead><tr><th>PID</th><th>${t("l.name")}</th><th class="num">CPU</th><th class="num">RAM</th><th class="num">${t("l.diskio")}</th></tr></thead><tbody>${v.map((p) =>
          `<tr><td>${p.pid}</td><td>${esc((p.cmd.match(/-name\s+(?:guest=)?([^,\s]+)/) || [])[1] || p.name)}</td><td class="num">${fmtPct(p.cpu)}</td><td class="num">${fmtIBytes(p.rss)}</td><td class="num">${fmtRate((p.read || 0) + (p.write || 0))}</td></tr>`).join("")}</tbody></table>`, "", "", "vm")
          : `<div class="help">${ic("vm")} ${t("a.no_vms")}</div>`);
      } catch { /* */ }
    };
    vms();
    S.timers.push(every(vms, 5000));
  },
  update(s) {
    const apps = s.apps || [];
    const maxCpu = Math.max(1, ...apps.map((a) => a.cpu || 0)), maxMem = Math.max(1, ...apps.map((a) => a.mem || 0));
    const rate = (v) => (v ? fmtRate(v) : `<span class="faint">–</span>`);
    const rows = apps.map((a) => {
      const badges = (a.health && a.health !== "healthy" ? " " + pill("warning", t("h." + a.health)) : "") + (a.restarts ? ` <span class="tag" title="${esc(t("a.restarts"))}">↻ ${a.restarts}</span>` : "");
      return `<tr data-app="${esc(a.app)}" title="${esc(t("a.click_details"))}"><td>${appCell(a.app, badges)}</td>
        <td class="num">${fmtPct(a.cpu)}${inlineBar((a.cpu || 0) / maxCpu, C.cpu)}</td><td class="num">${fmtIBytes(a.mem)}${inlineBar((a.mem || 0) / maxMem, C.mem)}</td>
        <td class="num">${rate(a.read)}</td><td class="num">${rate(a.write)}</td><td class="num">${rate(a.rx)}</td><td class="num">${rate(a.tx)}</td>
        <td class="num dim">${a.procs ?? ""}</td><td class="num dim">${a.containers.length}</td></tr>`;
    }).join("");
    set("a-table", `<table class="t fixed"><thead><tr><th>${t("l.app")} <span class="faint">(${apps.length})</span></th><th class="num" style="width:128px">CPU</th><th class="num" style="width:140px">RAM</th><th class="num" style="width:96px">${t("l.read")}</th><th class="num" style="width:96px">${t("l.write")}</th><th class="num" style="width:96px">${t("l.rx")}</th><th class="num" style="width:96px">${t("l.tx")}</th><th class="num" style="width:64px">${t("a.procs")}</th><th class="num" style="width:96px">${t("a.containers")}</th></tr></thead><tbody>${rows}</tbody></table>`);
    refreshPanel("app:");
  },
  /** Indholdet af app-vinduet: nøgletal, containere og appens processer. */
  details(id) {
    const a = (S.sample?.apps || []).find((x) => x.app === id);
    if (!a) return `<div class="empty">${t("a.gone")}</div>`;
    const rate = (v) => (v ? fmtRate(v) : `<span class="faint">–</span>`);
    const stats = `<div class="stat-row">${[stat("CPU", fmtPct(a.cpu)), stat("RAM", fmtIBytes(a.mem)), stat(t("l.diskio"), fmtRate((a.read || 0) + (a.write || 0)), `↓ ${fmtRate(a.read || 0)} · ↑ ${fmtRate(a.write || 0)}`),
      stat(t("c.network"), fmtRate((a.rx || 0) + (a.tx || 0)), `↓ ${fmtRate(a.rx || 0)} · ↑ ${fmtRate(a.tx || 0)}`), stat(t("a.procs"), fmtNum(a.procs, 0)), stat(t("a.restarts"), fmtNum(a.restarts || 0, 0))].join("")}</div>`;
    const ctr = `<div class="sub-title">${t("a.containers")}</div><table class="t fixed"><thead><tr><th>${t("l.name")}</th><th class="num" style="width:84px">CPU</th><th class="num" style="width:92px">RAM</th><th class="num" style="width:92px">${t("l.read")}</th><th class="num" style="width:92px">${t("l.write")}</th><th class="num" style="width:92px">${t("l.rx")}</th><th class="num" style="width:92px">${t("l.tx")}</th><th class="num" style="width:60px">${t("a.procs")}</th></tr></thead><tbody>${a.containers.map((c) =>
      `<tr><td><span>${esc(c.service || c.name)}</span> ${c.health ? pill(c.health === "healthy" ? "ok" : "warning", t("h." + c.health)) : ""}
        <div class="mono faint small" title="${esc(c.image)}">${esc((c.image || "").split("@")[0])}${c.started ? ` · ${t("a.up")} ${fmtDur((Date.now() - new Date(c.started)) / 1000)}` : ""}${c.restarts ? ` · ↻ ${c.restarts}` : ""}</div></td>
      <td class="num">${fmtPct(c.cpu)}</td><td class="num">${fmtIBytes(c.mem)}</td><td class="num">${rate(c.read)}</td><td class="num">${rate(c.write)}</td><td class="num">${rate(c.rx)}</td><td class="num">${rate(c.tx)}</td><td class="num dim">${c.procs}</td></tr>`).join("")}</tbody></table>`;
    const ps = (this.ps || []).filter((p) => p.app === id).sort((x, y) => (y.cpu || 0) - (x.cpu || 0)).slice(0, 25);
    const procs = `<div class="sub-title">${t("tab.processes")}</div>${ps.length ? `<table class="t fixed"><thead><tr><th style="width:76px">PID</th><th style="width:150px">${t("l.name")}</th><th class="num" style="width:80px">CPU</th><th class="num" style="width:90px">RAM</th><th class="num" style="width:96px">${t("l.diskio")}</th><th>${t("pr.cmd")}</th></tr></thead><tbody>${ps.map((p) =>
      `<tr><td class="dim">${p.pid}</td><td>${esc(p.name)}</td><td class="num">${fmtPct(p.cpu)}</td><td class="num">${fmtIBytes(p.rss)}</td><td class="num">${rate((p.read || 0) + (p.write || 0))}</td><td class="cmd" title="${esc(p.cmd)}">${esc(p.cmd)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">${t("h.loading")}</div>`}`;
    return stats + ctr + procs;
  },
};

TABS.memory = {
  render() {
    return `<div class="grid two">
      ${card(t("c.memory"), `<div id="m-bar"></div><div class="stat-row" id="m-stats" style="margin-top:14px"></div><div id="m-kv" style="margin-top:14px"></div>`, "", `<span id="m-total"></span>`, "memory")}
      ${card(t("c.memory_hist"), `<div id="m-chart" class="tall"></div>`, "", "", "performance")}
      ${card(t("c.swap"), `<div class="stat-row" id="m-zram"></div><div id="m-swapbar" style="margin-top:14px"></div>`, "", "", "memory")}
      ${card(t("c.swap_activity"), `<div id="m-swap"></div>`, "", "", "refresh")}
    </div>
    ${card(t("c.psi"), `<div id="m-psi"></div><div class="help">${t("m.psi_help")}</div>`, "", "", "clock")}`;
  },
  mount() {
    chartIn("m-chart", [{ key: "mem.used", label: t("l.apps_os"), color: C.mem }, { key: "mem.arc", label: "ZFS ARC", color: C.arc }, { key: "mem.cached", label: t("l.cache"), color: C.slate }, { key: "mem.swap_used", label: "Swap", color: C.l2 }], { fmt: "bytes", size: "tall" });
    chartIn("m-swap", [{ key: "vm.swapin", label: t("l.swapin"), color: C.read }, { key: "vm.swapout", label: t("l.swapout"), color: C.write }, { key: "vm.majflt", label: t("l.majflt"), color: C.violet }], { fmt: "count" });
    chartIn("m-psi", [{ key: "psi.cpu", label: "CPU", color: C.cpu }, { key: "psi.memory", label: t("l.memory"), color: C.mem }, { key: "psi.io", label: "I/O", color: C.write }, { key: "psi.io_full", label: "I/O (full)", color: C.crit }], { fmt: "pct", size: "tall" });
  },
  update(s) {
    const m = s.mem || {};
    set("m-total", `${fmtIBytes(m.total)} · ${fmtNum(memPct(m), 0)} %`);
    set("m-bar", bar([{ l: t("l.apps_os"), v: m.used, c: C.mem }, { l: "ZFS ARC", v: m.arc, c: C.arc }, { l: t("l.cache"), v: m.cached + m.buffers, c: C.slate },
      { l: t("l.free"), v: m.free, c: "#2a3346" }], m.total, "thick"));
    set("m-stats", [stat(t("l.available"), fmtIBytes(m.available)), stat(t("l.anon"), fmtIBytes(m.anon)), stat("Slab", fmtIBytes(m.slab)), stat("OOM kills", fmtNum(s.vm?.oom_kill, 0))].join(""));
    set("m-kv", kv([["Shmem", fmtIBytes(m.shmem)], ["Dirty / Writeback", `${fmtIBytes(m.dirty)} / ${fmtIBytes(m.writeback)}`],
      [t("l.committed"), `${fmtIBytes(m.committed)} / ${fmtIBytes(m.commit_limit)}`]]));
    const z = (s.zram || [])[0];
    set("m-zram", z ? [stat(t("m.zram_orig"), fmtIBytes(z.orig), `${t("m.zram_size")} ${fmtIBytes(z.disksize)}`), stat(t("m.zram_compr"), fmtIBytes(z.compr)),
      stat(t("m.zram_ratio"), z.compr ? fmtNum(z.orig / z.compr, 2) + " ×" : "–"), stat(t("m.zram_mem"), fmtIBytes(z.mem))].join("") : "");
    set("m-swapbar", `<div class="meter"><span class="n">Swap</span>${barOne((100 * m.swap_used) / (m.swap_total || 1), C.l2)}<span class="x">${fmtIBytes(m.swap_used)}</span></div>
      <div class="meter"><span class="n">${t("l.swapin")} / ${t("l.swapout")}</span><span class="faint small">${t("m.pages_s")}</span><span class="x">${fmtNum(s.vm?.swapin, 0)} / ${fmtNum(s.vm?.swapout, 0)}</span></div>`);
  },
};

TABS.zfs = {
  render() {
    return `<div id="z-pools" class="content-stack"></div>
    <div class="grid two" style="margin-top:16px">
      ${card("ARC", `<div id="z-arc"></div>`, "", "", "memory")}
      ${card(t("c.hitrates"), `<div id="z-hit"></div>`, "", "", "performance")}
      ${card("L2ARC", `<div id="z-l2"></div>`, "", "", "nvme")}
      ${card(t("c.l2_io"), `<div id="z-l2c"></div>`, "", "", "network")}
      ${card(t("c.pool_io"), `<div id="z-io"></div>`, "", "", "disks")}
      ${card(t("c.txg"), `<div id="z-txg"></div><div class="stat-row" id="z-txg-s" style="margin-top:12px"></div>`, "", "", "clock")}
    </div>
    ${card(t("c.datasets"), `<div id="z-ds"></div>`, "", "", "zfs")}`;
  },
  mount() {
    chartIn("z-hit", [{ key: "arc.hit_pct", label: "ARC", color: C.arc }, { key: "arc.demand_hit_pct", label: t("l.demand"), color: C.read }, { key: "l2.hit_pct", label: "L2ARC", color: C.l2 }, { key: "prefetch.hit_pct", label: t("l.prefetch"), color: C.violet }], { fmt: "pct", max: 100 });
    chartIn("z-l2c", [{ key: "l2.read", label: t("z.l2_read"), color: C.read }, { key: "l2.write", label: t("z.l2_write"), color: C.write }], { fmt: "rate" });
    chartIn("z-io", () => Object.keys(S.flat).filter((k) => /^pool\..+\.(read|write)$/.test(k)).map((k) => ({ key: k, label: (k.endsWith("read") ? t("l.read") : t("l.write")), color: k.endsWith("read") ? C.read : C.write })), { fmt: "rate" });
    chartIn("z-txg", () => Object.keys(S.flat).filter((k) => /^pool\..+\.txg_sync_ms$/.test(k)).map((k) => ({ key: k, label: t("z.txg_sync"), color: C.cpu }))
      .concat([{ key: "zil.commits", label: t("z.zil"), color: C.write }]), { fmt: "num" });
  },
  update(s) {
    const a = s.arc;
    set("z-arc", a ? bar([{ l: t("z.data"), v: a.data, c: C.arc }, { l: t("z.metadata"), v: a.metadata, c: C.read }, { l: "dnode/hdr", v: (a.dnode || 0) + (a.hdr || 0), c: C.violet }], a.max, "thick") +
      `<div class="stat-row" style="margin-top:14px">${stat(t("z.arc_size"), fmtIBytes(a.size), `${t("z.target")} ${fmtIBytes(a.target)} · max ${fmtIBytes(a.max)}`)}
        ${stat(t("z.hit_total"), fmtPct(a.hit_total_pct, 2), `${t("z.hit_now")} ${fmtPct(a.hit_pct)}`)}${stat(t("z.prefetch_total"), fmtPct(s.prefetch?.hit_total_pct))}</div>
      <div style="margin-top:14px">${kv([["MRU / MFU", `${fmtIBytes(a.mru)} / ${fmtIBytes(a.mfu)}`],
        [t("z.mfu_share"), fmtPct((100 * a.mfu_hits_total) / ((a.mfu_hits_total + a.mru_hits_total) || 1))], [t("z.evict"), fmtRate(a.evict)], [t("z.throttle"), fmtNum(a.memory_throttle, 0)]])}</div>` : `<div class="empty">${t("na.zfs")}</div>`);
    const l = s.l2;
    set("z-l2", l ? `<div class="stat-row">${stat(t("z.l2_size"), fmtIBytes(l.size), `${t("z.on_disk")} ${fmtIBytes(l.asize)}`)}${stat(t("z.hit_total"), fmtPct(l.hit_total_pct, 2), `${t("z.hit_now")} ${fmtPct(l.hit_pct)}`)}
        ${stat(t("z.l2_ratio"), l.write_total ? fmtNum(l.read_total / l.write_total, 2) + " ×" : "–", `${fmtBytes(l.read_total)} / ${fmtBytes(l.write_total)}`)}</div>
      <div style="margin-top:14px">${kv([[t("z.l2_read_total"), fmtBytes(l.read_total)], [t("z.l2_write_total"), fmtBytes(l.write_total)], [t("z.errors"), fmtNum(l.errors, 0)]])}</div>
      <div class="help">${t("z.l2_help")}</div>` : `<div class="empty">${t("na.l2")}</div>`);
    const pools = S.sys?.zfs?.pools || [];
    const io = S.sys?.iostat || {};
    set("z-pools", pools.length ? pools.map((p) => {
      const sc = p.scan;
      const vrows = (p.vdevs || []).map((v) => {
        const i = io[v.name] || {};
        const pct = v.size ? (100 * v.alloc) / v.size : null;
        return `<tr><td>${esc(t("z.class." + v.class))}</td><td title="${esc(diskInfo(v.disk)?.model || "")}">${esc(v.disk || "")} <span class="faint">${esc(v.part || "")}</span></td>
          <td>${pill(v.state === "ONLINE" ? "ok" : "critical", v.state)}</td><td class="num">${fmtIBytes(v.alloc)} / ${fmtIBytes(v.size)}</td>
          <td class="num">${pct !== null ? fmtPct(pct, 0) + inlineBar(pct / 100, usageColor(pct / 100) || C.cpu) : ""}</td><td class="num">${v.read_errors}/${v.write_errors}/${v.checksum_errors}</td>
          <td class="num">${fmtNum(i.rops, 0)} / ${fmtNum(i.wops, 0)}</td><td class="num">${fmtRate(i.rbw)} / ${fmtRate(i.wbw)}</td>
          <td class="num">${fmtMs(i.tw_r)} / ${fmtMs(i.tw_w)}</td><td class="num">${fmtMs(i.dw_r)} / ${fmtMs(i.dw_w)}</td></tr>`;
      }).join("");
      const ratio = (S.sys?.zfs?.datasets || []).find((d) => d.name === p.name)?.ratio;
      return card(`${t("z.pool")} ${p.name}`, `
        <div class="stat-row">
          ${stat(t("z.capacity"), `${fmtNum(p.cap, 0)} <small>%</small>`, `${fmtIBytes(p.alloc)} / ${fmtIBytes(p.size)}`)}
          ${stat(t("z.frag"), `${fmtNum(p.frag, 0)} <small>%</small>`)}
          ${poolForecastStat(S.sys?.forecast?.[p.name])}
          ${stat(t("z.compress"), `${fmtNum(ratio, 2)} <small>×</small>`, `dedup ${esc(p.dedup)}`)}
          ${stat(t("z.scrub"), sc ? (sc.state === "SCANNING" ? fmtPct(sc.pct) : fmtTime(sc.end)) : `<span class="warn-t">${t("z.scrub_never")}</span>`, sc ? `${t("z.errors")}: ${fmtNum(sc.errors, 0)}` : "")}
          ${stat(t("z.data_errors"), fmtNum(p.errors, 0))}
        </div>
        <div style="margin-top:14px">${barOne(p.cap, usageColor(p.cap / 100) || C.cpu, "thick")}</div>
        <div style="overflow-x:auto;margin:14px -18px 0"><table class="t"><thead><tr><th>${t("z.vclass")}</th><th>${t("l.disk")}</th><th>${t("z.state")}</th><th class="num">${t("z.used")}</th><th class="num"></th><th class="num">${t("z.rwc")}</th><th class="num">IOPS r/w</th><th class="num">${t("z.bw")}</th><th class="num">${t("z.lat_total")}</th><th class="num">${t("z.lat_disk")}</th></tr></thead><tbody>${vrows}</tbody></table></div>
        <div class="help">${t("z.iostat_help")}</div>`, "", pill(p.health === "ONLINE" ? "ok" : "critical", p.health), "zfs");
    }).join("") : card(t("c.pools"), `<div class="empty">${t("na.zfs")}</div>`));
    const tx = Object.values(s.pools_io || {})[0]?.txg;
    set("z-txg-s", tx ? [stat(t("z.txg_sync"), fmtMs(tx.sync_ms), `max ${fmtMs(tx.sync_max_ms)}`), stat(t("z.txg_interval"), fmtNum(tx.interval_s, 1) + " s"),
      stat(t("z.txg_dirty"), fmtBytes(tx.dirty)), stat(t("z.zil"), fmtNum(s.zil?.commits, 1) + " /s")].join("") : "");
    const ds = S.sys?.zfs?.datasets || [];
    set("z-ds", `<div style="overflow-x:auto;margin:0 -18px"><table class="t"><thead><tr><th>${t("l.name")}</th><th class="num">${t("z.used")}</th><th class="num">${t("z.avail")}</th><th class="num">${t("z.refer")}</th><th class="num">${t("z.compress")}</th><th>${t("z.compression")}</th><th class="num">recordsize</th><th>${t("z.mount")}</th></tr></thead><tbody>${ds.map((d) =>
      `<tr><td>${esc(d.name)}</td><td class="num">${fmtIBytes(d.used)}</td><td class="num">${fmtIBytes(d.avail)}</td><td class="num">${fmtIBytes(d.refer)}</td><td class="num">${fmtNum(d.ratio, 2)} ×</td><td>${esc(d.compression)}</td><td class="num">${fmtIBytes(d.recordsize)}</td><td class="mono">${esc(d.mount)}</td></tr>`).join("")}</tbody></table></div>
      <div class="help">${t("z.snapshots", { n: S.sys?.zfs?.snapshots?.count ?? 0, size: S.sys?.zfs?.snapshots?.used ?? 0 })}</div>`);
  },
};

TABS.disks = {
  render() {
    const d = S.sample?.disks || {};
    // Aktive diske først, derefter efter navn.
    this.names = Object.keys(d).sort((a, b) => ((d[b].util || 0) > 1) - ((d[a].util || 0) > 1) || (d[b].rotational - d[a].rotational) || a.localeCompare(b));
    return `<div class="dev-list">${this.names.map((n) => `<div class="card dev-row" id="dk-${n}">
        <div class="dev-name"><div class="ico">${ic(d[n].rotational ? "hdd" : "nvme")}</div><div style="min-width:0"><div class="nm">${esc(n)}</div>
          <div class="md">${esc(diskInfo(n)?.model || "")}</div><div class="tags" id="dk-${n}-t"></div></div></div>
        <div><div id="dk-${n}-c"></div></div>
        <div class="dev-stats">
          <div><div class="l"><span style="color:${C.read}">●</span> ${t("l.read")}</div><div class="v" id="dk-${n}-r"></div><div class="s" id="dk-${n}-ri"></div></div>
          <div><div class="l"><span style="color:${C.write}">●</span> ${t("l.write")}</div><div class="v" id="dk-${n}-w"></div><div class="s" id="dk-${n}-wi"></div></div>
          <div><div class="l">${t("d.util")}</div><div class="v" id="dk-${n}-u"></div><div id="dk-${n}-ub" style="margin-top:6px"></div></div>
          <div><div class="l">${t("d.await")}</div><div class="v" id="dk-${n}-a"></div><div class="s" id="dk-${n}-q"></div></div>
        </div></div>`).join("")}</div>`;
  },
  mount() {
    for (const n of this.names) chartIn(`dk-${n}-c`, [{ key: `disk.${n}.read`, label: t("l.read"), color: C.read }, { key: `disk.${n}.write`, label: t("l.write"), color: C.write }], { fmt: "rate", size: "small", legend: false });
  },
  update(s) {
    for (const [n, d] of Object.entries(s.disks || {})) {
      set(`dk-${n}-r`, fmtRate(d.read)); set(`dk-${n}-ri`, `${fmtNum(d.rops, 0)} IOPS`);
      set(`dk-${n}-w`, fmtRate(d.write)); set(`dk-${n}-wi`, `${fmtNum(d.wops, 0)} IOPS`);
      set(`dk-${n}-u`, fmtPct(d.util, 0));
      set(`dk-${n}-ub`, barOne(d.util, d.util > 90 ? C.crit : d.util > 60 ? C.warn : C.cpu));
      set(`dk-${n}-a`, fmtMs(d.await)); set(`dk-${n}-q`, `${t("d.queue")} ${fmtNum(d.queue, 2)}`);
      const h = S.disks?.disks?.[n];
      const role = diskRole(n);
      set(`dk-${n}-t`, `<span class="tag">${d.rotational ? "HDD" : "SSD"} · ${fmtBytes(d.size, 0)}</span><span class="tag">${esc(role.label)}</span>${h ? pill(h.status, t("st." + h.status)) : ""}`);
      document.getElementById(`dk-${n}`)?.classList.toggle("idle", (d.util || 0) < 0.5 && !(d.read || d.write));
    }
  },
};

TABS.health = {
  render() {
    return `<div class="card"><div class="health-sum">
        <div class="hero-text"><div class="t1" id="h-t1"></div><div class="t2" id="h-next"></div></div>
        <div class="counts" id="h-counts"></div>
        <div style="margin-left:auto;display:flex;gap:8px"><button class="btn" id="h-all-short">${ic("play")}${t("h.all_short")}</button><button class="btn" id="h-settings">${ic("calendar")}${t("h.schedule")}</button></div>
      </div><div class="bay" id="h-bay" style="margin-top:16px"></div></div>
      <div class="grid two" id="h-cards" style="margin-top:16px"></div>
      <div class="section-title">${ic("log")} ${t("h.tests")}</div><div class="card flush"><div class="table-wrap" id="h-tests" style="max-height:420px"></div></div>
      <div class="section-title">${ic("alert")} ${t("h.events")}</div><div class="card flush" id="h-events"></div>`;
  },
  mount() {
    $("#h-settings").onclick = () => { location.hash = "settings"; };
    $("#h-all-short").onclick = async () => {
      if (!(await confirmDlg(t("h.all_short"), t("h.all_short_q")))) return;
      for (const d of Object.values(S.disks?.disks || {})) if ((d.tests_supported || []).includes("short")) {
        try { await post(`/api/disks/${d.dev}/test`, { kind: "short" }); } catch (e) { toast(`${d.dev}: ${t(e.message)}`); }
      }
      await loadDisks(); this.update();
    };
    $("#h-bay").onclick = (e) => {
      const a = e.target.closest(".slot");
      if (!a) return;
      e.preventDefault();
      document.getElementById("hc-" + a.querySelector(".nm").textContent)?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    $("#h-cards").onclick = async (e) => {
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      const dev = b.dataset.dev, act = b.dataset.act;
      if (act === "test") {
        const kind = b.dataset.kind, d = S.disks.disks[dev];
        const mins = d.test?.minutes?.[kind];
        if (!(await confirmDlg(t("h.start_q", { kind, disk: dev }), t("h.start_" + kind + "_info", { min: mins ? fmtDur(mins * 60) : "?" })))) return;
        b.disabled = true;
        try { await post(`/api/disks/${dev}/test`, { kind }); toast(t("test.started")); } catch (err) { toast(t(err.message)); }
      } else if (act === "abort") {
        if (!(await confirmDlg(t("h.abort_q", { disk: dev }), ""))) return;
        await post(`/api/disks/${dev}/abort`);
      } else if (act === "refresh") {
        b.disabled = true;
        await post(`/api/disks/${dev}/refresh`, { wake: true });
      } else if (act === "more") {
        const d = S.disks.disks[dev];
        openPanel("disk:" + dev, `${ic(d.nvme ? "nvme" : "hdd")} ${esc(dev)} ${pill(d.status || "unknown", t("st." + (d.status || "unknown")))}`,
          esc([d.model, d.info?.family || d.family].filter(Boolean).join(" · ")), () => diskDetails(S.disks.disks[dev], this.trend?.[dev]));
        this.loadTrend(dev);
        return;
      }
      await loadDisks();
      this.update();
    };
    loadDisks().then(() => this.update());
    S.timers.push(every(() => loadDisks().then(() => this.update()), 15000));
    this.events();
  },
  async events() {
    try {
      const ev = await api("/api/events");
      set("h-events", `<div style="padding:4px 0">${eventsHtml(ev.slice(0, 60))}</div>`);
    } catch { /* */ }
  },
  async loadTrend(dev) {
    try {
      const h = await api(`/api/disks/${dev}/history?days=365`);
      this.trend = this.trend || {};
      this.trend[dev] = h;
      refreshPanel("disk:" + dev);
    } catch { /* */ }
  },
  update() {
    const D = S.disks;
    if (!D) return;
    const nx = D.next || {};
    const disks = Object.values(D.disks).sort((a, b) => (a.nvme - b.nvme) || a.dev.localeCompare(b.dev));
    const cnt = { ok: 0, warning: 0, critical: 0 };
    for (const d of disks) cnt[d.status] = (cnt[d.status] || 0) + 1;
    set("h-t1", cnt.critical ? t("h.sum_crit", { n: cnt.critical }) : cnt.warning ? t("h.sum_warn", { n: cnt.warning, total: disks.length }) : t("h.sum_ok", { n: disks.length }));
    set("h-next", [nx.short ? `${t("h.next_short")}: ${fmtTime(nx.short)}` : "", nx.long ? `${t("h.next_long")}: ${fmtTime(nx.long)}` : "", D.schedule?.enabled === false ? t("h.schedule_off") : ""].filter(Boolean).join(" · "));
    set("h-counts", ["ok", "warning", "critical"].filter((k) => cnt[k]).map((k) => pill(k, `${cnt[k]} ${t("st." + k).toLowerCase()}`, "lg")).join(""));
    set("h-bay", bayHtml());
    set("h-cards", disks.length ? disks.map((d) => diskHealthCard(d)).join("") : `<div class="card empty">${t("h.loading")}</div>`);
    refreshPanel("disk:");
    set("h-tests", `<table class="t"><thead><tr><th>${t("l.disk")}</th><th>${t("h.kind")}</th><th>${t("h.origin")}</th><th>${t("h.started")}</th><th>${t("h.finished")}</th><th>${t("h.result")}</th><th class="num">LBA</th></tr></thead><tbody>${(D.tests || []).map((x) =>
      `<tr><td>${esc(x.dev)} <span class="faint mono">${esc(x.serial || "")}</span></td><td>${t("test.kind." + x.kind)}</td><td>${t("test.origin." + x.origin)}</td><td>${fmtTime(x.started)}</td><td>${x.finished ? fmtTime(x.finished) : pill("info", t("h.running"))}</td>
      <td>${x.passed === 1 ? pill("ok", x.result) : x.passed === 0 ? pill("critical", x.result) : esc(x.result || "")}</td><td class="num">${x.lba ?? ""}</td></tr>`).join("") || `<tr><td colspan="7" class="empty" style="padding:14px 18px">${t("h.no_tests")}</td></tr>`}</tbody></table>`);
  },
};

function diskHealthCard(d) {
  const info = d.info || {};
  const tst = d.test || {};
  const st = d.standby && !d.counters ? "standby" : d.status || "unknown";
  const role = diskRole(d.dev);
  const kinds = d.tests_supported || [];
  const nvh = d.nvme_health;
  // Oplysninger (niveau info) farver ikke dommen gul; de vises som noter under den.
  const isInfo = (r) => r.level === "info";
  const reasons = (d.reasons || []).filter((r) => !isInfo(r)).map((r) => esc(t(r.key, r.params)));
  const notes = (d.reasons || []).filter(isInfo).map((r) => esc(t(r.key, r.params)));
  const vlevel = st === "critical" ? "critical" : reasons.length ? "warning" : "ok";
  const verdict = `<div class="verdict ${vlevel}">${ic(vlevel === "ok" ? "check" : "alert")}<div>${reasons.length ? (reasons.length === 1 ? reasons[0] : `<ul>${reasons.map((r) => `<li>${r}</li>`).join("")}</ul>`) : t("h.all_good")}</div></div>`
    + (notes.length ? `<div class="verdict-notes">${notes.map((n) => `<div>${ic("info")}<span>${n}</span></div>`).join("")}</div>` : "");
  // Nøgletal
  const warr = info.warranty_years && d.power_on_hours ? Math.min(100, (100 * d.power_on_hours) / (info.warranty_years * 8766)) : null;
  const tiles = [
    stat(t("h.temp"), fmtTemp(d.temp), d.temp_lifetime_max ? `max ${fmtTemp(d.temp_lifetime_max)}` : (d.farm?.max_temp ? `max ${fmtTemp(d.farm.max_temp)}` : "")),
    stat(t("h.poh"), `${fmtNum(d.power_on_hours, 0)} <small>${t("u.h")}</small>`, d.power_on_hours !== undefined ? `${fmtNum(d.power_on_hours / 8766, 1)} ${t("u.y")}` : ""),
    stat(t("h.written"), fmtBytes(d.bytes_written), d.workload_tb_year !== undefined ? `${fmtNum(d.workload_tb_year, 0)}${info.workload_tb_year ? ` / ${info.workload_tb_year}` : ""} TB/${t("u.y")}` : ""),
    nvh ? stat(t("h.nvme_used"), fmtPct(nvh.percentage_used, 0), nvmeLife(nvh, d.power_on_hours) || `${t("h.nvme_spare")} ${fmtPct(nvh.available_spare, 0)}`)
      : warr !== null ? stat(t("h.warranty_used"), fmtPct(warr, 0), `${info.warranty_years} ${t("u.y")} ${t("h.warranty").toLowerCase()}`) : null,
  ].filter(Boolean).join("");
  // Fejltællere: en linje pr. tæller, der ikke er 0, med udvikling; resten samlet i én chip.
  const ctrs = Object.entries(d.counters || {}).filter(([k]) => k !== "percentage_used");
  const growth = d.counter_growth || {};
  const shown = ctrs.filter(([k, v]) => v || growth[k]).sort(([a], [b]) => (isRising(growth[b]) - isRising(growth[a])));
  const rest = ctrs.length - shown.length;
  const ctrHtml = !ctrs.length ? "" : `${shown.length ? `<div class="ctr-rows">${shown.map(([k, v]) => ctrRow(k, v, growth[k])).join("")}</div>` : ""}
    <div class="chips">${shown.length ? (rest ? `<span class="ctr">${t("h.rest_zero", { n: rest })}</span>` : "")
      : `<span class="ctr good">${ic("check")} ${ctrs.length === 1 ? `${esc(t("ctr." + ctrs[0][0]))}: 0` : t("h.all_zero", { n: ctrs.length })}</span>`}</div>`;
  const progress = tst.running ? `<div><div class="muted small" style="margin-bottom:5px">${t("h.test_running", { pct: tst.progress ?? 0 })}</div><div class="progress"><span style="width:${tst.progress || 2}%"></span></div></div>` : "";
  return `<div class="card disk-card ${vlevel === "ok" ? "" : vlevel}" id="hc-${esc(d.dev)}">
    <div class="disk-head"><div class="ico">${ic(d.nvme ? "nvme" : "hdd")}</div>
      <div style="min-width:0"><div class="name">${esc(d.dev)} <span class="tag">${d.nvme ? "NVMe" : d.rpm ? "HDD" : "SSD"} · ${fmtBytes(d.capacity, 0)}</span><span class="tag">${esc(role.label)}</span></div>
        <div class="model">${esc(d.model || "")}${info.family || d.family ? ` · ${esc(info.family || d.family)}` : ""}</div></div>
      <div class="right">${pill(st, t("st." + st), "lg")}${d.standby ? `<div class="faint" style="font-size:11px;margin-top:4px">${t("h.standby_note")}</div>` : ""}</div></div>
    ${verdict}
    ${tiles ? `<div class="stat-row">${tiles}</div>` : ""}
    ${ctrHtml}
    ${progress}
    <div class="disk-actions">
      ${!kinds.length && !d.error ? `<span class="faint small">${t("h.no_selftest")}</span>` : ""}
      ${kinds.map((k) => `<button class="btn sm" data-act="test" data-kind="${k}" data-dev="${esc(d.dev)}" ${tst.running ? "disabled" : ""}>${ic("play")}${t("h.run_" + k)}</button>`).join("")}
      ${tst.running ? `<button class="btn sm danger" data-act="abort" data-dev="${esc(d.dev)}">${t("h.abort")}</button>` : ""}
      <button class="btn sm" data-act="refresh" data-dev="${esc(d.dev)}" title="${esc(t("h.refresh_help"))}">${ic("refresh")}${t("h.refresh")}</button>
      <button class="btn sm" data-act="more" data-dev="${esc(d.dev)}">${t("h.more")}</button>
      <span class="faint">${t("h.read_at")} ${fmtTime(d.t)}</span>
    </div></div>`;
}

/** Steg tælleren inden for de seneste 30 dage? */
const isRising = (g) => !!(g && ((g.d1 || 0) > 0 || (g.d7 || 0) > 0 || (g.d30 || 0) > 0));

/** Lille trappegraf over en tællers værdi (punkter [ts, værdi]). */
function stepSpark(pts, cls = "") {
  const W = 72, H = 18;
  if (!pts || pts.length < 2) return `<svg class="cspark ${cls}" viewBox="0 0 ${W} ${H}"><line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}"/></svg>`;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0] || t0 + 1;
  const lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  const x = (ts) => ((ts - t0) / (t1 - t0 || 1)) * (W - 2) + 1;
  const y = (v) => (hi === lo ? H / 2 : H - 2 - ((v - lo) / (hi - lo)) * (H - 4));
  let path = `M${x(pts[0][0]).toFixed(1)},${y(pts[0][1]).toFixed(1)}`;
  for (let i = 1; i < pts.length; i++) path += `H${x(pts[i][0]).toFixed(1)}V${y(pts[i][1]).toFixed(1)}`;
  return `<svg class="cspark ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path d="${path}"/></svg>`;
}

/** Tekst om, hvor hurtigt en tæller stiger. */
function growthText(g) {
  if (!g || !g.since) return t("cg.new");
  const span = Date.now() / 1000 - g.since;
  if (!isRising(g)) {
    if (g.changed) return t("cg.changed", { when: fmtSince(g.changed) });
    return span >= 29.5 * 86400 ? t("cg.flat_30") : t("cg.flat", { dur: fmtDur(span) });
  }
  const [days, n] = g.d1 > 0 ? [1, g.d1] : g.d7 > 0 ? [7, g.d7] : [30, g.d30];
  const win = span < days * 86400 ? fmtDur(span) : t("cg.w" + days);
  const perDay = n / Math.max(1, Math.min(days, span / 86400));
  return [t("cg.up", { n: fmtNum(n, 0), win }), days > 1 && n > 1 ? t("cg.rate", { n: fmtNum(perDay, perDay < 10 ? 1 : 0) }) : "",
    g.changed ? t("cg.last", { when: fmtSince(g.changed) }) : ""].filter(Boolean).join(" · ");
}

function ctrRow(k, v, g) {
  const up = isRising(g);
  return `<div class="ctr-row ${up ? "up" : ""}">${stepSpark(g?.series, up ? "up" : "")}<b>${fmtNum(v, 0)}</b><span class="nm">${esc(t("ctr." + k))}</span><span class="gr">${esc(growthText(g))}</span></div>`;
}

/** Indholdet af diskens detaljevindue. */
function diskDetails(d, trend) {
  if (!d) return `<div class="empty">${t("h.loading")}</div>`;
  const info = d.info || {};
  const role = diskRole(d.dev);
  const nvh = d.nvme_health;
  {
    const rows = [
      [t("h.serial"), `<span class="mono">${esc(d.serial || "–")}</span>`], [t("h.firmware"), esc(d.firmware || "–")], [t("h.capacity"), fmtBytes(d.capacity)],
      d.rpm ? [t("h.rpm"), fmtNum(d.rpm, 0)] : null, [t("h.family"), esc(info.family || d.family || "–") + (info.smr ? " · SMR" : "")],
      [t("h.pool"), role.kind === "pool" ? `${esc(role.pool)} · ${esc(role.label)}` : `<span class="${role.kind === "free" ? "warn-t" : ""}">${esc(role.label)}</span>`],
      [t("h.cycles"), fmtNum(d.power_cycles, 0)], d.load_cycles !== undefined ? [t("h.load_cycles"), `${fmtNum(d.load_cycles, 0)} / 600.000`] : null,
      [t("h.read"), fmtBytes(d.bytes_read)], d.interface_speed ? [t("h.link"), esc(d.interface_speed)] : null,
      info.warranty_years ? [t("h.warranty"), `${info.warranty_years} ${t("u.y")}`] : null,
    ];
    if (nvh) rows.push([t("h.nvme_media"), fmtNum(nvh.media_errors, 0)], [t("h.nvme_unsafe"), fmtNum(nvh.unsafe_shutdowns, 0)], [t("h.nvme_errlog"), fmtNum(nvh.error_log_entries, 0)]);
    const F = d.farm || {};
    const farm = d.farm ? kv([
      F.power_on_hours !== null && F.power_on_hours !== undefined ? [t("farm.poh"), fmtHours(F.power_on_hours)] : null,
      [t("farm.head_hours"), fmtHours(F.head_flight_hours)],
      [t("farm.written"), fmtBytes(F.bytes_written)], [t("farm.read"), fmtBytes(F.bytes_read)],
      [t("farm.temps"), `${fmtTemp(F.min_temp)} – ${fmtTemp(F.max_temp)}${F.temp_limit ? ` <span class="faint">(${t("farm.limit")} ${fmtTemp(F.temp_limit)})</span>` : ""}`],
      F.over_temp_time !== null && F.over_temp_time !== undefined ? [t("farm.over_temp"), fmtNum(F.over_temp_time, 0)] : null,
      [t("farm.realloc"), fmtNum(F.reallocated_sectors, 0)], [t("farm.candidates"), fmtNum(F.realloc_candidates, 0)],
      [t("farm.unrecoverable"), fmtNum(F.unrecoverable, 0)], [t("farm.recovery"), fmtNum(F.read_recovery, 0)],
      F.shock_events !== null && F.shock_events !== undefined ? [t("farm.shock"), fmtNum(F.shock_events, 0)] : null,
      [t("farm.fields"), fmtNum(F.fields, 0)]], "cols") : "";
    const attrs = (d.attrs || []).map((a) => `<tr class="${a.thresh && a.value <= a.thresh ? "crit-t" : ""}"><td class="num">${a.id}</td><td>${esc(a.name)}</td><td class="num">${a.value}</td><td class="num">${a.worst}</td><td class="num">${a.thresh}</td>
      <td class="num">${fmtNum(a.counter, 0)}${a.extra?.ops !== undefined ? ` <span class="faint">/ ${fmtCount(a.extra.ops)} ops</span>` : ""}</td><td class="mono faint">${esc(a.raw_string)}</td><td class="dim">${a.prefailure ? "pre-fail" : ""}</td></tr>`).join("");
    const log = (d.selftest_log || []).map((e) => `<tr><td>${esc(e.type)}</td><td>${e.passed ? pill("ok", e.result) : pill(e.passed === false ? "critical" : "info", e.result)}</td><td class="num">${fmtNum(e.hours, 0)}</td><td class="num">${e.lba ?? ""}</td></tr>`).join("");
    const tr = trend && trend.length ? trendTable(trend, d.counter_growth || {}) : `<div class="empty">${t("h.trend_wait")}</div>`;
    return `<div class="sub-title">${t("h.identity")}</div>${kv(rows, "cols")}
      ${d.farm ? `<div class="sub-title">${t("h.farm")}</div>${farm}` : ""}
      <div class="sub-title">${t("h.trend")}</div>${tr}
      ${attrs ? `<div class="sub-title">${t("h.attrs")}</div><div class="table-wrap" style="max-height:340px"><table class="t"><thead><tr><th class="num">ID</th><th>${t("l.name")}</th><th class="num">${t("h.value")}</th><th class="num">${t("h.worst")}</th><th class="num">${t("h.thresh")}</th><th class="num">${t("h.counter")}</th><th>Raw</th><th></th></tr></thead><tbody>${attrs}</tbody></table></div>` : ""}
      <div class="sub-title">${t("h.selftest_log")}</div>${log ? `<table class="t"><thead><tr><th>${t("h.kind")}</th><th>${t("h.result")}</th><th class="num">${t("h.at_hours")}</th><th class="num">LBA</th></tr></thead><tbody>${log}</tbody></table>` : `<div class="empty">${t("h.no_tests")}</div>`}
      <div style="margin-top:14px" class="small"><a href="/api/disks/${esc(d.dev)}/raw" target="_blank" rel="noopener">${t("h.raw")}</a></div>`;
  }
}

function trendTable(h, growth = {}) {
  const last = h[h.length - 1][1];
  const at = (days) => { const ts = Date.now() / 1000 - days * 86400; return h.find(([x]) => x >= ts)?.[1]; };
  const keys = Object.keys(last.counters || {}).filter((k) => k !== "percentage_used");
  const cols = [1, 7, 30, 365];
  // Sidst ændret: første måling med den nuværende værdi (hele den hentede historik).
  const changed = (k) => {
    for (let i = h.length - 1; i > 0; i--) if (h[i][1].counters?.[k] !== h[i - 1][1].counters?.[k]) return h[i][0];
    return null;
  };
  const rows = keys.map((k) => {
    const pts = h.filter(([, x]) => x.counters?.[k] !== undefined).map(([ts, x]) => [ts, x.counters[k]]);
    const up = isRising(growth[k]);
    const ch = changed(k);
    return `<tr><td>${esc(t("ctr." + k))}</td><td>${stepSpark(pts, up ? "up" : "")}</td><td class="num">${fmtNum(last.counters[k], 0)}</td>${cols.map((c) => {
      const o = at(c)?.counters?.[k];
      const dlt = o === undefined ? null : last.counters[k] - o;
      return `<td class="num ${dlt > 0 ? "warn-t" : "faint"}">${dlt === null ? "–" : (dlt > 0 ? "+" : "") + fmtNum(dlt, 0)}</td>`;
    }).join("")}<td class="${ch ? "" : "faint"}">${ch ? fmtSince(ch) : t("cg.never", { dur: fmtDur(Date.now() / 1000 - h[0][0]) })}</td></tr>`;
  }).join("");
  const temps = h.map(([, x]) => x.temp).filter((x) => x !== null && x !== undefined);
  return `<table class="t"><thead><tr><th>${t("h.counter")}</th><th>${t("h.course")}</th><th class="num">${t("h.now")}</th>${cols.map((c) => `<th class="num">Δ ${c} ${t("u.d")}</th>`).join("")}<th>${t("h.last_change")}</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="help">${t("h.trend_help")}</div>
    ${temps.length ? `<div class="help">${t("h.temp_range", { min: Math.min(...temps), max: Math.max(...temps), n: h.length })}</div>` : ""}`;
}

function eventsHtml(ev) {
  if (!ev.length) return `<div class="empty" style="padding:14px 18px">${t("ev.none")}</div>`;
  return `<table class="t"><tbody>${ev.map((e) => `<tr><td style="width:1%;vertical-align:top" class="dim">${fmtTime(e.ts)}</td><td style="width:1%;vertical-align:top">${pill(e.level, t("lvl." + e.level))}</td>
    <td style="white-space:normal"><b style="font-weight:600">${esc(e.subject || "")}</b> · ${esc(t(e.key, e.params))}${
    e.params?.reasons?.length ? `<div class="faint small">${e.params.reasons.map((r) => esc(t(r.key, r.params))).join(" · ")}</div>` : ""}</td></tr>`).join("")}</tbody></table>`;
}

/** Detaljevindue over siden. render() kaldes igen ved hver opdatering, så tallene er live. */
const PANEL = { key: null, render: null, charts: [], range: "24h", timer: null };
/** opts.static: HTML, der kun sættes én gang (fx grafer); opts.mount() kaldes, når vinduet er åbent. */
function openPanel(key, title, sub, render, opts = {}) {
  panelChartsClear();
  PANEL.key = key; PANEL.render = render;
  const dlg = $("#panel");
  $("#panel-title").innerHTML = title; $("#panel-sub").innerHTML = sub || "";
  $("#panel-close").innerHTML = ic("close"); $("#panel-close").title = t("b.close");
  $("#panel-static").innerHTML = opts.static || "";
  $("#panel-dyn")._h = null;
  refreshPanel();
  if (!dlg.open) dlg.showModal();
  $("#panel-body").scrollTop = 0;
  opts.mount?.();
}
function refreshPanel(prefix) {
  if (!$("#panel").open || !PANEL.render || (prefix && !PANEL.key?.startsWith(prefix))) return;
  set("panel-dyn", PANEL.render());
}
function panelChartsClear() {
  for (const c of PANEL.charts) c.destroy();
  PANEL.charts = [];
  stopEvery(PANEL.timer); PANEL.timer = null;
}
function panelChart(id, series, opts) {
  const c = new Chart(document.getElementById(id), series, { ...opts, own: true, range: PANEL.range });
  PANEL.charts.push(c);
  return c;
}
const rangeSeg = (id, cur) => `<div class="seg sm" id="${id}" role="group">${["10m", "1h", "24h", "7d"].map((r) => `<button data-r="${r}" class="${cur === r ? "on" : ""}">${t("range." + r)}</button>`).join("")}</div>`;

/** Historik for én app i app-vinduet, med egen periode (standard 24 t: "hvem holdt disken travl i nat?"). */
function appHistoryStatic() {
  return `<div class="panel-hist-h"><div class="sub-title" style="margin:0">${t("a.history")}</div>${rangeSeg("pa-range", PANEL.range)}</div>
    <div class="grid two panel-charts">
      <div><div class="mini-h">CPU</div><div id="pa-cpu"></div></div><div><div class="mini-h">RAM</div><div id="pa-mem"></div></div>
      <div><div class="mini-h">${t("l.diskio")}</div><div id="pa-io"></div></div><div><div class="mini-h">${t("c.network")}</div><div id="pa-net"></div></div>
    </div>`;
}
function mountAppHistory(a) {
  panelChartsClear();
  panelChart("pa-cpu", [{ key: `app.${a}.cpu`, label: "CPU", color: C.cpu }], { fmt: "pct" });
  panelChart("pa-mem", [{ key: `app.${a}.mem`, label: "RAM", color: C.mem }], { fmt: "bytes" });
  panelChart("pa-io", [{ key: `app.${a}.read`, label: t("l.read"), color: C.read }, { key: `app.${a}.write`, label: t("l.write"), color: C.write }], { fmt: "rate" });
  panelChart("pa-net", [{ key: `app.${a}.rx`, label: t("l.rx"), color: C.rx }, { key: `app.${a}.tx`, label: t("l.tx"), color: C.tx }], { fmt: "rate" });
  const load = () => loadHistoryFor(PANEL.charts, PANEL.range).catch(() => {});
  load();
  if (PANEL.range !== "10m") PANEL.timer = every(load, 60000);
  $("#pa-range").onclick = (e) => {
    const b = e.target.closest("button[data-r]");
    if (!b) return;
    PANEL.range = b.dataset.r;
    panelChartsClear();
    $("#panel-static").innerHTML = appHistoryStatic();
    mountAppHistory(a);
  };
}

/** Advarselslog: hvornår, hvor længe og hvad der ellers skete. */
async function loadInsightLog() {
  try { S.ilog = await api("/api/insight_log?days=30"); } catch { /* */ }
  refreshPanel("ins");
  if (S.tab === "system") set("sy-ilog", insightLogHtml(S.ilog || []));
}
function insightLogHtml(rows) {
  if (!rows.length) return `<div class="empty" style="padding:12px 4px">${t("il.none")}</div>`;
  return `<table class="t fixed"><thead><tr><th style="width:150px">${t("il.start")}</th><th style="width:110px">${t("il.duration")}</th><th style="width:104px"></th><th>${t("il.what")}</th></tr></thead><tbody>${rows.map((r) => {
    const ctx = r.context || {};
    const parts = [ctx.cpu ? `${appName(ctx.cpu[0])} ${fmtPct(ctx.cpu[1], 0)} CPU` : "", ctx.io ? `${appName(ctx.io[0])} ${fmtRate(ctx.io[1])} disk` : "",
      ctx.mem ? `${appName(ctx.mem[0])} ${fmtIBytes(ctx.mem[1])} RAM` : ""].filter(Boolean);
    return `<tr><td class="dim" style="vertical-align:top">${fmtTime(r.start)}</td>
      <td style="vertical-align:top">${r.end ? fmtDur(Math.max(60, Math.round((r.end - r.start) / 60) * 60)).replace(/ 0 \S+$/, "") : pill("info", t("il.active"))}</td>
      <td style="vertical-align:top">${pill(r.level, t("lvl." + r.level))}</td>
      <td style="white-space:normal">${esc(t(r.key, r.params))}${parts.length ? `<div class="faint small">${t("il.ctx")} ${esc(parts.join(" · "))}</div>` : ""}</td></tr>`;
  }).join("")}</tbody></table>`;
}

/** Fyldning af en pool til ZFS-fanen. */
function poolForecastStat(fc) {
  if (!fc) return "";
  if (fc.d100 !== undefined && fc.d100 !== null) {
    const col = fc.d100 < 90 ? "crit-t" : fc.d100 < 365 ? "warn-t" : "";
    return stat(t("f.title"), `<span class="${col}">${esc(fmtDays(fc.d100))}</span>`, `${t("f.per_day", { v: fmtBytes(fc.per_day) })}${fc.d80 ? ` · ${t("f.d80", { d: fmtDays(fc.d80) })}` : ""}`);
  }
  if (fc.growing === false) return stat(t("f.title"), esc(t("f.not_growing")), fc.per_day !== undefined ? t("f.per_day", { v: fmtBytes(fc.per_day) }) : "");
  return stat(t("f.title"), "–", esc(t("f.wait", { n: 7 - (fc.days || 0) })));
}
/** NVMe: forventet levetid ud fra slid indtil nu (lineært). */
function nvmeLife(nvh, poh) {
  const used = nvh?.percentage_used;
  if (!used || !poh || poh < 1000) return "";
  const years = ((100 - used) / used) * (poh / 8766);
  return years > 0 ? t("h.life_left", { y: fmtNum(years, years < 10 ? 1 : 0) }) : "";
}
function closePanel() { const d = $("#panel"); if (d.open) d.close(); }
function initPanel() {
  const d = $("#panel");
  $("#panel-close").onclick = closePanel;
  d.addEventListener("click", (e) => { if (e.target === d) closePanel(); }); // klik på baggrunden
  d.addEventListener("close", () => { PANEL.key = null; PANEL.render = null; panelChartsClear(); });
}

async function confirmDlg(title, text) {
  const dlg = $("#dialog");
  $("#dialog-form").innerHTML = `<h2>${esc(title)}</h2><p class="muted">${esc(text)}</p><div class="actions"><button class="btn" value="no">${t("b.cancel")}</button><button class="btn primary" value="yes">${t("b.ok")}</button></div>`;
  dlg.showModal();
  return new Promise((res) => dlg.addEventListener("close", () => res(dlg.returnValue === "yes"), { once: true }));
}

async function loadDisks() {
  try { S.disks = await api("/api/disks"); } catch { /* */ }
}

const KIND_ORDER = ["physical", "vpn", "bridge", "virtual"];
TABS.network = {
  render() {
    const all = Object.entries(S.sample?.net || {}).filter(([n, v]) => v.kind !== "veth" && !hiddenIface(n))
      .sort((a, b) => KIND_ORDER.indexOf(a[1].kind) - KIND_ORDER.indexOf(b[1].kind));
    // Aktive interfaces får en graf; resten samles i en lille tabel.
    const active = ([, v]) => v.state === "up" || (v.rx_total || 0) + (v.tx_total || 0) > 1e6;
    this.names = all.filter(active).map(([n]) => n);
    this.others = all.filter((x) => !active(x)).map(([n]) => n);
    return `<div class="grid two">${this.names.map((n) => card(n, `<div id="n-${cssId(n)}-c"></div><div class="stat-row" id="n-${cssId(n)}-s" style="margin-top:12px"></div>`, "", `<span id="n-${cssId(n)}-h"></span>`, "network")).join("")}</div>
      ${this.others.length ? card(t("n.other_ifaces"), `<div id="n-others"></div>`, "flush") : ""}
      <div class="grid two">
        ${card(t("c.tcp"), `<div id="n-tcp"></div><div class="stat-row" id="n-tcp-s" style="margin-top:12px"></div>`, "", "", "link")}
        ${card(t("c.smb"), `<div id="n-smb"></div>`, "", "", "users")}
      </div>`;
  },
  mount() {
    for (const n of this.names) chartIn(`n-${cssId(n)}-c`, [{ key: `net.${n}.rx`, label: t("l.rx"), color: C.rx }, { key: `net.${n}.tx`, label: t("l.tx"), color: C.tx }], { fmt: "rate" });
    chartIn("n-tcp", [{ key: "tcp.estab", label: t("n.estab"), color: C.cpu }, { key: "tcp.retrans", label: t("n.retrans"), color: C.crit }], { fmt: "num" });
  },
  update(s) {
    const speed = (v) => (v.speed ? (v.speed >= 1000 ? fmtNum(v.speed / 1000, 1) + " Gbit/s" : v.speed + " Mbit/s") : "");
    for (const n of this.names || []) {
      const v = s.net[n];
      if (!v) continue;
      set(`n-${cssId(n)}-h`, `<span class="tag">${t("n.kind." + v.kind)}</span>${speed(v) ? `<span class="tag">${speed(v)}</span>` : ""}${v.state === "up" ? pill("ok", "up") : pill("unknown", v.state || "?")}`);
      const util = v.speed ? Math.max(v.rx || 0, v.tx || 0) * 8 / (v.speed * 1e6) * 100 : null;
      set(`n-${cssId(n)}-s`, [stat(t("l.rx"), fmtRate(v.rx), `${fmtNum(v.rxp, 0)} pkt/s`), stat(t("l.tx"), fmtRate(v.tx), `${fmtNum(v.txp, 0)} pkt/s`),
        util !== null ? stat(t("n.util"), fmtPct(util), "") : null, stat(t("n.total"), `↓ ${fmtBytes(v.rx_total)}`, `↑ ${fmtBytes(v.tx_total)}`),
        stat(t("n.errors"), `${fmtNum(v.errors, 0)} / ${fmtNum(v.drops, 0)}`, `MTU ${v.mtu ?? "–"}`)].filter(Boolean).join(""));
    }
    if (this.others?.length) set("n-others", `<table class="t"><thead><tr><th>${t("l.name")}</th><th>${t("sy.type")}</th><th>${t("n.state")}</th><th class="num">${t("n.total")}</th><th class="num">${t("n.errors")}</th><th class="num">MTU</th></tr></thead><tbody>${this.others.map((n) => {
      const v = s.net[n] || {};
      return `<tr><td>${esc(n)}</td><td class="dim">${t("n.kind." + v.kind)}</td><td>${pill("unknown", v.state || "?")}</td><td class="num">↓ ${fmtBytes(v.rx_total)} · ↑ ${fmtBytes(v.tx_total)}</td><td class="num">${fmtNum(v.errors, 0)} / ${fmtNum(v.drops, 0)}</td><td class="num dim">${v.mtu ?? "–"}</td></tr>`;
    }).join("")}</tbody></table>`);
    const tc = s.tcp || {};
    set("n-tcp-s", [stat(t("n.estab"), fmtNum(tc.estab, 0)), stat(t("n.retrans"), `${fmtNum(tc.retrans, 1)} /s`, fmtPct(tc.retrans_pct, 2)),
      stat(t("n.opens"), `${fmtNum(tc.active, 1)} / ${fmtNum(tc.passive, 1)}`, "/s")].join(""));
    const smb = S.sys?.smb;
    set("n-smb", smb === null || smb === undefined ? `<div class="empty">${t("na.smb")}</div>` :
      `<table class="t"><thead><tr><th>${t("n.user")}</th><th>${t("n.machine")}</th><th>${t("n.protocol")}</th><th>${t("n.encrypted")}</th></tr></thead><tbody>${(smb.sessions || []).map((x) =>
        `<tr><td>${esc(x.user)}</td><td>${esc(x.machine || x.host)}</td><td>${esc(x.version)}</td><td>${esc(x.encrypted || "–")}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">${t("n.no_sessions")}</td></tr>`}</tbody></table>
      ${(smb.shares || []).length ? `<div class="sub-title">${t("n.shares")}</div><table class="t"><tbody>${smb.shares.map((x) => `<tr><td>${esc(x.share)}</td><td>${esc(x.machine)}</td><td>${esc(x.connected)}</td></tr>`).join("")}</tbody></table>` : ""}
      ${(smb.files || []).length ? `<div class="sub-title">${t("n.open_files")} (${smb.files.length})</div><div class="table-wrap" style="max-height:300px"><table class="t"><tbody>${smb.files.map((x) => `<tr><td class="mono">${esc(x.path)}</td><td>${esc(x.mode || "")}</td></tr>`).join("")}</tbody></table></div>` : ""}`);
  },
};
const cssId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_");

/** Blæsere: omdrejninger. Ingen bjælke, for blæsernes maksimale hastighed kendes ikke. */
function fanName(x) { return x.chip === "n5_ec" ? t("ec." + x.key) : sensorLabel(x); }
function fanMeters(s, details) {
  const fans = (s.sensors || []).filter((x) => x.kind === "fan");
  const rows = fans.map((x) => `<div class="meter"><span class="n" title="${esc(sensorLabel(x))}">${esc(fanName(x))}</span><span></span>
      <span class="x"${x.value > 0 ? "" : ` style="color:${C.warn}"`}>${fmtNum(x.value, 0)} RPM</span></div>`);
  const req = (s.sensors || []).find((x) => x.kind === "pwm" && x.key === "fan_request");
  if (details && req) rows.push(`<div class="meter"><span class="n" title="${esc(t("ec.fan_request.tip"))}">${esc(t("ec.fan_request"))}</span>
      <div class="bar thin"><span style="width:${Math.min(100, req.value)}%;background:${C.slate}"></span></div><span class="x">${fmtNum(req.value, 0)} %</span></div>`);
  if (details && fans.some((x) => x.chip === "n5_ec")) rows.push(`<div class="faint small" style="margin-top:6px">${esc(t("ec.note"))}</div>`);
  return rows.join("");
}

/** Blæserstyring (Minisforum N5): BIOS-automatik, fast hastighed eller kurve pr. kanal. */
const FAN_CH = ["cpu_fan", "ssd_fan", "hdd_fan", "pcie_fan"];
function fanCtlRender(v) {
  const cfg = v.config, min = v.min_pct;
  const opt = (vals, cur, pre) => vals.map((x) => `<option value="${x}"${x === cur ? " selected" : ""}>${esc(t(pre + x))}</option>`).join("");
  const rows = FAN_CH.map((ch) => {
    const c = cfg.channels[ch];
    const curve = c.curve.map((p, i) => `<span class="fc-pt"><input type="number" name="${ch}_t${i}" value="${p[0]}" min="20" max="100" step="1"> °C → <input type="number" name="${ch}_p${i}" value="${p[1]}" min="${min}" max="100" step="1"> %</span>`).join("");
    return `<tr data-ch="${ch}" data-mode="${c.mode}">
      <td><b>${esc(t("ec." + ch))}</b></td>
      <td><select name="${ch}_mode">${opt(["auto", "fixed", "curve"], c.mode, "fc.mode.")}</select></td>
      <td class="fc-set"><span class="fc-auto faint">${esc(t("fc.bios"))}</span>
        <span class="fc-fixed"><input type="number" name="${ch}_fixed" value="${c.fixed}" min="${min}" max="100" step="5"> %</span>
        <span class="fc-curve">${curve}</span></td>
      <td><select name="${ch}_source">${opt(["cpu", "gpu", "nvme", "hdd"], c.source, "fc.src.")}</select></td>
      <td class="fc-st" id="fc-st-${ch}"></td></tr>`;
  }).join("");
  set("se-fanctl", card(t("fc.title"), `<form id="fc-form">
      <div class="fc-warn">${esc(t("fc.warning", { min }))}</div>
      <label class="fc-enable"><input type="checkbox" name="enabled"${cfg.enabled ? " checked" : ""}> ${esc(t("fc.enable"))}</label>
      <div class="table-wrap"><table class="t fc-table"><thead><tr><th>${t("fc.h.fan")}</th><th>${t("fc.h.mode")}</th><th>${t("fc.h.setting")}</th><th>${t("fc.h.source")}</th><th>${t("fc.h.now")}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <div class="hint faint small">${esc(t("fc.hint", { min }))}</div>
      <div style="display:flex;gap:8px;margin-top:10px"><button class="btn primary" type="submit">${t("b.save")}</button><button class="btn" type="button" id="fc-reset">${t("fc.reset")}</button></div>
    </form>`, "", "", "fan"));
  const f = $("#fc-form");
  $$("select[name$=_mode]", f).forEach((sel) => { sel.onchange = () => { sel.closest("tr").dataset.mode = sel.value; }; });
  $("#fc-reset").onclick = () => api("/api/fans").then((nv) => { document.getElementById("se-fanctl")._h = null; fanCtlRender(nv); });
  f.onsubmit = async (e) => {
    e.preventDefault();
    const E = f.elements;
    const body = { enabled: E.enabled.checked, channels: {} };
    for (const ch of FAN_CH) body.channels[ch] = {
      mode: E[ch + "_mode"].value, source: E[ch + "_source"].value, fixed: +E[ch + "_fixed"].value,
      curve: [0, 1, 2, 3].map((i) => [+E[`${ch}_t${i}`].value, +E[`${ch}_p${i}`].value]) };
    const offHint = !body.enabled && Object.values(body.channels).some((c) => c.mode !== "auto");
    try { fanCtlRender(await post("/api/fans", body)); toast(offHint ? t("fc.saved_off") : t("st.saved")); } catch (err) { toast(t("st.error") + ": " + (err.data?.error || err.message)); }
  };
  fanCtlStatus(v);
}
function fanCtlStatus(v) {
  for (const ch of FAN_CH) {
    const el = document.getElementById("fc-st-" + ch);
    if (!el) continue;
    const st = v.state[ch] || {}, c = v.config.channels[ch];
    const tmp = v.temps[c.source];
    const parts = [];
    if (!v.config.enabled && c.mode !== "auto") parts.push(`<span class="warn-t">${esc(t("fc.off_hint"))}</span>`);
    else if (!v.config.enabled || !st.manual) parts.push(esc(t("fc.bios")));
    else parts.push(`<b>${st.pct} %</b>${st.target != null && st.target !== st.pct ? ` → ${st.target} %` : ""}`);
    const rpm = (S.sample?.sensors || []).find((x) => x.chip === "n5_ec" && x.key === ch)?.value ?? v.rpm[ch];
    if (rpm != null) parts.push(`${fmtNum(rpm, 0)} RPM`);
    if (c.mode !== "auto" && v.config.enabled) parts.push(tmp != null ? `${esc(t("fc.src." + c.source))} ${fmtTemp(tmp)}` : c.source === "hdd" && v.hdd_standby ? esc(t("fc.standby")) : "–");
    const why = st.fault ? `<span class="crit-t">${esc(t("fc.fault." + st.fault))}</span>` : st.reason ? `<span class="warn-t">${esc(t("fc.reason." + st.reason))}</span>` : "";
    el.innerHTML = parts.join(" · ") + (why ? `<br>${why}` : "");
  }
}

const TEMP_GROUPS = [["cpu", "cpu"], ["gpu", "gpu"], ["board", "system"], ["ram", "memory"], ["nvme", "nvme"], ["hdd", "hdd"], ["net", "network"], ["other", "sensors"]];
TABS.sensors = {
  render() {
    return `${card(t("c.temp_hist"), `<div id="se-chart" class="tall"></div>`, "", "", "sensors")}
      <div class="temp-groups" id="se-groups" style="margin-top:16px"></div>
      <div class="grid two">
        ${card(t("c.sensors_other"), `<div id="se-other"></div>`, "", "", "bolt")}
        ${card(t("c.fans"), `<div id="se-fans"></div><div id="se-fan-chart" class="se-fan-chart"></div>`, "", "", "fan")}
      </div>
      <div id="se-fanctl" style="margin-top:16px"></div>`;
  },
  mount() {
    // Vigtigste sensor pr. komponent er slået til; resten kan slås til i forklaringen.
    const keyLabel = (x) => x.chip === "k10temp" || x.chip === "coretemp" || (x.chip === "amdgpu" && x.label === "edge") || (x.chip === "nvme" && x.label === "Composite") || x.chip === "spd5118" || x.chip === "smart";
    chartIn("se-chart", () => (S.sample?.sensors || []).filter((x) => x.kind === "temp").map((x) => ({ key: "sensor." + sensorKey(x), label: sensorLabel(x), off: !keyLabel(x) })), { fmt: "temp", size: "tall" });
    this.fanChart = null;
    this.fanHist = false;
    this.fanT = 0;
    api("/api/fans").then((v) => { if (v.supported) fanCtlRender(v); }).catch(() => {});
  },
  update(s) {
    const g = tempGroups(s);
    set("se-groups", TEMP_GROUPS.filter(([k]) => g[k].length).map(([k, icon]) => card(t("se.g." + k), g[k].map((x) => tempMeter(x, true)).join(""), "", "", icon)).join(""));
    const other = (s.sensors || []).filter((x) => x.kind !== "temp" && x.kind !== "fan" && x.kind !== "pwm");
    const f = { in: (v) => fmtNum(v, 3) + " V", power: fmtW, curr: (v) => fmtNum(v, 2) + " A" };
    set("se-other", other.length ? `<table class="t"><tbody>${other.map((x) => `<tr><td>${esc(sensorLabel(x))}</td><td class="dim">${esc(t("se.kind." + x.kind))}</td><td class="num">${(f[x.kind] || fmtNum)(x.value)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">${t("na")}</div>`);
    const hasFans = (s.sensors || []).some((x) => x.kind === "fan");
    set("se-fans", hasFans ? fanMeters(s, true) : `<div class="muted">${t("se.no_fans")}</div>`);
    if (hasFans && !this.fanChart && document.getElementById("se-fan-chart"))
      this.fanChart = chartIn("se-fan-chart", () => (S.sample?.sensors || []).filter((x) => x.kind === "fan").map((x, i) => ({ key: "sensor." + sensorKey(x), label: fanName(x), color: [C.cpu, C.read, C.write, C.violet][i % 4] })), { fmt: "rpm", min: 0 });
    if (this.fanChart && !this.fanHist) { this.fanHist = true; loadHistory().catch(() => {}); }
    if (document.getElementById("fc-form") && Date.now() - this.fanT > 5000) {
      this.fanT = Date.now();
      api("/api/fans").then(fanCtlStatus).catch(() => {});
    }
  },
};

TABS.system = {
  render() {
    return `<div class="grid two">
      ${card(t("c.system"), `<div id="sy-info"></div>`, "", "", "system")}
      ${card(t("c.disks_all"), `<div id="sy-disks"></div>`, "", "", "hdd")}
      ${card(t("c.units"), `<div id="sy-units"></div>`, "", "", "alert")}
      ${card(t("c.ssh"), `<div id="sy-ssh"></div>`, "", "", "users")}
    </div>
    ${card(t("c.insight_log"), `<div id="sy-ilog" class="table-wrap" style="max-height:420px"></div>`, "", esc(t("il.sub", { n: 30 })), "alert")}
    ${card(t("c.kernel"), `<div id="sy-kernel" class="table-wrap" style="max-height:360px"></div>`, "", `<span id="sy-kernel-n"></span>`, "log")}
    <div class="grid two">
      ${card(t("c.zfs_events"), `<div id="sy-zev" class="table-wrap" style="max-height:320px"></div>`, "", "", "zfs")}
      ${card(t("c.events"), `<div id="sy-events" class="table-wrap" style="max-height:320px"></div>`, "", "", "log")}
    </div>`;
  },
  mount() {
    const ev = async () => { try { set("sy-events", eventsHtml(await api("/api/events"))); } catch { /* */ } loadInsightLog(); };
    ev();
    S.timers.push(every(ev, 30000));
  },
  update(s) {
    const si = S.sys || {};
    const os = si.os || {};
    set("sy-info", kv([[t("sy.host"), esc(os.hostname)], ["OS", esc(os.os)], ["umbrelOS", esc(os.umbrel || "–")], [t("sy.kernel"), esc(os.kernel)],
      ["CPU", esc(S.meta.cpu_model)], [t("l.uptime"), fmtDur(s.uptime)], [t("sy.boot"), fmtTime(s.boot)],
      [t("sy.app"), `${si.app?.version ? esc(si.app.version) + " · " : ""}DB ${fmtBytes(si.app?.db_size)} · ${fmtNum(si.app?.metrics, 0)} ${t("sy.metrics")}`]]));
    set("sy-disks", `<div style="overflow-x:auto;margin:0 -18px"><table class="t"><thead><tr><th>${t("l.disk")}</th><th>${t("l.model")}</th><th class="num">${t("h.capacity")}</th><th>${t("sy.type")}</th><th>${t("sy.use")}</th></tr></thead><tbody>${(si.disks || []).map((d) => {
      const r = diskRole(d.name);
      return `<tr><td>${esc(d.name)}</td><td class="dim">${esc(d.model)}</td><td class="num">${fmtBytes(d.size)}</td><td class="dim">${d.rotational ? "HDD" : "SSD"} ${esc(d.tran || "")}</td><td>${r.kind === "free" ? `<span class="warn-t">${esc(r.label)}</span>` : esc(r.label)}</td></tr>`;
    }).join("")}</tbody></table></div>`);
    set("sy-units", (si.failed_units || []).length ? `<table class="t"><tbody>${si.failed_units.map((u) => `<tr><td class="crit-t">${esc(u.unit)}</td><td>${esc(u.desc)}</td></tr>`).join("")}</tbody></table>` : `<div class="verdict">${ic("check")}<div>${t("sy.no_failed")}</div></div>`);
    set("sy-ssh", (si.ssh || []).length ? `<table class="t"><tbody>${si.ssh.map((x) => `<tr><td>${esc(x.user)}</td><td class="dim">${esc(x.tty)}</td><td class="dim">${esc(x.since)}</td><td>${esc(x.from)}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">${t("sy.no_ssh")}</div>`);
    const kl = (si.kernel || []).map((k) => (typeof k === "string" ? { time: "", msg: k, count: 1 } : k));
    set("sy-kernel-n", kl.length ? `${kl.reduce((a, k) => a + k.count, 0)} · ${kl.length} ${t("sy.unique")}` : "");
    set("sy-kernel", kl.length ? `<div class="log">${kl.slice().reverse().map((k) => `<div class="ln"><span class="tm">${esc(k.time)}</span><span>${esc(k.msg)}</span>${k.count > 1 ? `<span class="cnt" title="${esc(t("sy.first_seen"))} ${esc(k.first)}">×${k.count}</span>` : "<span></span>"}</div>`).join("")}</div>`
      : `<div class="verdict">${ic("check")}<div>${t("sy.no_kernel")}</div></div>`);
    set("sy-zev", (si.zfs_events || []).length ? `<table class="t"><tbody>${si.zfs_events.slice().reverse().map((e) => `<tr><td class="dim" style="width:180px">${esc(e.time)}</td><td class="mono">${esc(e.class.replace(/^sysevent\.fs\.zfs\./, ""))}</td></tr>`).join("")}</tbody></table>` : `<div class="empty">${t("sy.no_zev")}</div>`);
  },
};

TABS.settings = {
  render() { return `<div class="card"><form class="form" id="st-form"></form></div>`; },
  async mount() {
    S.settings = await api("/api/settings");
    const s = S.settings, sc = s.schedule;
    const days = [0, 1, 2, 3, 4, 5, 6].map((d) => `<option value="${d}">${t("wd." + d)}</option>`).join("");
    const hours = [...Array(24).keys()].map((h) => `<option value="${h}">${String(h).padStart(2, "0")}:00</option>`).join("");
    const langs = (S.langs || []).map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
    const disks = Object.values(S.disks?.disks || {});
    const f = $("#st-form");
    f.innerHTML = `
      <h4>${t("st.measure")}</h4>
      <label>${t("st.background")}</label><select name="background"><option value="30s">${t("st.bg_30s")}</option><option value="off">${t("st.bg_off")}</option></select>
      <div class="hint">${t("st.bg_hint")}</div>
      <h4>${t("st.schedule")}</h4>
      <label>${t("st.sched_enabled")}</label><input type="checkbox" name="sched_enabled">
      <label>${t("st.short")}</label><div><input type="checkbox" name="short_enabled"> <select name="short_weekday">${days}</select> <select name="short_hour">${hours}</select></div>
      <div class="hint">${t("st.short_hint")}</div>
      <label>${t("st.long")}</label><div><input type="checkbox" name="long_enabled"> ${t("st.first")} <select name="long_weekday">${days}</select> ${t("st.from")} <select name="long_hour">${hours}</select> ${t("st.to")} <select name="long_end">${hours}</select></div>
      <div class="hint">${t("st.long_hint")}</div>
      <label>${t("st.skip_scrub")}</label><input type="checkbox" name="skip_scrub">
      <label>${t("st.exclude")}</label><div>${disks.map((d) => `<label style="display:inline-flex;gap:4px;margin-right:12px"><input type="checkbox" name="ex" value="${esc(d.serial || d.dev)}"> ${esc(d.dev)}</label>`).join("") || "–"}</div>
      <h4>${t("st.notify")}</h4>
      <label>${t("st.webhook")}</label><input type="url" name="webhook_url" placeholder="https://ntfy.sh/mit-emne">
      <div class="hint">${t("st.webhook_hint")}</div>
      <label>${t("st.format")}</label><select name="webhook_format"><option value="ntfy">ntfy</option><option value="json">JSON (Home Assistant, Homey …)</option></select>
      <label>${t("st.min_level")}</label><select name="webhook_min_level"><option value="info">${t("lvl.info")}</option><option value="warning">${t("lvl.warning")}</option><option value="critical">${t("lvl.critical")}</option></select>
      <label>${t("st.notify_lang")}</label><select name="notify_lang">${langs}</select>
      <h4>${t("st.other")}</h4>
      <label>${t("st.price")}</label><div><input type="number" step="0.01" min="0" name="price_kwh" style="width:100px"> <input type="text" name="currency" style="width:70px"> / kWh</div>
      <label>${t("st.hidden_ifaces")}</label><input type="text" name="hidden_ifaces">
      <div class="hint">${t("st.hidden_hint")}</div>
      <div></div><div style="display:flex;gap:8px;margin-top:6px"><button class="btn primary" type="submit">${t("b.save")}</button><button class="btn" type="button" id="st-test">${t("st.test_webhook")}</button></div>`;
    const E = f.elements;
    E.sched_enabled.checked = sc.enabled; E.short_enabled.checked = sc.short.enabled; E.short_weekday.value = sc.short.weekday; E.short_hour.value = sc.short.hour;
    E.long_enabled.checked = sc.long.enabled; E.long_weekday.value = sc.long.weekday; E.long_hour.value = sc.long.hour; E.long_end.value = sc.long.window_end;
    E.skip_scrub.checked = sc.skip_during_scrub;
    $$('input[name="ex"]', f).forEach((x) => { x.checked = (sc.exclude || []).includes(x.value); });
    E.webhook_url.value = s.webhook_url || ""; E.webhook_format.value = s.webhook_format; E.webhook_min_level.value = s.webhook_min_level; E.notify_lang.value = s.notify_lang || "da";
    E.background.value = s.background || "30s";
    E.price_kwh.value = s.price_kwh; E.currency.value = s.currency; E.hidden_ifaces.value = (s.hidden_ifaces || []).join(", ");
    const collect = () => ({
      schedule: {
        enabled: E.sched_enabled.checked, skip_during_scrub: E.skip_scrub.checked,
        short: { enabled: E.short_enabled.checked, weekday: +E.short_weekday.value, hour: +E.short_hour.value },
        long: { enabled: E.long_enabled.checked, weekday: +E.long_weekday.value, hour: +E.long_hour.value, window_end: +E.long_end.value },
        exclude: $$('input[name="ex"]:checked', f).map((x) => x.value),
      },
      webhook_url: E.webhook_url.value.trim(), webhook_format: E.webhook_format.value, webhook_min_level: E.webhook_min_level.value, notify_lang: E.notify_lang.value,
      price_kwh: parseFloat(E.price_kwh.value) || 0, currency: E.currency.value.trim() || "kr.",
      hidden_ifaces: E.hidden_ifaces.value.split(",").map((x) => x.trim()).filter(Boolean),
      background: E.background.value,
    });
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { S.settings = await post("/api/settings", collect()); toast(t("st.saved")); } catch (err) { toast(t("st.error") + ": " + err.message); }
    };
    $("#st-test").onclick = async () => {
      try { await post("/api/settings", collect()); await post("/api/settings/test-webhook"); toast(t("st.test_ok")); } catch (err) { toast(t("st.test_fail") + ": " + (err.data?.error || err.message)); }
    };
  },
  update() {},
};

// --- Navigation (sidebjælke med live-tal) --------------------------------------------------

const NAV = [
  ["nav.monitor", ["overview", "performance", "processes", "apps", "memory"]],
  ["nav.storage", ["zfs", "disks", "health"]],
  ["nav.system", ["network", "sensors", "system"]],
];
// Værdi og sparkline pr. menupunkt, som i Windows' Jobliste.
const NAV_LIVE = {
  performance: { color: C.cpu, max: 100, v: (s) => s.cpu?.busy, f: (v) => fmtPct(v, 0) },
  memory: { color: C.mem, max: 100, v: (s) => memPct(s.mem), f: (v) => fmtPct(v, 0) },
  zfs: { color: C.arc, max: 100, v: (s) => s.arc?.hit_pct, f: (v) => fmtPct(v, 0) },
  disks: { color: C.read, v: (s) => sumBy(s.disks, (d) => (d.read || 0) + (d.write || 0)), f: fmtRate },
  network: { color: C.rx, v: (s) => physNets(s).reduce((a, [, x]) => a + (x.rx || 0) + (x.tx || 0), 0), f: fmtRate },
  sensors: { color: C.temp, max: 100, v: (s) => cpuTemp(s), f: fmtTemp },
};
function navItem(id) {
  const live = NAV_LIVE[id];
  return `<button class="nav ${S.tab === id ? "on" : ""}" data-tab="${id}">${ic(id)}<span class="lbl">${t("tab." + id)}</span><span class="val" id="nv-${id}"></span>
    ${live ? `<canvas class="spark" id="sp-${id}"></canvas>` : ""}</button>`;
}
/** Credits nederst på siden. */
function renderCredits() {
  const ext = (href, icon, label) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${ic(icon)}${esc(label)}</a>`;
  set("credits", [
    `<span><b>NAS Task Manager</b>${S.meta?.version ? ` ${esc(S.meta.version)}` : ""}</span>`,
    `<span>${esc(t("cr.by"))} <b>Bo Sundgaard</b></span>`,
    ext("https://www.uniteapps.dk", "globe", "uniteapps.dk"),
    ext("https://github.com/bosund", "github", "GitHub"),
    ext("https://github.com/bosund/umbrel-app-store/blob/main/bosund-nas-taskmanager/LICENSE", "info", t("cr.license")),
  ].join(`<span class="sep">·</span>`));
}

function renderTabs() {
  $("#tabs").innerHTML = NAV.map(([g, items]) => `<div class="nav-group">${t(g)}</div>${items.map(navItem).join("")}`).join("") +
    `<div class="side-foot">${navItem("settings")}</div>`;
  $("#range").innerHTML = ["10m", "1h", "24h", "7d"].map((r) => `<button data-r="${r}" class="${S.range === r ? "on" : ""}">${t("range." + r)}</button>`).join("");
  $("#page-title").textContent = t("tab." + S.tab);
  $("#page-sub").textContent = t("sub." + S.tab);
  updateNav();
}
function updateNav() {
  const s = S.sample;
  if (!s) return;
  for (const [id, L] of Object.entries(NAV_LIVE)) {
    const v = L.v(s);
    set("nv-" + id, v === null || v === undefined ? "" : L.f(v));
    drawSpark(document.getElementById("sp-" + id), S.sparks[id] || [], L.color, L.max);
  }
  const w = worstDisk();
  const nBad = Object.values(S.disks?.disks || {}).filter((d) => d.status === "warning" || d.status === "critical").length;
  set("nv-health", w === "ok" ? `<span class="badge" style="background:var(--ok);display:inline-block"></span>` : `<span style="color:var(--${w === "critical" ? "crit" : "warn"})">● ${nBad}</span>`);
  set("nv-apps", String((s.apps || []).length));
  const ni = (S.insights || []).filter((i) => i.level !== "info").length;
  set("nv-overview", ni ? `<span style="color:var(--warn)">● ${ni}</span>` : "");
}
function pushSparks(s) {
  for (const [id, L] of Object.entries(NAV_LIVE)) {
    const v = L.v(s);
    const arr = (S.sparks[id] ??= []);
    arr.push(v ?? 0);
    if (arr.length > 60) arr.shift();
  }
}

function show(tab) {
  if (!TABS[tab]) tab = "overview";
  closePanel();
  S.tab = tab;
  for (const c of S.charts) c.destroy();
  S.charts = [];
  S.timers.forEach(stopEvery);
  S.timers = [];
  $("#view").onclick = null;
  renderTabs();
  renderCredits();
  const T = TABS[tab];
  if (!S.sample && tab !== "settings") { $("#view").innerHTML = `<div class="empty">${t("loading")}</div>`; return; }
  $("#view").innerHTML = T.render();
  window.scrollTo(0, 0);
  Promise.resolve(T.mount && T.mount()).then(() => { if (S.sample) T.update(S.sample); loadHistory().catch(() => {}); });
  if (S.range !== "10m") S.timers.push(every(() => loadHistory().catch(() => {}), 60000));
}

function onSample(d) {
  const first = !S.sample;
  S.sample = d.sample; S.insights = d.insights || []; S.flat = d.flat || {};
  if (d.baseline !== undefined) S.baseline = d.baseline || {};
  pushSparks(S.sample);
  const ts = S.sample.t * 1000;
  if (first) { show(S.tab); return; }
  if (S.range === "10m") for (const c of S.charts) c.push(ts, S.flat);
  if (PANEL.range === "10m") for (const c of PANEL.charts) c.push(ts, S.flat);
  try { TABS[S.tab].update(S.sample); } catch (e) { console.error(e); }
  updateNav();
  const os = S.sys?.os || {};
  set("host-line", `${esc(os.hostname || "")} · ${t("l.uptime")} ${fmtDur(S.sample.uptime)}`);
  const crit = S.insights.filter((i) => i.level === "critical");
  const b = $("#banner");
  b.hidden = !crit.length;
  if (crit.length) b.innerHTML = crit.map((i) => `⛔ ${esc(t(i.key, i.params))}`).join("<br>");
}

/** Live-forbindelsen. Den lukkes, når fanen har ligget i baggrunden i et minut, så appen
 * på NAS'en kan gå i hvile; den åbnes igen, når fanen bliver synlig. */
let ES = null, hideTimer = null;
function connect() {
  if (ES) return;
  const es = ES = new EventSource("api/stream");
  es.onmessage = (e) => { $("#live").className = "live on"; $("#live").title = ""; try { onSample(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  es.onerror = () => { $("#live").className = "live"; $("#live").title = t("offline"); };
}
function disconnect() {
  if (!ES) return;
  ES.close(); ES = null;
  $("#live").className = "live"; $("#live").title = t("paused");
}
document.addEventListener("visibilitychange", () => {
  clearTimeout(hideTimer);
  if (document.hidden) {
    hideTimer = setTimeout(disconnect, 60000);
  } else if (!ES) {
    connect();
    loadHistory().catch(() => {}); // fyld hullet i graferne ud fra serverens historik
    if (PANEL.charts.length) loadHistoryFor(PANEL.charts, PANEL.range).catch(() => {});
    for (const fn of RESUME.values()) Promise.resolve().then(fn).catch(() => {}); // de opdateringer, der blev sprunget over
  }
});

async function setLang(code) {
  S.lang = code;
  localStorage.setItem("ntm.lang", code);
  S.dict = await api(`/api/i18n/${code}`);
  document.documentElement.lang = code;
  for (const k in nf) delete nf[k];
}

function renderTheme() {
  const cur = localStorage.getItem("ntm.theme") || "auto";
  $("#theme").innerHTML = ["auto", "dark", "light"].map((m) => `<option value="${m}" ${m === cur ? "selected" : ""}>${esc(t("th." + m))}</option>`).join("");
  $("#theme").title = t("th.title");
}

async function init() {
  applyTheme();
  initPanel();
  S.langs = await api("/api/i18n");
  S.en = await api("/api/i18n/en");
  if (!S.lang) {
    const nav = (navigator.languages || [navigator.language || "en"]).map((l) => l.slice(0, 2));
    S.lang = nav.find((l) => S.langs.some((x) => x.code === l)) || "en";
  }
  await setLang(S.lang);
  $("#lang").innerHTML = S.langs.map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
  $("#lang").value = S.lang;
  $("#lang").onchange = async (e) => { await setLang(e.target.value); renderTheme(); show(S.tab); };
  renderTheme();
  $("#theme").onchange = (e) => { localStorage.setItem("ntm.theme", e.target.value); applyTheme(); show(S.tab); };
  $("#tabs").onclick = (e) => { const b = e.target.closest("button[data-tab]"); if (b) location.hash = b.dataset.tab; };
  $("#range").onclick = (e) => {
    const b = e.target.closest("button[data-r]");
    if (!b) return;
    S.range = b.dataset.r;
    localStorage.setItem("ntm.range", S.range);
    show(S.tab);
  };
  window.addEventListener("hashchange", () => show(location.hash.slice(1)));
  const snap = await api("/api/snapshot");
  S.meta = { cpu_model: snap.cpu_model, ncpu: snap.ncpu, version: snap.version };
  renderCredits();
  const sysLoad = async () => { try { S.sys = await api("/api/system"); } catch { /* */ } };
  await Promise.all([sysLoad(), loadDisks(), api("/api/settings").then((s) => { S.settings = s; })]);
  every(sysLoad, 30000);
  every(async () => { await loadDisks(); updateNav(); }, 60000);
  if (snap.sample) onSample(snap); else show(S.tab);
  connect();
}

init().catch((e) => { $("#view").innerHTML = `<div class="card crit-t">${esc(e.message)}</div>`; });
