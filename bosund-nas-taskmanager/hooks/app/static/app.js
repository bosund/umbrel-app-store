/* NAS Task Manager – brugerflade. Ingen afhængigheder. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const COLORS = ["#5b8cff", "#18c29c", "#f5b041", "#c77dff", "#ff7a59", "#4fd1e8", "#e85d9c", "#a3d65c", "#9aa5ff", "#ffd166"];
const LIVE_SECONDS = 600;

const S = {
  lang: localStorage.getItem("ntm.lang") || "",
  dict: {}, en: {},
  range: localStorage.getItem("ntm.range") || "10m",
  tab: location.hash.slice(1) || "overview",
  sample: null, flat: {}, insights: [], sys: null, disks: null, settings: null,
  charts: [], timers: [], meta: {},
};

// --- i18n og formatering -------------------------------------------------------

function t(key, params) {
  let s = S.dict[key] ?? S.en[key] ?? key;
  if (params) s = s.replace(/\{(\w+)\}/g, (_, k) => fmtParam(k, params[k]));
  return s;
}
function fmtParam(k, v) {
  if (v === null || v === undefined) return "–";
  if (["swapped", "arc", "size", "read", "written"].includes(k)) return fmtBytes(v);
  if (k === "rate") return fmtRate(v);
  if (k === "counter") return t("ctr." + v);
  if (k === "kind") return t("test.kind." + v);
  if (k === "from" || k === "to") return t("st." + v);
  if (k === "origin") return t("test.origin." + v);
  if (k === "reason" && typeof v === "object") return t(v.key, v.params);
  if (k === "passed") return v ? t("test.passed") : t("test.failed");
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
const FMT = { bytes: fmtBytes, rate: fmtRate, pct: fmtPct, temp: fmtTemp, w: fmtW, ms: fmtMs, count: fmtCount, num: (v) => fmtNum(v, 1), mhz: (v) => fmtNum(v, 0) + " MHz" };

// --- API ------------------------------------------------------------------------

async function api(path, opts = {}) {
  const r = await fetch(path, {
    ...opts,
    headers: { "X-NTM": "1", ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) },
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
  /** series: [{key, label, color}] eller fn(flat)->series; opts: fmt, min, max, stacked */
  constructor(el, series, opts = {}) {
    this.el = el; this.opts = opts; this.seriesDef = series; this.data = {};
    this.el.classList.add("chart");
    if (opts.size) this.el.classList.add(opts.size);
    this.canvas = document.createElement("canvas");
    this.el.appendChild(this.canvas);
    if (opts.legend !== false) {
      this.legendEl = document.createElement("div");
      this.legendEl.className = "legend";
      this.el.after(this.legendEl);
    }
    this.canvas.addEventListener("mousemove", (e) => this.hover(e));
    this.canvas.addEventListener("mouseleave", () => { this.hoverX = null; hideTip(); this.draw(); });
    this.ro = new ResizeObserver(() => this.draw());
    this.ro.observe(this.el);
    S.charts.push(this);
  }
  get series() {
    const s = typeof this.seriesDef === "function" ? this.seriesDef(S.flat) : this.seriesDef;
    return s.map((x, i) => ({ color: COLORS[i % COLORS.length], ...x }));
  }
  keys() { return this.series.flatMap((s) => s.deps || [s.key]); }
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
      if (v !== undefined && v !== null) arr.push([ts, v]);
      while (arr.length && arr[0][0] < cutoff) arr.shift();
    }
    this.draw();
  }
  fmt(v) { return (FMT[this.opts.fmt] || FMT.num)(v); }
  draw() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    if (c.width !== w * dpr || c.height !== h * dpr) { c.width = w * dpr; c.height = h * dpr; }
    const g = c.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const series = this.series;
    const now = Date.now();
    const span = { "10m": 600, "1h": 3600, "24h": 86400, "7d": 604800 }[S.range] * 1000;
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
    if (this.opts.max === undefined) vmax = niceMax(Math.max(vmax, floor));
    const padL = 4, padR = 58, padT = 6, padB = 16;
    const W = w - padL - padR, H = h - padT - padB;
    const X = (ts) => padL + ((ts - x0) / (x1 - x0)) * W;
    const Y = (v) => padT + H - ((v - vmin) / (vmax - vmin || 1)) * H;
    // gitter
    g.strokeStyle = "rgba(255,255,255,.06)"; g.lineWidth = 1;
    g.fillStyle = "#5b6478"; g.font = "11px system-ui"; g.textAlign = "left"; g.textBaseline = "middle";
    for (let i = 0; i <= 3; i++) {
      const v = vmin + ((vmax - vmin) * i) / 3, y = Math.round(Y(v)) + 0.5;
      g.beginPath(); g.moveTo(padL, y); g.lineTo(padL + W, y); g.stroke();
      if (this.opts.size !== "small") g.fillText(this.fmt(v), padL + W + 6, y);
    }
    if (this.opts.size !== "small") {
      g.textAlign = "center"; g.textBaseline = "top";
      for (let i = 0; i <= 4; i++) {
        const ts = x0 + (span * i) / 4;
        g.fillText(axisTime(ts, span), Math.min(Math.max(X(ts), 20), padL + W - 20), h - padB + 3);
      }
    }
    // serier
    const base = new Map();
    series.forEach((s) => {
      const pts = (this.data[s.key] || []).filter((p) => p[0] >= x0 - 60000);
      if (!pts.length) return;
      const gapMs = Math.max(span / 120, { "10m": 5000, "1h": 180000, "24h": 180000, "7d": 2700000 }[S.range]);
      g.beginPath();
      let prev = null, first = true;
      const yy = [];
      for (const [ts, v] of pts) {
        const k = Math.round(ts / 1000);
        const b = stacked ? base.get(k) || 0 : 0;
        const val = v + b;
        if (stacked) base.set(k, val);
        const x = X(ts), y = Y(val);
        if (prev && ts - prev > gapMs) first = true;
        if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y);
        yy.push([x, y]);
        prev = ts;
      }
      g.strokeStyle = s.color; g.lineWidth = 1.6; g.lineJoin = "round"; g.stroke();
      if (series.length <= 2 || stacked) {
        g.lineTo(yy[yy.length - 1][0], Y(vmin)); g.lineTo(yy[0][0], Y(vmin)); g.closePath();
        const grad = g.createLinearGradient(0, padT, 0, padT + H);
        grad.addColorStop(0, s.color + (stacked ? "55" : "38")); grad.addColorStop(1, s.color + "05");
        g.fillStyle = grad; g.fill();
      }
    });
    if (this.hoverX !== null && this.hoverX !== undefined) {
      g.strokeStyle = "rgba(255,255,255,.25)"; g.beginPath();
      g.moveTo(this.hoverX + 0.5, padT); g.lineTo(this.hoverX + 0.5, padT + H); g.stroke();
    }
    this.geom = { X, x0, x1, padL, W };
    this.drawLegend(series);
  }
  drawLegend(series) {
    if (!this.legendEl) return;
    const html = series.map((s) => {
      const arr = this.data[s.key] || [];
      const last = arr.length ? arr[arr.length - 1][1] : null;
      return `<span><i style="background:${s.color}"></i>${esc(s.label)}<b>${this.fmt(last)}</b></span>`;
    }).join("");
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
    const rows = this.series.map((s) => {
      const arr = this.data[s.key] || [];
      let best = null, bd = Infinity;
      for (const p of arr) { const d = Math.abs(p[0] - ts); if (d < bd) { bd = d; best = p; } }
      return best && bd < (x1 - x0) / 50 ? `<div class="tt-row"><span><i style="background:${s.color}"></i>${esc(s.label)}</span><b>${this.fmt(best[1])}</b></div>` : "";
    }).join("");
    if (!rows) return hideTip();
    showTip(e.clientX, e.clientY, `<div class="tt-time">${fmtTime(ts / 1000, S.range === "7d" || S.range === "24h")}</div>${rows}`);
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

async function loadHistory() {
  const keys = new Set();
  for (const c of S.charts) for (const k of c.keys()) keys.add(k);
  if (!keys.size) return;
  const list = [...keys];
  const h = {};
  for (let i = 0; i < list.length; i += 120) {
    Object.assign(h, await api(`/api/history?range=${S.range}&metrics=${encodeURIComponent(list.slice(i, i + 120).join(","))}`));
  }
  for (const c of S.charts) c.setHistory(h);
}

// --- Små byggeklodser -----------------------------------------------------------------

const card = (title, body, cls = "", sub = "") => `<div class="card ${cls}"><h3>${esc(title)}${sub ? `<span class="sub">${sub}</span>` : ""}</h3>${body}</div>`;
const kpi = (label, id, extra = "") => `<div class="card kpi"><div class="l">${esc(label)}</div><div class="v" id="${id}">–</div><div class="d" id="${id}-d">${extra}</div></div>`;
const kv = (rows) => `<dl class="kv">${rows.filter(Boolean).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>`;
const pill = (status, label) => `<span class="pill ${esc(status)}">${esc(label ?? t("st." + status))}</span>`;
function bar(parts, total) {
  return `<div class="bar">${parts.map((p) => `<span style="width:${Math.max(0, (100 * (p.v || 0)) / (total || 1))}%;background:${p.c}" title="${esc(p.l)}"></span>`).join("")}</div>
  <div class="stack-legend">${parts.map((p) => `<span><i style="background:${p.c}"></i>${esc(p.l)} ${p.f ?? fmtIBytes(p.v)}</span>`).join("")}</div>`;
}
function set(id, html) { const el = document.getElementById(id); if (el && el._h !== html) { el.innerHTML = html; el._h = html; } }
function chartIn(id, series, opts) { return new Chart(document.getElementById(id), series, opts); }
const levelIcon = { critical: "⛔", warning: "⚠️", info: "ℹ️" };
function insightHtml(list) {
  if (!list || !list.length) return `<div class="ins ok"><span class="ic">✅</span><div>${t("ins.none")}</div></div>`;
  return list.map((i) => {
    const tip = S.dict[i.key + ".tip"] ?? S.en[i.key + ".tip"];
    return `<div class="ins ${i.level}"><span class="ic">${levelIcon[i.level] || "ℹ️"}</span><div>${esc(t(i.key, i.params))}${tip ? `<div class="tip">${esc(t(i.key + ".tip", i.params))}</div>` : ""}</div></div>`;
  }).join("");
}
function physNets(s) {
  return Object.entries(s?.net || {}).filter(([n, v]) => v.kind === "physical" || v.kind === "vpn").filter(([n]) => !hiddenIface(n));
}
function hiddenIface(n) {
  const pats = S.settings?.hidden_ifaces || ["veth*"];
  return pats.some((p) => (p.endsWith("*") ? n.startsWith(p.slice(0, -1)) : n === p));
}
function sumBy(obj, f) { return Object.values(obj || {}).reduce((a, v) => a + (f(v) || 0), 0); }
function cpuTemp(s) {
  const x = (s?.sensors || []).find((x) => x.chip === "k10temp" || x.chip === "coretemp" || x.chip === "cpu_thermal");
  return x ? x.value : null;
}
function diskLabel(dev) {
  const d = (S.sys?.disks || []).find((x) => x.name === dev);
  return d ? `${dev} · ${d.model || ""}` : dev;
}

// --- Faner ----------------------------------------------------------------------------

const TABS = {};

TABS.overview = {
  render() {
    return `
    <div class="grid k">
      ${kpi(t("k.cpu"), "k-cpu")}${kpi(t("k.mem"), "k-mem")}${kpi(t("k.arc"), "k-arc")}${kpi(t("k.l2"), "k-l2")}
      ${kpi(t("k.net"), "k-net")}${kpi(t("k.disk"), "k-disk")}${kpi(t("k.temp"), "k-temp")}${kpi(t("k.power"), "k-power")}
    </div>
    <div class="grid wide" style="margin-top:14px">
      ${card(t("c.insights"), `<div class="insights" id="o-ins"></div>`, "span2")}
      ${card(t("c.cpu"), `<div id="o-cpu"></div>`)}
      ${card(t("c.memory"), `<div id="o-mem"></div>`)}
      ${card(t("c.network"), `<div id="o-net"></div>`)}
      ${card(t("c.diskio"), `<div id="o-disk"></div>`)}
      ${card(t("c.cache_hit"), `<div id="o-arc"></div>`)}
      ${card(t("c.top_apps"), `<div id="o-apps"></div>`)}
      ${card(t("c.temps"), `<div class="chips" id="o-temps"></div>`, "span2")}
    </div>`;
  },
  mount() {
    chartIn("o-cpu", [{ key: "cpu.busy", label: t("l.busy") }, { key: "cpu.iowait", label: t("l.iowait") }], { fmt: "pct", max: 100 });
    chartIn("o-mem", [{ key: "mem.used", label: t("l.apps_os") }, { key: "mem.arc", label: "ZFS ARC" }, { key: "mem.cached", label: t("l.cache") }], { fmt: "bytes", stacked: true });
    const netDeps = (k) => physNets(S.sample).map(([n]) => `net.${n}.${k}`);
    const diskDeps = (k) => Object.keys(S.sample?.disks || {}).map((n) => `disk.${n}.${k}`);
    chartIn("o-net", () => [
      { key: "x.net.rx", label: t("l.rx"), value: (f) => sumNet(f, "rx"), deps: netDeps("rx") },
      { key: "x.net.tx", label: t("l.tx"), value: (f) => sumNet(f, "tx"), deps: netDeps("tx") }], { fmt: "rate" });
    chartIn("o-disk", () => [
      { key: "x.disk.read", label: t("l.read"), value: (f) => sumDisk(f, "read"), deps: diskDeps("read") },
      { key: "x.disk.write", label: t("l.write"), value: (f) => sumDisk(f, "write"), deps: diskDeps("write") }], { fmt: "rate" });
    chartIn("o-arc", [{ key: "arc.hit_pct", label: "ARC" }, { key: "l2.hit_pct", label: "L2ARC" }, { key: "prefetch.hit_pct", label: t("l.prefetch") }], { fmt: "pct", max: 100 });
  },
  update(s) {
    const c = s.cpu || {};
    set("k-cpu", `${fmtNum(c.busy, 0)}<small>%</small>`);
    set("k-cpu-d", `${t("l.load")} ${s.load?.map((x) => fmtNum(x, 2)).join(" · ")}`);
    const m = s.mem || {};
    set("k-mem", `${fmtNum((100 * (m.total - m.available)) / m.total, 0)}<small>%</small>`);
    set("k-mem-d", `${fmtIBytes(m.used)} + ARC ${fmtIBytes(m.arc)} / ${fmtIBytes(m.total)}`);
    set("k-arc", s.arc ? `${fmtNum(s.arc.hit_total_pct, 1)}<small>%</small>` : "–");
    set("k-arc-d", s.arc ? `${t("l.now")} ${fmtPct(s.arc.hit_pct)} · ${fmtIBytes(s.arc.size)}` : t("na"));
    set("k-l2", s.l2 ? `${fmtNum(s.l2.hit_total_pct, 1)}<small>%</small>` : "–");
    set("k-l2-d", s.l2 ? `${t("l.now")} ${fmtPct(s.l2.hit_pct)} · ${fmtIBytes(s.l2.size)}` : t("na.l2"));
    const nets = physNets(s);
    set("k-net", `${fmtRate(nets.reduce((a, [, v]) => a + (v.rx || 0), 0))}`);
    set("k-net-d", `↑ ${fmtRate(nets.reduce((a, [, v]) => a + (v.tx || 0), 0))}`);
    set("k-disk", `${fmtRate(sumBy(s.disks, (d) => d.read))}`);
    set("k-disk-d", `${t("l.write")} ${fmtRate(sumBy(s.disks, (d) => d.write))}`);
    set("k-temp", fmtTemp(cpuTemp(s)));
    set("k-temp-d", `${t("l.uptime")} ${fmtDur(s.uptime)}`);
    const pw = Object.values(s.power || {})[0];
    set("k-power", pw !== undefined ? fmtW(pw) : "–");
    set("k-power-d", pw !== undefined ? t("l.soc_power") : t("na"));
    set("o-ins", insightHtml(S.insights));
    set("o-temps", tempChips(s, true));
    const apps = (s.apps || []).slice(0, 7);
    set("o-apps", `<table class="t"><tr><th>${t("l.app")}</th><th class="num">CPU</th><th class="num">RAM</th><th class="num">${t("l.diskio")}</th></tr>${apps.map((a) =>
      `<tr><td>${esc(appName(a.app))}</td><td class="num">${fmtPct(a.cpu)}</td><td class="num">${fmtIBytes(a.mem)}</td><td class="num">${fmtRate((a.read || 0) + (a.write || 0))}</td></tr>`).join("")}</table>`);
  },
};
function sumNet(f, k) {
  let v = 0, any = false;
  for (const [n, x] of physNets(S.sample)) { const val = f[`net.${n}.${k}`]; if (val !== undefined) { v += val; any = true; } }
  return any ? v : null;
}
function sumDisk(f, k) {
  let v = 0, any = false;
  for (const key in f) if (key.startsWith("disk.") && key.endsWith("." + k)) { v += f[key]; any = true; }
  return any ? v : null;
}
function appName(id) {
  return String(id || "").replace(/^bosund-/, "").replace(/-/g, " ");
}
function tempChips(s, compact) {
  const items = (s.sensors || []).filter((x) => x.kind === "temp");
  const disks = Object.values(S.disks?.disks || {}).filter((d) => !d.nvme && d.temp !== undefined && d.temp !== null);
  const html = items.map((x) => {
    const lbl = sensorLabel(x);
    const cls = x.crit && x.value >= x.crit ? "crit-t" : x.max && x.value >= x.max ? "warn-t" : "";
    return `<div class="temp-chip"><div class="v ${cls}">${fmtTemp(x.value)}</div><div class="l">${esc(lbl)}</div></div>`;
  });
  for (const d of disks) html.push(`<div class="temp-chip"><div class="v">${fmtTemp(d.temp)}</div><div class="l">${esc(d.dev)} (SMART${d.standby ? ", " + t("st.standby") : ""})</div></div>`);
  return html.join("") || `<div class="empty">${t("na")}</div>`;
}
function sensorLabel(x) {
  const chipNames = { k10temp: "CPU", coretemp: "CPU", amdgpu: "iGPU", nvme: "NVMe", spd5118: "RAM", acpitz: "ACPI" };
  let base = chipNames[x.chip] || (x.chip.startsWith("r8169") ? t("l.nic") : x.chip);
  if (x.disk) base += " " + x.disk;
  else if (x.chip === "spd5118") base += " " + x.dev;
  else if (x.chip.startsWith("r8169")) base += " " + x.chip.replace(/^r8169_/, "");
  return x.label ? `${base} · ${x.label}` : base;
}

TABS.performance = {
  render() {
    return `
    <div class="grid wide">
      ${card(t("c.cpu_breakdown"), `<div id="p-cpu" class="tall"></div>`, "span2", `<span id="p-model"></span>`)}
      ${card(t("c.cores"), `<div class="cores" id="p-cores"></div>`, "span2")}
      ${card(t("c.sched"), `<div id="p-sched"></div><div id="p-sched-kv" style="margin-top:10px"></div>`)}
      ${card(t("c.load"), `<div id="p-load"></div>`)}
      ${card(t("c.gpu"), `<div id="p-gpu"></div><div id="p-gpu-kv" style="margin-top:10px"></div>`)}
      ${card(t("c.power"), `<div id="p-power"></div><div id="p-energy" style="margin-top:10px"></div>`)}
    </div>`;
  },
  mount() {
    chartIn("p-cpu", [{ key: "cpu.user", label: "user" }, { key: "cpu.system", label: "system" }, { key: "cpu.iowait", label: "iowait" }, { key: "cpu.irq", label: "irq" }, { key: "cpu.steal", label: "steal" }], { fmt: "pct", stacked: true, max: 100, size: "tall" });
    chartIn("p-sched", [{ key: "sched.ctxt", label: t("l.ctxt") }, { key: "sched.intr", label: t("l.intr") }], { fmt: "count" });
    chartIn("p-load", [{ key: "load.1", label: t("l.load1") }, { key: "cpu.freq", label: t("l.freq"), }], { fmt: "num" });
    chartIn("p-gpu", [{ key: "gpu.0.busy", label: t("l.busy") }], { fmt: "pct", max: 100 });
    chartIn("p-power", () => Object.keys(S.flat).filter((k) => k.startsWith("power.") || /^gpu\.\d+\.power$/.test(k)).map((k) => ({ key: k, label: k.startsWith("gpu") ? "iGPU" : t("l.soc") + " (" + k.slice(6) + ")" })), { fmt: "w" });
    this.energy();
    S.timers.push(setInterval(() => this.energy(), 60000));
  },
  async energy() {
    try {
      const e = await api("/api/energy");
      const rows = Object.entries(e.energy).map(([k, v]) => [k.startsWith("gpu") ? "iGPU" : t("l.soc") + " " + k.slice(6),
        `${fmtNum(v.kwh_day, 2)} kWh/${t("u.d")} · ≈ ${fmtNum(v.cost, 2)} ${esc(e.currency)}/${t("u.d")} · ${fmtNum(v.kwh_day * 365, 0)} kWh/${t("u.y")}`]);
      set("p-energy", rows.length ? kv(rows) + `<div class="faint" style="margin-top:6px;font-size:12px">${t("p.energy_note", { price: e.price_kwh, cur: e.currency })}</div>` : `<div class="empty">${t("p.energy_wait")}</div>`);
    } catch { /* ignoreres */ }
  },
  update(s) {
    set("p-model", `${esc(S.meta.cpu_model || "")} · ${S.meta.ncpu} ${t("l.threads")}`);
    const freqs = Object.values(s.freq || {});
    set("p-cores", (s.cores || []).map((c, i) => {
      const f = s.freq?.["cpu" + i];
      return `<div class="core"><div class="h"><span>#${i}</span><b>${fmtNum(c.busy, 0)} %</b></div>
        <div class="progress" style="margin:4px 0"><span style="width:${c.busy}%;background:${c.busy > 85 ? "var(--crit)" : c.busy > 50 ? "var(--warn)" : "var(--accent)"}"></span></div>
        <div class="faint">${f ? fmtNum(f, 0) + " MHz" : ""}${c.iowait > 1 ? ` · io ${fmtNum(c.iowait, 0)}%` : ""}</div></div>`;
    }).join(""));
    const sc = s.sched || {};
    set("p-sched-kv", kv([[t("l.tasks"), fmtNum(s.tasks, 0)], [t("l.running"), sc.running], [t("l.blocked"), sc.blocked],
      [t("l.forks"), fmtNum(sc.forks, 1) + "/s"], [t("l.avg_freq"), freqs.length ? fmtNum(freqs.reduce((a, b) => a + b, 0) / freqs.length, 0) + " MHz" : "–"]]));
    const g = (s.gpu || [])[0];
    set("p-gpu-kv", g ? kv([[t("l.busy"), fmtPct(g.busy, 0)], ["VRAM", `${fmtIBytes(g.vram_used)} / ${fmtIBytes(g.vram_total)}`],
      ["GTT", fmtIBytes(g.gtt_used)], [t("l.power"), fmtW(g.power)], [t("l.temp"), fmtTemp(g.temp)], [t("l.freq"), g.freq_mhz ? fmtNum(g.freq_mhz, 0) + " MHz" : "–"]]) : `<div class="empty">${t("na.gpu")}</div>`);
  },
};

TABS.processes = {
  state: { sort: "cpu", asc: false, q: "", group: false, tree: false, kthreads: false },
  render() {
    const st = this.state;
    return `<div class="toolbar">
      <input type="text" id="pr-q" placeholder="${esc(t("pr.search"))}" value="${esc(st.q)}">
      <label><input type="checkbox" id="pr-group" ${st.group ? "checked" : ""}> ${t("pr.group")}</label>
      <label><input type="checkbox" id="pr-tree" ${st.tree ? "checked" : ""}> ${t("pr.tree")}</label>
      <label><input type="checkbox" id="pr-k" ${st.kthreads ? "checked" : ""}> ${t("pr.kthreads")}</label>
      <span class="muted" id="pr-count"></span></div>
      <div class="card" style="padding:0"><div class="table-wrap" id="pr-table"></div></div>`;
  },
  mount() {
    const st = this.state;
    $("#pr-q").oninput = (e) => { st.q = e.target.value.toLowerCase(); this.draw(); };
    $("#pr-group").onchange = (e) => { st.group = e.target.checked; if (st.group) st.tree = false; $("#pr-tree").checked = st.tree; this.draw(); };
    $("#pr-tree").onchange = (e) => { st.tree = e.target.checked; if (st.tree) st.group = false; $("#pr-group").checked = st.group; this.draw(); };
    $("#pr-k").onchange = (e) => { st.kthreads = e.target.checked; this.draw(); };
    $("#pr-table").onclick = (e) => {
      const th = e.target.closest("th[data-k]");
      if (!th) return;
      if (st.sort === th.dataset.k) st.asc = !st.asc; else { st.sort = th.dataset.k; st.asc = ["name", "user", "app", "pid", "state"].includes(st.sort); }
      this.draw();
    };
    const load = async () => { try { this.list = await api("/api/processes"); this.draw(); } catch { /* */ } };
    load();
    S.timers.push(setInterval(load, 2500));
  },
  cols() {
    return [["pid", "PID", 1], ["name", t("pr.name")], ["app", t("l.app")], ["user", t("pr.user")], ["cpu", "CPU", 1], ["rss", "RAM", 1],
      ["read", t("l.read"), 1], ["write", t("l.write"), 1], ["threads", t("pr.threads"), 1], ["fds", t("pr.fds"), 1], ["nice", "Nice", 1],
      ["state", t("pr.state")], ["start", t("pr.start")], ["cmd", t("pr.cmd")]];
  },
  draw() {
    if (!this.list) return;
    const st = this.state;
    let L = this.list.filter((p) => st.kthreads || !p.kthread);
    if (st.q) L = L.filter((p) => `${p.pid} ${p.name} ${p.cmd} ${p.app} ${p.user} ${p.container}`.toLowerCase().includes(st.q));
    const cmp = (a, b) => {
      const x = a[st.sort], y = b[st.sort];
      const r = typeof x === "string" || typeof y === "string" ? String(x ?? "").localeCompare(String(y ?? "")) : (x ?? -1) - (y ?? -1);
      return st.asc ? r : -r;
    };
    const cpuMax = Math.max(1, ...L.map((p) => p.cpu || 0));
    const row = (p, indent = 0) => `<tr>
      <td class="num">${p.pid}</td><td style="padding-left:${8 + indent * 14}px" title="${esc(p.cmd)}">${indent ? "└ " : ""}${esc(p.name)}</td>
      <td>${esc(p.app ? appName(p.app) : "")}</td><td>${esc(p.user)}</td>
      <td class="num heat" style="--h:${((p.cpu || 0) / cpuMax) * 0.35}"><span>${fmtPct(p.cpu)}</span></td>
      <td class="num">${fmtIBytes(p.rss)}</td><td class="num">${p.read ? fmtRate(p.read) : ""}</td><td class="num">${p.write ? fmtRate(p.write) : ""}</td>
      <td class="num">${p.threads}</td><td class="num">${p.fds ?? ""}</td><td class="num">${p.nice}</td><td>${esc(S.dict["ps." + p.state] ?? S.en["ps." + p.state] ?? p.state)}</td>
      <td>${fmtTime(p.start)}</td><td class="cmd" title="${esc(p.cmd)}">${esc(p.cmd)}</td></tr>`;
    let body = "";
    if (st.group) {
      const groups = new Map();
      for (const p of L) { const k = p.app || (p.kthread ? t("pr.kernel") : t("pr.system")); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
      const gl = [...groups.entries()].map(([k, ps]) => ({ k, ps, cpu: ps.reduce((a, p) => a + (p.cpu || 0), 0), rss: ps.reduce((a, p) => a + p.rss, 0),
        read: ps.reduce((a, p) => a + (p.read || 0), 0), write: ps.reduce((a, p) => a + (p.write || 0), 0) }));
      gl.sort((a, b) => (st.sort === "rss" ? b.rss - a.rss : b.cpu - a.cpu));
      for (const g of gl) {
        body += `<tr class="group"><td></td><td colspan="3">${esc(appName(g.k))} <span class="faint">(${g.ps.length})</span></td><td class="num">${fmtPct(g.cpu)}</td><td class="num">${fmtIBytes(g.rss)}</td><td class="num">${fmtRate(g.read)}</td><td class="num">${fmtRate(g.write)}</td><td colspan="6"></td></tr>`;
        body += g.ps.sort(cmp).slice(0, 200).map((p) => row(p, 1)).join("");
      }
    } else if (st.tree) {
      const kids = new Map(), byPid = new Map(L.map((p) => [p.pid, p]));
      for (const p of L) { const k = byPid.has(p.ppid) ? p.ppid : 0; if (!kids.has(k)) kids.set(k, []); kids.get(k).push(p); }
      const walk = (pid, d) => (kids.get(pid) || []).sort(cmp).forEach((p) => { body += row(p, d); if (d < 12) walk(p.pid, d + 1); });
      walk(0, 0);
    } else {
      body = L.sort(cmp).slice(0, 600).map((p) => row(p)).join("");
    }
    const head = this.cols().map(([k, l, num]) => `<th data-k="${k}" class="${num ? "num" : ""} ${st.sort === k ? "sorted" + (st.asc ? " asc" : "") : ""}">${esc(l)}</th>`).join("");
    const wrap = $("#pr-table");
    const top = wrap.scrollTop;
    wrap.innerHTML = `<table class="t"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    wrap.scrollTop = top;
    set("pr-count", t("pr.count", { n: L.length, total: this.list.length }));
  },
  update() {},
};

TABS.apps = {
  open: new Set(),
  render() {
    return `<div class="grid wide">
      ${card(t("c.app_cpu"), `<div id="a-cpu"></div>`)}
      ${card(t("c.app_mem"), `<div id="a-mem"></div>`)}
      ${card(t("c.app_io"), `<div id="a-io"></div>`)}
      ${card(t("c.app_net"), `<div id="a-net"></div>`)}
    </div>
    <div class="card" style="margin-top:14px;padding:0"><div class="table-wrap" id="a-table"></div></div>
    <div class="section-title">${t("c.vms")}</div><div class="card" id="a-vms"><div class="empty">…</div></div>`;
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
      this.open.has(a) ? this.open.delete(a) : this.open.add(a);
      this.update(S.sample);
    };
    const vms = async () => {
      try {
        const ps = await api("/api/processes");
        const v = ps.filter((p) => /qemu|kvm/.test(p.name));
        set("a-vms", v.length ? `<table class="t"><tr><th>PID</th><th>${t("l.name")}</th><th class="num">CPU</th><th class="num">RAM</th><th class="num">${t("l.diskio")}</th></tr>${v.map((p) =>
          `<tr><td>${p.pid}</td><td>${esc((p.cmd.match(/-name\s+(?:guest=)?([^,\s]+)/) || [])[1] || p.name)}</td><td class="num">${fmtPct(p.cpu)}</td><td class="num">${fmtIBytes(p.rss)}</td><td class="num">${fmtRate((p.read || 0) + (p.write || 0))}</td></tr>`).join("")}</table>`
          : `<div class="empty">${t("a.no_vms")}</div>`);
      } catch { /* */ }
    };
    vms();
    S.timers.push(setInterval(vms, 5000));
  },
  update(s) {
    const rows = (s.apps || []).map((a) => {
      const open = this.open.has(a.app);
      let h = `<tr data-app="${esc(a.app)}" style="cursor:pointer"><td>${open ? "▾" : "▸"} ${esc(appName(a.app))} <span class="faint">${a.containers.length > 1 ? `(${a.containers.length})` : ""}</span></td>
        <td>${a.health ? pill(a.health === "healthy" ? "ok" : "warning", t("h." + a.health)) : ""}</td>
        <td class="num">${fmtPct(a.cpu)}</td><td class="num">${fmtIBytes(a.mem)}</td><td class="num">${fmtRate(a.read)}</td><td class="num">${fmtRate(a.write)}</td>
        <td class="num">${fmtRate(a.rx)}</td><td class="num">${fmtRate(a.tx)}</td><td class="num">${a.procs ?? ""}</td><td class="num">${a.restarts || ""}</td><td></td></tr>`;
      if (open) for (const c of a.containers) h += `<tr><td style="padding-left:28px" class="faint">${esc(c.service || c.name)} <span class="mono">${esc(c.id)}</span></td>
        <td>${c.health ? pill(c.health === "healthy" ? "ok" : "warning", t("h." + c.health)) : ""}</td><td class="num">${fmtPct(c.cpu)}</td><td class="num">${fmtIBytes(c.mem)}</td>
        <td class="num">${fmtRate(c.read)}</td><td class="num">${fmtRate(c.write)}</td><td class="num">${fmtRate(c.rx)}</td><td class="num">${fmtRate(c.tx)}</td><td class="num">${c.procs}</td><td class="num">${c.restarts || ""}</td>
        <td class="mono faint" title="${esc(c.image)}">${esc((c.image || "").split("@")[0])} · ${c.started ? fmtDur((Date.now() - new Date(c.started)) / 1000) : ""}</td></tr>`;
      return h;
    }).join("");
    set("a-table", `<table class="t"><thead><tr><th>${t("l.app")}</th><th>${t("a.health")}</th><th class="num">CPU</th><th class="num">RAM</th><th class="num">${t("l.read")}</th><th class="num">${t("l.write")}</th><th class="num">${t("l.rx")}</th><th class="num">${t("l.tx")}</th><th class="num">${t("a.procs")}</th><th class="num">${t("a.restarts")}</th><th>${t("a.image")}</th></tr></thead><tbody>${rows}</tbody></table>`);
  },
};

TABS.memory = {
  render() {
    return `<div class="grid wide">
      ${card(t("c.memory"), `<div id="m-bar"></div><div id="m-kv" style="margin-top:12px"></div>`)}
      ${card(t("c.memory_hist"), `<div id="m-chart"></div>`)}
      ${card(t("c.swap"), `<div id="m-zram"></div>`)}
      ${card(t("c.swap_activity"), `<div id="m-swap"></div>`)}
      ${card(t("c.psi"), `<div id="m-psi"></div><div class="faint" style="font-size:12px;margin-top:6px">${t("m.psi_help")}</div>`, "span2")}
    </div>`;
  },
  mount() {
    chartIn("m-chart", [{ key: "mem.used", label: t("l.apps_os") }, { key: "mem.arc", label: "ZFS ARC" }, { key: "mem.cached", label: t("l.cache") }, { key: "mem.swap_used", label: "Swap" }], { fmt: "bytes" });
    chartIn("m-swap", [{ key: "vm.swapin", label: t("l.swapin") }, { key: "vm.swapout", label: t("l.swapout") }, { key: "vm.majflt", label: t("l.majflt") }], { fmt: "count" });
    chartIn("m-psi", [{ key: "psi.cpu", label: "CPU" }, { key: "psi.memory", label: t("l.memory") }, { key: "psi.io", label: "I/O" }, { key: "psi.io_full", label: "I/O (full)" }], { fmt: "pct", size: "tall" });
  },
  update(s) {
    const m = s.mem || {};
    const other = Math.max(0, m.total - m.available - (m.arc || 0) - m.used);
    set("m-bar", bar([{ l: t("l.apps_os"), v: m.used, c: COLORS[0] }, { l: "ZFS ARC", v: m.arc, c: COLORS[1] }, { l: t("l.cache"), v: m.cached + m.buffers, c: COLORS[2] },
      { l: t("l.free"), v: m.free, c: "#2a3245" }], m.total));
    set("m-kv", kv([[t("l.total"), fmtIBytes(m.total)], [t("l.available"), fmtIBytes(m.available)], [t("l.anon"), fmtIBytes(m.anon)], ["Slab", fmtIBytes(m.slab)],
      ["Shmem", fmtIBytes(m.shmem)], ["Dirty / Writeback", `${fmtIBytes(m.dirty)} / ${fmtIBytes(m.writeback)}`],
      [t("l.committed"), `${fmtIBytes(m.committed)} / ${fmtIBytes(m.commit_limit)}`], ["OOM kills", fmtNum(s.vm?.oom_kill, 0)]]));
    const z = (s.zram || [])[0];
    set("m-zram", (z ? kv([[t("m.zram_size"), fmtIBytes(z.disksize)], [t("m.zram_orig"), fmtIBytes(z.orig)], [t("m.zram_compr"), fmtIBytes(z.compr)],
      [t("m.zram_ratio"), z.compr ? fmtNum(z.orig / z.compr, 2) + " ×" : "–"], [t("m.zram_mem"), fmtIBytes(z.mem)]]) : "") +
      kv([["Swap", `${fmtIBytes(m.swap_used)} / ${fmtIBytes(m.swap_total)}`], [t("l.swapin"), fmtNum(s.vm?.swapin, 0) + " /s"], [t("l.swapout"), fmtNum(s.vm?.swapout, 0) + " /s"]]));
  },
};

TABS.zfs = {
  render() {
    return `<div id="z-pools"></div>
    <div class="grid wide" style="margin-top:14px">
      ${card("ARC", `<div id="z-arc"></div>`)}
      ${card(t("c.hitrates"), `<div id="z-hit"></div>`)}
      ${card("L2ARC", `<div id="z-l2"></div>`)}
      ${card(t("c.l2_io"), `<div id="z-l2c"></div>`)}
      ${card(t("c.pool_io"), `<div id="z-io"></div>`)}
      ${card(t("c.txg"), `<div id="z-txg"></div><div id="z-txg-kv" style="margin-top:10px"></div>`)}
      ${card(t("c.datasets"), `<div id="z-ds"></div>`, "span2")}
    </div>`;
  },
  mount() {
    chartIn("z-hit", [{ key: "arc.hit_pct", label: "ARC" }, { key: "arc.demand_hit_pct", label: t("l.demand") }, { key: "l2.hit_pct", label: "L2ARC" }, { key: "prefetch.hit_pct", label: t("l.prefetch") }], { fmt: "pct", max: 100 });
    chartIn("z-l2c", [{ key: "l2.read", label: t("z.l2_read") }, { key: "l2.write", label: t("z.l2_write") }], { fmt: "rate" });
    chartIn("z-io", () => Object.keys(S.flat).filter((k) => /^pool\..+\.(read|write)$/.test(k)).map((k) => ({ key: k, label: (k.endsWith("read") ? t("l.read") : t("l.write")) })), { fmt: "rate" });
    chartIn("z-txg", () => Object.keys(S.flat).filter((k) => /^pool\..+\.txg_sync_ms$/.test(k)).map((k) => ({ key: k, label: t("z.txg_sync") }))
      .concat([{ key: "zil.commits", label: t("z.zil") }]), { fmt: "num" });
  },
  update(s) {
    const a = s.arc;
    set("z-arc", a ? bar([{ l: t("z.data"), v: a.data, c: COLORS[0] }, { l: t("z.metadata"), v: a.metadata, c: COLORS[1] }, { l: "dnode/hdr", v: (a.dnode || 0) + (a.hdr || 0), c: COLORS[3] }], a.max) +
      `<div style="margin-top:10px">${kv([[t("z.arc_size"), `${fmtIBytes(a.size)} (${t("z.target")} ${fmtIBytes(a.target)}, max ${fmtIBytes(a.max)})`],
        [t("z.hit_total"), fmtPct(a.hit_total_pct, 2)], [t("z.hit_now"), fmtPct(a.hit_pct)], ["MRU / MFU", `${fmtIBytes(a.mru)} / ${fmtIBytes(a.mfu)}`],
        [t("z.mfu_share"), fmtPct((100 * a.mfu_hits_total) / ((a.mfu_hits_total + a.mru_hits_total) || 1))], [t("z.evict"), fmtRate(a.evict)],
        [t("z.prefetch_total"), fmtPct(s.prefetch?.hit_total_pct)], [t("z.throttle"), fmtNum(a.memory_throttle, 0)]])}</div>` : `<div class="empty">${t("na.zfs")}</div>`);
    const l = s.l2;
    set("z-l2", l ? kv([[t("z.l2_size"), `${fmtIBytes(l.size)} (${t("z.on_disk")} ${fmtIBytes(l.asize)})`], [t("z.hit_total"), fmtPct(l.hit_total_pct, 2)], [t("z.hit_now"), fmtPct(l.hit_pct)],
      [t("z.l2_read_total"), fmtBytes(l.read_total)], [t("z.l2_write_total"), fmtBytes(l.write_total)],
      [t("z.l2_ratio"), l.write_total ? fmtNum(l.read_total / l.write_total, 2) + " ×" : "–"], [t("z.errors"), fmtNum(l.errors, 0)]]) +
      `<div class="faint" style="font-size:12px;margin-top:8px">${t("z.l2_help")}</div>` : `<div class="empty">${t("na.l2")}</div>`);
    const pools = S.sys?.zfs?.pools || [];
    const io = S.sys?.iostat || {};
    set("z-pools", pools.length ? pools.map((p) => {
      const sc = p.scan;
      const vrows = (p.vdevs || []).map((v) => {
        const i = io[v.name] || {};
        return `<tr><td>${esc(t("z.class." + v.class))}</td><td>${esc(v.disk || "")} <span class="faint">${esc(v.part || "")}</span></td><td>${esc(diskLabel(v.disk).split(" · ")[1] || "")}</td>
          <td>${pill(v.state === "ONLINE" ? "ok" : "critical", v.state)}</td><td class="num">${fmtIBytes(v.alloc)} / ${fmtIBytes(v.size)}</td>
          <td class="num">${v.size ? fmtPct((100 * v.alloc) / v.size, 0) : ""}</td><td class="num">${v.read_errors}/${v.write_errors}/${v.checksum_errors}</td>
          <td class="num">${fmtNum(i.rops, 0)} / ${fmtNum(i.wops, 0)}</td><td class="num">${fmtRate(i.rbw)} / ${fmtRate(i.wbw)}</td>
          <td class="num">${fmtMs(i.tw_r)} / ${fmtMs(i.tw_w)}</td><td class="num">${fmtMs(i.dw_r)} / ${fmtMs(i.dw_w)}</td></tr>`;
      }).join("");
      return card(`${t("z.pool")} ${p.name}`, `
        <div class="grid k" style="margin-bottom:12px">
          <div class="kpi"><div class="l">${t("z.health")}</div><div>${pill(p.health === "ONLINE" ? "ok" : "critical", p.health)}</div></div>
          <div class="kpi"><div class="l">${t("z.capacity")}</div><div class="v">${fmtNum(p.cap, 0)}<small>%</small></div><div class="d">${fmtIBytes(p.alloc)} / ${fmtIBytes(p.size)}</div></div>
          <div class="kpi"><div class="l">${t("z.frag")}</div><div class="v">${fmtNum(p.frag, 0)}<small>%</small></div></div>
          <div class="kpi"><div class="l">${t("z.compress")}</div><div class="v">${fmtNum((S.sys?.zfs?.datasets || []).find((d) => d.name === p.name)?.ratio, 2)}<small>×</small></div><div class="d">dedup ${esc(p.dedup)}</div></div>
          <div class="kpi"><div class="l">${t("z.scrub")}</div><div>${sc ? (sc.state === "SCANNING" ? `${t("z.scrub_running")} ${fmtPct(sc.pct)}` : `${t("z.scrub_last")} ${fmtTime(sc.end)}<div class="d">${t("z.errors")}: ${fmtNum(sc.errors, 0)}</div>`) : t("z.scrub_never")}</div></div>
          <div class="kpi"><div class="l">${t("z.data_errors")}</div><div class="v">${fmtNum(p.errors, 0)}</div></div>
        </div>
        <div class="bar"><span style="width:${p.cap}%;background:${p.cap > 90 ? "var(--crit)" : p.cap > 80 ? "var(--warn)" : "var(--accent)"}"></span></div>
        <table class="t" style="margin-top:12px"><tr><th>${t("z.vclass")}</th><th>${t("l.disk")}</th><th>${t("l.model")}</th><th>${t("z.state")}</th><th class="num">${t("z.used")}</th><th class="num"></th><th class="num">${t("z.rwc")}</th><th class="num">IOPS r/w</th><th class="num">${t("z.bw")}</th><th class="num">${t("z.lat_total")}</th><th class="num">${t("z.lat_disk")}</th></tr>${vrows}</table>
        <div class="faint" style="font-size:12px;margin-top:6px">${t("z.iostat_help")}</div>`);
    }).join("") : card(t("c.pools"), `<div class="empty">${t("na.zfs")}</div>`));
    const tx = Object.values(s.pools_io || {})[0]?.txg;
    set("z-txg-kv", tx ? kv([[t("z.txg_sync"), fmtMs(tx.sync_ms)], [t("z.txg_sync_max"), fmtMs(tx.sync_max_ms)], [t("z.txg_interval"), fmtNum(tx.interval_s, 1) + " s"],
      [t("z.txg_dirty"), fmtBytes(tx.dirty)], [t("z.zil"), fmtNum(s.zil?.commits, 1) + " /s"]]) : "");
    const ds = S.sys?.zfs?.datasets || [];
    set("z-ds", `<table class="t"><tr><th>${t("l.name")}</th><th class="num">${t("z.used")}</th><th class="num">${t("z.avail")}</th><th class="num">${t("z.refer")}</th><th class="num">${t("z.compress")}</th><th>${t("z.compression")}</th><th class="num">recordsize</th><th>${t("z.mount")}</th></tr>${ds.map((d) =>
      `<tr><td>${esc(d.name)}</td><td class="num">${fmtIBytes(d.used)}</td><td class="num">${fmtIBytes(d.avail)}</td><td class="num">${fmtIBytes(d.refer)}</td><td class="num">${fmtNum(d.ratio, 2)} ×</td><td>${esc(d.compression)}</td><td class="num">${fmtIBytes(d.recordsize)}</td><td class="mono">${esc(d.mount)}</td></tr>`).join("")}</table>
      <div class="muted" style="margin-top:8px">${t("z.snapshots", { n: S.sys?.zfs?.snapshots?.count ?? 0, size: S.sys?.zfs?.snapshots?.used ?? 0 })}</div>`);
  },
};

TABS.disks = {
  render() {
    const names = Object.keys(S.sample?.disks || {});
    return `<div class="grid wide">${names.map((n) => card(diskLabel(n), `<div class="grid k" style="grid-template-columns:repeat(4,1fr);margin-bottom:8px">
        <div class="kpi"><div class="l">${t("l.read")}</div><div id="dk-${n}-r">–</div></div><div class="kpi"><div class="l">${t("l.write")}</div><div id="dk-${n}-w">–</div></div>
        <div class="kpi"><div class="l">${t("d.util")}</div><div id="dk-${n}-u">–</div></div><div class="kpi"><div class="l">${t("d.await")}</div><div id="dk-${n}-a">–</div></div></div>
        <div id="dk-${n}-c"></div><div id="dk-${n}-cu" style="margin-top:8px"></div>`, "", `<span id="dk-${n}-s"></span>`)).join("")}</div>`;
  },
  mount() {
    for (const n of Object.keys(S.sample?.disks || {})) {
      chartIn(`dk-${n}-c`, [{ key: `disk.${n}.read`, label: t("l.read") }, { key: `disk.${n}.write`, label: t("l.write") }], { fmt: "rate" });
      chartIn(`dk-${n}-cu`, [{ key: `disk.${n}.util`, label: t("d.util") }], { fmt: "pct", max: 100, size: "small" });
    }
  },
  update(s) {
    for (const [n, d] of Object.entries(s.disks || {})) {
      set(`dk-${n}-r`, `${fmtRate(d.read)}<div class="faint">${fmtNum(d.rops, 0)} IOPS</div>`);
      set(`dk-${n}-w`, `${fmtRate(d.write)}<div class="faint">${fmtNum(d.wops, 0)} IOPS</div>`);
      set(`dk-${n}-u`, fmtPct(d.util, 0));
      set(`dk-${n}-a`, `${fmtMs(d.await)}<div class="faint">${t("d.queue")} ${fmtNum(d.queue, 2)}</div>`);
      const h = S.disks?.disks?.[n];
      set(`dk-${n}-s`, `${d.rotational ? "HDD" : "SSD"} · ${fmtBytes(d.size)}${h ? " · " + pill(h.status, t("st." + h.status)) : ""}`);
    }
  },
};

TABS.health = {
  open: new Set(),
  render() {
    return `<div class="toolbar"><span class="muted" id="h-next"></span><span style="flex:1"></span>
      <button class="btn" id="h-all-short">${t("h.all_short")}</button><button class="btn" id="h-settings">${t("h.schedule")}</button></div>
      <div class="grid wide" id="h-cards"></div>
      <div class="section-title">${t("h.tests")}</div><div class="card" style="padding:0"><div class="table-wrap" id="h-tests" style="max-height:420px"></div></div>
      <div class="section-title">${t("h.events")}</div><div class="card" id="h-events"></div>`;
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
        this.open.has(dev) ? this.open.delete(dev) : this.open.add(dev);
        if (this.open.has(dev)) this.loadTrend(dev);
      }
      await loadDisks();
      this.update();
    };
    loadDisks().then(() => this.update());
    S.timers.push(setInterval(() => loadDisks().then(() => this.update()), 15000));
    this.events();
  },
  async events() {
    try {
      const ev = await api("/api/events");
      set("h-events", eventsHtml(ev.slice(0, 60)));
    } catch { /* */ }
  },
  async loadTrend(dev) {
    try {
      const h = await api(`/api/disks/${dev}/history?days=365`);
      this.trend = this.trend || {};
      this.trend[dev] = h;
      this.update();
    } catch { /* */ }
  },
  update() {
    const D = S.disks;
    if (!D) return;
    const nx = D.next || {};
    set("h-next", [nx.short ? `${t("h.next_short")}: ${fmtTime(nx.short)}` : "", nx.long ? `${t("h.next_long")}: ${fmtTime(nx.long)}` : "", D.schedule?.enabled ? "" : t("h.schedule_off")].filter(Boolean).join(" · "));
    const disks = Object.values(D.disks).sort((a, b) => a.dev.localeCompare(b.dev));
    set("h-cards", disks.length ? disks.map((d) => diskHealthCard(d, this.open.has(d.dev), this.trend?.[d.dev])).join("") : `<div class="card empty">${t("h.loading")}</div>`);
    set("h-tests", `<table class="t"><tr><th>${t("l.disk")}</th><th>${t("h.kind")}</th><th>${t("h.origin")}</th><th>${t("h.started")}</th><th>${t("h.finished")}</th><th>${t("h.result")}</th><th class="num">LBA</th></tr>${(D.tests || []).map((x) =>
      `<tr><td>${esc(x.dev)} <span class="faint mono">${esc(x.serial || "")}</span></td><td>${t("test.kind." + x.kind)}</td><td>${t("test.origin." + x.origin)}</td><td>${fmtTime(x.started)}</td><td>${x.finished ? fmtTime(x.finished) : `<span class="pill info">${t("h.running")}</span>`}</td>
      <td>${x.passed === 1 ? pill("ok", x.result) : x.passed === 0 ? pill("critical", x.result) : esc(x.result || "")}</td><td class="num">${x.lba ?? ""}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">${t("h.no_tests")}</td></tr>`}</table>`);
  },
};

function diskHealthCard(d, open, trend) {
  const info = d.info || {};
  const tst = d.test || {};
  const st = d.standby && !d.counters ? "standby" : d.status || "unknown";
  const reasons = (d.reasons || []).map((r) => `<li class="${r.level}">${esc(t(r.key, r.params))}</li>`).join("");
  const kinds = d.tests_supported || [];
  const nvh = d.nvme_health;
  const rows = [
    [t("h.serial"), `<span class="mono">${esc(d.serial || "–")}</span>`],
    [t("h.firmware"), esc(d.firmware || "–")],
    [t("h.capacity"), fmtBytes(d.capacity)],
    d.rpm ? [t("h.rpm"), fmtNum(d.rpm, 0)] : null,
    [t("h.family"), esc(info.family || d.family || "–") + (info.smr ? " · SMR" : "")],
    d.pool ? [t("h.pool"), `${esc(d.pool.pool)} · ${t("z.class." + d.pool.class)}`] : [t("h.pool"), `<span class="warn-t">${t("h.not_in_pool")}</span>`],
    [t("h.temp"), `${fmtTemp(d.temp)}${d.temp_lifetime_max ? ` <span class="faint">(max ${fmtTemp(d.temp_lifetime_max)})</span>` : ""}`],
    [t("h.poh"), fmtHours(d.power_on_hours)],
    info.warranty_years ? [t("h.warranty"), `${info.warranty_years} ${t("u.y")}${d.power_on_hours ? ` · ${fmtPct(Math.min(100, (100 * d.power_on_hours) / (info.warranty_years * 8766)), 0)} ${t("h.used")}` : ""}`] : null,
    [t("h.cycles"), fmtNum(d.power_cycles, 0)],
    d.load_cycles !== undefined ? [t("h.load_cycles"), `${fmtNum(d.load_cycles, 0)} / 600.000`] : null,
    [t("h.written"), fmtBytes(d.bytes_written)],
    [t("h.read"), fmtBytes(d.bytes_read)],
    d.workload_tb_year !== undefined ? [t("h.workload"), `${fmtNum(d.workload_tb_year, 0)} TB/${t("u.y")}${info.workload_tb_year ? ` / ${info.workload_tb_year} TB/${t("u.y")}` : ""}`] : null,
    d.interface_speed ? [t("h.link"), esc(d.interface_speed)] : null,
  ];
  if (nvh) rows.push([t("h.nvme_used"), fmtPct(nvh.percentage_used, 0)], [t("h.nvme_spare"), `${fmtPct(nvh.available_spare, 0)} (${t("h.thresh")} ${fmtPct(nvh.spare_threshold, 0)})`],
    [t("h.nvme_media"), fmtNum(nvh.media_errors, 0)], [t("h.nvme_unsafe"), fmtNum(nvh.unsafe_shutdowns, 0)], [t("h.nvme_errlog"), fmtNum(nvh.error_log_entries, 0)]);
  const ctr = Object.entries(d.counters || {}).filter(([k]) => k !== "percentage_used").map(([k, v]) =>
    `<div class="temp-chip"><div class="v ${v ? "warn-t" : "ok-t"}">${fmtNum(v, 0)}</div><div class="l">${esc(t("ctr." + k))}</div></div>`).join("");
  const progress = tst.running ? `<div><div class="muted" style="font-size:12px;margin-bottom:4px">${t("h.test_running", { pct: tst.progress ?? 0 })}</div><div class="progress"><span style="width:${tst.progress || 2}%"></span></div></div>` : "";
  const pred = (d.prediction || []).map((p) => `<li class="warning">${esc(t("dh.predict", { id: p.id, days: p.days }))}</li>`).join("");
  let more = "";
  if (open) {
    const farm = d.farm ? kv([[t("farm.poh"), fmtHours(d.farm.power_on_hours)], [t("farm.head_hours"), fmtHours(d.farm.head_flight_hours)],
      [t("farm.written"), fmtBytes(d.farm.bytes_written)], [t("farm.read"), fmtBytes(d.farm.bytes_read)], [t("farm.max_temp"), fmtTemp(d.farm.max_temp)],
      [t("farm.shock"), fmtNum(d.farm.shock_events, 0)], [t("farm.realloc"), fmtNum(d.farm.reallocated_sectors, 0)], [t("farm.fields"), fmtNum(d.farm.fields, 0)]]) : "";
    const attrs = (d.attrs || []).map((a) => `<tr class="${a.thresh && a.value <= a.thresh ? "crit-t" : ""}"><td class="num">${a.id}</td><td>${esc(a.name)}</td><td class="num">${a.value}</td><td class="num">${a.worst}</td><td class="num">${a.thresh}</td>
      <td class="num">${fmtNum(a.counter, 0)}${a.extra?.ops !== undefined ? ` <span class="faint">/ ${fmtCount(a.extra.ops)} ops</span>` : ""}</td><td class="mono faint">${esc(a.raw_string)}</td><td>${a.prefailure ? "pre-fail" : ""}</td></tr>`).join("");
    const log = (d.selftest_log || []).map((e) => `<tr><td>${esc(e.type)}</td><td>${e.passed ? pill("ok", e.result) : pill(e.passed === false ? "critical" : "info", e.result)}</td><td class="num">${fmtNum(e.hours, 0)}</td><td class="num">${e.lba ?? ""}</td></tr>`).join("");
    const tr = trend && trend.length ? trendTable(trend) : `<div class="empty">${t("h.trend_wait")}</div>`;
    more = `<div style="margin-top:6px">${d.farm ? `<div class="section-title">${t("h.farm")}</div>${farm}` : ""}
      <div class="section-title">${t("h.trend")}</div>${tr}
      ${attrs ? `<div class="section-title">${t("h.attrs")}</div><div class="table-wrap" style="max-height:340px"><table class="t"><tr><th class="num">ID</th><th>${t("l.name")}</th><th class="num">${t("h.value")}</th><th class="num">${t("h.worst")}</th><th class="num">${t("h.thresh")}</th><th class="num">${t("h.counter")}</th><th>Raw</th><th></th></tr>${attrs}</table></div>` : ""}
      <div class="section-title">${t("h.selftest_log")}</div>${log ? `<table class="t"><tr><th>${t("h.kind")}</th><th>${t("h.result")}</th><th class="num">${t("h.at_hours")}</th><th class="num">LBA</th></tr>${log}</table>` : `<div class="empty">${t("h.no_tests")}</div>`}
      <div style="margin-top:8px"><a href="/api/disks/${esc(d.dev)}/raw" target="_blank" rel="noopener">${t("h.raw")}</a></div></div>`;
  }
  return `<div class="card disk-card">
    <div class="disk-head"><div><div class="name">${esc(d.dev)} ${d.nvme ? "· NVMe" : ""}</div><div class="model">${esc(d.model || "")}</div></div>
      <div style="text-align:right">${pill(st, t("st." + st))}${d.standby ? `<div class="faint" style="font-size:11px;margin-top:4px">${t("h.standby_note")}</div>` : ""}</div></div>
    ${reasons || pred ? `<ul class="reasons">${reasons}${pred}</ul>` : `<div class="ok-t">${t("h.all_good")}</div>`}
    ${ctr ? `<div class="chips">${ctr}</div>` : ""}
    ${progress}
    ${kv(rows)}
    <div class="chips">
      ${kinds.map((k) => `<button class="btn sm" data-act="test" data-kind="${k}" data-dev="${esc(d.dev)}" ${tst.running ? "disabled" : ""}>${t("h.run_" + k)}</button>`).join("")}
      ${tst.running ? `<button class="btn sm danger" data-act="abort" data-dev="${esc(d.dev)}">${t("h.abort")}</button>` : ""}
      <button class="btn sm" data-act="refresh" data-dev="${esc(d.dev)}" title="${esc(t("h.refresh_help"))}">${t("h.refresh")}</button>
      <button class="btn sm" data-act="more" data-dev="${esc(d.dev)}">${open ? t("h.less") : t("h.more")}</button>
    </div>
    <div class="faint" style="font-size:11px">${t("h.read_at")} ${fmtTime(d.t)} · ${t("h.history_points", { n: d.history_points || 0 })}</div>
    ${more}</div>`;
}

function trendTable(h) {
  const last = h[h.length - 1][1];
  const at = (days) => { const ts = Date.now() / 1000 - days * 86400; return h.find(([x]) => x >= ts)?.[1]; };
  const keys = Object.keys(last.counters || {});
  const cols = [1, 7, 30, 365];
  const rows = keys.map((k) => `<tr><td>${esc(t("ctr." + k))}</td><td class="num">${fmtNum(last.counters[k], 0)}</td>${cols.map((c) => {
    const o = at(c)?.counters?.[k];
    const dlt = o === undefined ? null : last.counters[k] - o;
    return `<td class="num ${dlt > 0 ? "warn-t" : "faint"}">${dlt === null ? "–" : (dlt > 0 ? "+" : "") + fmtNum(dlt, 0)}</td>`;
  }).join("")}</tr>`).join("");
  const temps = h.map(([, x]) => x.temp).filter((x) => x !== null && x !== undefined);
  return `<table class="t"><tr><th>${t("h.counter")}</th><th class="num">${t("h.now")}</th>${cols.map((c) => `<th class="num">Δ ${c} ${t("u.d")}</th>`).join("")}</tr>${rows}</table>
    ${temps.length ? `<div class="muted" style="margin-top:6px">${t("h.temp_range", { min: Math.min(...temps), max: Math.max(...temps), n: h.length })}</div>` : ""}`;
}

function eventsHtml(ev) {
  if (!ev.length) return `<div class="empty">${t("ev.none")}</div>`;
  return `<table class="t">${ev.map((e) => `<tr><td style="width:140px">${fmtTime(e.ts)}</td><td style="width:90px">${pill(e.level, t("lvl." + e.level))}</td><td>${esc(e.subject || "")}</td><td style="white-space:normal">${esc(t(e.key, e.params))}${
    e.params?.reasons?.length ? `<div class="faint">${e.params.reasons.map((r) => esc(t(r.key, r.params))).join(" · ")}</div>` : ""}</td></tr>`).join("")}</table>`;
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

TABS.network = {
  render() {
    const nets = Object.entries(S.sample?.net || {}).filter(([n, v]) => v.kind !== "veth" && !hiddenIface(n))
      .sort((a, b) => ["physical", "vpn", "bridge", "virtual"].indexOf(a[1].kind) - ["physical", "vpn", "bridge", "virtual"].indexOf(b[1].kind));
    this.names = nets.map(([n]) => n);
    return `<div class="grid wide">${nets.map(([n, v]) => card(n, `<div id="n-${cssId(n)}-c"></div><div id="n-${cssId(n)}-kv" style="margin-top:10px"></div>`, v.kind === "physical" ? "" : "", `<span id="n-${cssId(n)}-s"></span>`)).join("")}
      ${card(t("c.tcp"), `<div id="n-tcp"></div><div id="n-tcp-kv" style="margin-top:10px"></div>`)}
      ${card(t("c.smb"), `<div id="n-smb"></div>`, "span2")}</div>`;
  },
  mount() {
    for (const n of this.names) chartIn(`n-${cssId(n)}-c`, [{ key: `net.${n}.rx`, label: t("l.rx") }, { key: `net.${n}.tx`, label: t("l.tx") }], { fmt: "rate" });
    chartIn("n-tcp", [{ key: "tcp.estab", label: t("n.estab") }, { key: "tcp.retrans", label: t("n.retrans") }], { fmt: "num" });
  },
  update(s) {
    for (const n of this.names || []) {
      const v = s.net[n];
      if (!v) continue;
      set(`n-${cssId(n)}-s`, `${t("n.kind." + v.kind)} · ${v.state === "up" ? pill("ok", "up") : pill("unknown", v.state || "?")}${v.speed ? ` · ${v.speed >= 1000 ? fmtNum(v.speed / 1000, 1) + " Gbit/s" : v.speed + " Mbit/s"}` : ""}`);
      const util = v.speed ? Math.max(v.rx || 0, v.tx || 0) * 8 / (v.speed * 1e6) * 100 : null;
      set(`n-${cssId(n)}-kv`, kv([[t("l.rx"), `${fmtRate(v.rx)} · ${fmtNum(v.rxp, 0)} pkt/s`], [t("l.tx"), `${fmtRate(v.tx)} · ${fmtNum(v.txp, 0)} pkt/s`],
        util !== null ? [t("n.util"), fmtPct(util)] : null, [t("n.total"), `↓ ${fmtBytes(v.rx_total)} · ↑ ${fmtBytes(v.tx_total)}`],
        [t("n.errors"), `${fmtNum(v.errors, 0)} / ${fmtNum(v.drops, 0)}`], ["MTU", v.mtu ?? "–"]]));
    }
    const tc = s.tcp || {};
    set("n-tcp-kv", kv([[t("n.estab"), fmtNum(tc.estab, 0)], [t("n.retrans"), `${fmtNum(tc.retrans, 1)} /s (${fmtPct(tc.retrans_pct, 2)})`],
      [t("n.opens"), `${fmtNum(tc.active, 1)} / ${fmtNum(tc.passive, 1)} /s`]]));
    const smb = S.sys?.smb;
    set("n-smb", smb === null || smb === undefined ? `<div class="empty">${t("na.smb")}</div>` :
      `<table class="t"><tr><th>${t("n.user")}</th><th>${t("n.machine")}</th><th>${t("n.protocol")}</th><th>${t("n.encrypted")}</th></tr>${(smb.sessions || []).map((x) =>
        `<tr><td>${esc(x.user)}</td><td>${esc(x.machine || x.host)}</td><td>${esc(x.version)}</td><td>${esc(x.encrypted || "–")}</td></tr>`).join("") || `<tr><td colspan="4" class="empty">${t("n.no_sessions")}</td></tr>`}</table>
      ${(smb.shares || []).length ? `<div class="section-title">${t("n.shares")}</div><table class="t">${smb.shares.map((x) => `<tr><td>${esc(x.share)}</td><td>${esc(x.machine)}</td><td>${esc(x.connected)}</td></tr>`).join("")}</table>` : ""}
      ${(smb.files || []).length ? `<div class="section-title">${t("n.open_files")} (${smb.files.length})</div><div class="table-wrap" style="max-height:300px"><table class="t">${smb.files.map((x) => `<tr><td class="mono">${esc(x.path)}</td><td>${esc(x.mode || "")}</td></tr>`).join("")}</table></div>` : ""}`);
  },
};
const cssId = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_");

TABS.sensors = {
  render() {
    return `<div class="grid wide">${card(t("c.temp_hist"), `<div id="se-chart" class="tall"></div>`, "span2")}
      ${card(t("c.sensors"), `<div id="se-table"></div>`, "span2")}
      ${card(t("c.fans"), `<div id="se-fans"></div>`)}</div>`;
  },
  mount() {
    chartIn("se-chart", () => (S.sample?.sensors || []).filter((x) => x.kind === "temp").map((x) => ({ key: "sensor." + sensorKey(x), label: sensorLabel(x) })), { fmt: "temp", size: "tall" });
  },
  update(s) {
    const rows = (s.sensors || []).map((x) => {
      const f = { temp: fmtTemp, fan: (v) => fmtNum(v, 0) + " RPM", in: (v) => fmtNum(v, 3) + " V", power: fmtW, curr: (v) => fmtNum(v, 2) + " A" }[x.kind] || fmtNum;
      const cls = x.crit && x.value >= x.crit ? "crit-t" : x.max && x.value >= x.max ? "warn-t" : "";
      return `<tr><td>${esc(sensorLabel(x))}</td><td class="mono faint">${esc(x.chip)} ${esc(x.dev)}</td><td>${esc(t("se.kind." + x.kind))}</td><td class="num ${cls}">${f(x.value)}</td>
        <td class="num">${x.max !== undefined ? f(x.max) : ""}</td><td class="num">${x.crit !== undefined ? f(x.crit) : ""}</td></tr>`;
    }).join("");
    set("se-table", `<table class="t"><tr><th>${t("l.name")}</th><th>${t("se.chip")}</th><th>${t("se.type")}</th><th class="num">${t("h.value")}</th><th class="num">Max</th><th class="num">${t("se.crit")}</th></tr>${rows}</table>`);
    const fans = (s.sensors || []).filter((x) => x.kind === "fan");
    set("se-fans", fans.length ? fans.map((x) => `<div>${esc(sensorLabel(x))}: ${fmtNum(x.value, 0)} RPM</div>`).join("") : `<div class="muted">${t("se.no_fans")}</div>`);
  },
};
function sensorKey(x) {
  const lbl = x.label || x.id.split(".").pop();
  return `${x.chip}-${x.disk || x.dev || ""}-${x.kind}-${lbl}`.replace(/[^A-Za-z0-9_.:+-]/g, "_");
}

TABS.system = {
  render() {
    return `<div class="grid wide">
      ${card(t("c.system"), `<div id="sy-info"></div>`)}
      ${card(t("c.disks_all"), `<div id="sy-disks"></div>`)}
      ${card(t("c.units"), `<div id="sy-units"></div>`)}
      ${card(t("c.ssh"), `<div id="sy-ssh"></div>`)}
      ${card(t("c.kernel"), `<div id="sy-kernel" class="table-wrap" style="max-height:320px"></div>`, "span2")}
      ${card(t("c.zfs_events"), `<div id="sy-zev" class="table-wrap" style="max-height:320px"></div>`)}
      ${card(t("c.events"), `<div id="sy-events" class="table-wrap" style="max-height:320px"></div>`)}
    </div>`;
  },
  mount() {
    const ev = async () => { try { set("sy-events", eventsHtml(await api("/api/events"))); } catch { /* */ } };
    ev();
    S.timers.push(setInterval(ev, 30000));
  },
  update(s) {
    const si = S.sys || {};
    const os = si.os || {};
    set("sy-info", kv([[t("sy.host"), esc(os.hostname)], ["OS", esc(os.os)], ["umbrelOS", esc(os.umbrel || "–")], [t("sy.kernel"), esc(os.kernel)],
      ["CPU", esc(S.meta.cpu_model)], [t("l.uptime"), fmtDur(s.uptime)], [t("sy.boot"), fmtTime(s.boot)],
      [t("sy.app"), `${esc(si.app?.version)} · DB ${fmtBytes(si.app?.db_size)} · ${si.app?.metrics} ${t("sy.metrics")}`]]));
    const inPool = new Set((si.zfs?.pools || []).flatMap((p) => p.vdevs.map((v) => v.disk)));
    set("sy-disks", `<table class="t"><tr><th>${t("l.disk")}</th><th>${t("l.model")}</th><th class="num">${t("h.capacity")}</th><th>${t("sy.type")}</th><th>${t("sy.use")}</th></tr>${(si.disks || []).map((d) =>
      `<tr><td>${esc(d.name)}</td><td>${esc(d.model)}</td><td class="num">${fmtBytes(d.size)}</td><td>${d.rotational ? "HDD" : "SSD"} ${esc(d.tran || "")}</td><td>${d.name === si.system_disk ? t("sy.system_disk") : inPool.has(d.name) ? t("sy.in_pool") : `<span class="warn-t">${t("h.not_in_pool")}</span>`}</td></tr>`).join("")}</table>`);
    set("sy-units", (si.failed_units || []).length ? `<table class="t">${si.failed_units.map((u) => `<tr><td class="crit-t">${esc(u.unit)}</td><td>${esc(u.desc)}</td></tr>`).join("")}</table>` : `<div class="ok-t">${t("sy.no_failed")}</div>`);
    set("sy-ssh", (si.ssh || []).length ? `<table class="t">${si.ssh.map((x) => `<tr><td>${esc(x.user)}</td><td>${esc(x.tty)}</td><td>${esc(x.since)}</td><td>${esc(x.from)}</td></tr>`).join("")}</table>` : `<div class="empty">${t("sy.no_ssh")}</div>`);
    set("sy-kernel", (si.kernel || []).length ? `<div class="mono">${si.kernel.slice().reverse().map((l) => `<div>${esc(l)}</div>`).join("")}</div>` : `<div class="ok-t">${t("sy.no_kernel")}</div>`);
    set("sy-zev", (si.zfs_events || []).length ? `<table class="t">${si.zfs_events.slice().reverse().map((e) => `<tr><td>${esc(e.time)}</td><td class="mono">${esc(e.class)}</td></tr>`).join("")}</table>` : `<div class="empty">${t("sy.no_zev")}</div>`);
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
      <div></div><div style="display:flex;gap:8px"><button class="btn primary" type="submit">${t("b.save")}</button><button class="btn" type="button" id="st-test">${t("st.test_webhook")}</button></div>`;
    const E = f.elements;
    E.sched_enabled.checked = sc.enabled; E.short_enabled.checked = sc.short.enabled; E.short_weekday.value = sc.short.weekday; E.short_hour.value = sc.short.hour;
    E.long_enabled.checked = sc.long.enabled; E.long_weekday.value = sc.long.weekday; E.long_hour.value = sc.long.hour; E.long_end.value = sc.long.window_end;
    E.skip_scrub.checked = sc.skip_during_scrub;
    $$('input[name="ex"]', f).forEach((x) => { x.checked = (sc.exclude || []).includes(x.value); });
    E.webhook_url.value = s.webhook_url || ""; E.webhook_format.value = s.webhook_format; E.webhook_min_level.value = s.webhook_min_level; E.notify_lang.value = s.notify_lang || "da";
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

const TAB_ORDER = ["overview", "performance", "processes", "apps", "memory", "zfs", "disks", "health", "network", "sensors", "system", "settings"];

// --- Navigation og live-strøm ----------------------------------------------------------

function renderTabs() {
  const worst = Object.values(S.disks?.disks || {}).reduce((w, d) => (d.status === "critical" ? "critical" : d.status === "warning" && w !== "critical" ? "warning" : w), "ok");
  $("#tabs").innerHTML = TAB_ORDER.map((id) => `<button data-tab="${id}" class="${S.tab === id ? "on" : ""}">${t("tab." + id)}${id === "health" && worst !== "ok" ? `<span class="dot" style="background:var(--${worst === "critical" ? "crit" : "warn"})"></span>` : ""}</button>`).join("");
  $("#range").innerHTML = ["10m", "1h", "24h", "7d"].map((r) => `<button data-r="${r}" class="${S.range === r ? "on" : ""}">${t("range." + r)}</button>`).join("");
}

function show(tab) {
  if (!TABS[tab]) tab = "overview";
  S.tab = tab;
  for (const c of S.charts) c.destroy();
  for (const x of $$(".legend")) x.remove();
  S.charts = [];
  S.timers.forEach(clearInterval);
  S.timers = [];
  renderTabs();
  const T = TABS[tab];
  if (!S.sample && tab !== "settings") { $("#view").innerHTML = `<div class="empty">${t("loading")}</div>`; return; }
  $("#view").innerHTML = T.render();
  Promise.resolve(T.mount && T.mount()).then(() => { if (S.sample) T.update(S.sample); loadHistory().catch(() => {}); });
  if (S.range !== "10m") S.timers.push(setInterval(() => loadHistory().catch(() => {}), 60000));
}

function onSample(d) {
  const first = !S.sample;
  S.sample = d.sample; S.insights = d.insights || []; S.flat = d.flat || {};
  const ts = S.sample.t * 1000;
  if (first) { show(S.tab); return; }
  if (S.range === "10m") for (const c of S.charts) c.push(ts, S.flat);
  try { TABS[S.tab].update(S.sample); } catch (e) { console.error(e); }
  const os = S.sys?.os || {};
  set("host-line", `${esc(os.hostname || "")} · ${esc(S.meta.cpu_model || "")} · ${t("l.uptime")} ${fmtDur(S.sample.uptime)}`);
  const crit = S.insights.filter((i) => i.level === "critical");
  const b = $("#banner");
  b.hidden = !crit.length;
  if (crit.length) b.innerHTML = crit.map((i) => `⛔ ${esc(t(i.key, i.params))}`).join("<br>");
}

function connect() {
  const es = new EventSource("api/stream");
  es.onmessage = (e) => { $("#live").className = "live on"; try { onSample(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  es.onerror = () => { $("#live").className = "live"; $("#live").title = t("offline"); };
}

async function setLang(code) {
  S.lang = code;
  localStorage.setItem("ntm.lang", code);
  S.dict = await api(`/api/i18n/${code}`);
  document.documentElement.lang = code;
  for (const k in nf) delete nf[k];
}

async function init() {
  S.langs = await api("/api/i18n");
  S.en = await api("/api/i18n/en");
  if (!S.lang) {
    const nav = (navigator.languages || [navigator.language || "en"]).map((l) => l.slice(0, 2));
    S.lang = nav.find((l) => S.langs.some((x) => x.code === l)) || "en";
  }
  await setLang(S.lang);
  $("#lang").innerHTML = S.langs.map((l) => `<option value="${l.code}">${esc(l.name)}</option>`).join("");
  $("#lang").value = S.lang;
  $("#lang").onchange = async (e) => { await setLang(e.target.value); show(S.tab); };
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
  const sysLoad = async () => { try { S.sys = await api("/api/system"); } catch { /* */ } };
  await Promise.all([sysLoad(), loadDisks(), api("/api/settings").then((s) => { S.settings = s; })]);
  setInterval(sysLoad, 30000);
  setInterval(async () => { await loadDisks(); renderTabs(); }, 60000);
  if (snap.sample) onSample(snap); else show(S.tab);
  connect();
}

init().catch((e) => { $("#view").innerHTML = `<div class="card crit-t">${esc(e.message)}</div>`; });
