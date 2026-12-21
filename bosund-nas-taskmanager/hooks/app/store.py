"""Lagring: ringbuffer i hukommelsen (10 min, hvert sekund) og SQLite med
1-minutsgennemsnit (24 t), 15-minutsgennemsnit (5 uger, så "normalt for en onsdag kl. 14"
kan beregnes), SMART-historik, poolens fyldning, advarselslog, selvtests, hændelser og
indstillinger."""

import collections
import json
import os
import re
import sqlite3
import threading
import time

RING_SECONDS = 600
KEEP_1M = 25 * 3600
KEEP_15M = 36 * 86400
KEEP_SMART = 3 * 365 * 86400

DEFAULT_SETTINGS = {
    "price_kwh": 2.5,
    "currency": "kr.",
    "webhook_url": "",
    "webhook_format": "ntfy",  # ntfy | json
    "webhook_min_level": "warning",
    "notify_lang": "da",
    "hidden_ifaces": ["veth*"],
    "temp_unit": "C",
    # Målinger, når ingen har siden åben: "30s" (historik og advarsler fortsætter) eller "off".
    "background": "30s",
    # Blæserstyring (Minisforum N5). Valideres og gemmes kun via /api/fans (fans.validate).
    "fans": None,
    "schedule": {
        "enabled": True,
        "short": {"enabled": True, "weekday": 6, "hour": 3},
        # Første <weekday> i måneden, startes kun i tidsvinduet. Én disk ad gangen.
        "long": {"enabled": True, "weekday": 5, "hour": 1, "window_end": 6},
        "skip_during_scrub": True,
        "exclude": [],
    },
}


def _safe(name):
    return re.sub(r"[^A-Za-z0-9_.:+-]", "_", str(name))


def flatten_sample(s):
    """Snapshot -> {metric: float} til grafer og historik."""
    out = {}

    def put(k, v):
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            out[k] = float(v)

    for k in ("busy", "user", "system", "iowait", "irq", "steal"):
        put("cpu." + k, (s.get("cpu") or {}).get(k))
    for i, c in enumerate(s.get("cores") or []):
        put(f"core.{i}.busy", c.get("busy"))
    freqs = list((s.get("freq") or {}).values())
    if freqs:
        put("cpu.freq", sum(freqs) / len(freqs))
    put("load.1", (s.get("load") or [None])[0])
    for k, v in (s.get("sched") or {}).items():
        put("sched." + k, v)
    m = s.get("mem") or {}
    for k in ("used", "arc", "cached", "available", "swap_used", "dirty", "committed", "slab"):
        put("mem." + k, m.get(k))
    z = s.get("zram") or []
    if z:
        put("zram.orig", sum(x["orig"] for x in z))
        put("zram.compr", sum(x["compr"] for x in z))
    for k, v in (s.get("vm") or {}).items():
        put("vm." + k, v)
    for k, v in (s.get("psi") or {}).items():
        put(f"psi.{k}", v.get("some"))
        put(f"psi.{k}_full", v.get("full"))
    a = s.get("arc") or {}
    for k in ("hit_pct", "demand_hit_pct", "size", "target", "evict", "hits", "misses", "data", "metadata"):
        put("arc." + k, a.get(k))
    l2 = s.get("l2") or {}
    for k in ("hit_pct", "read", "write", "hits", "misses", "size"):
        put("l2." + k, l2.get(k))
    put("prefetch.hit_pct", (s.get("prefetch") or {}).get("hit_pct"))
    put("zil.commits", (s.get("zil") or {}).get("commits"))
    for p, v in (s.get("pools_io") or {}).items():
        for k in ("read", "write", "rops", "wops"):
            put(f"pool.{_safe(p)}.{k}", v.get(k))
        put(f"pool.{_safe(p)}.txg_sync_ms", (v.get("txg") or {}).get("sync_ms"))
    for d, v in (s.get("disks") or {}).items():
        for k in ("read", "write", "rops", "wops", "util", "await", "queue"):
            put(f"disk.{d}.{k}", v.get(k))
    for n, v in (s.get("net") or {}).items():
        if v.get("kind") == "veth":
            continue
        for k in ("rx", "tx", "rxp", "txp"):
            put(f"net.{_safe(n)}.{k}", v.get(k))
    t = s.get("tcp") or {}
    put("tcp.estab", t.get("estab"))
    put("tcp.retrans", t.get("retrans"))
    for x in s.get("sensors") or []:
        put("sensor." + sensor_key(x), x.get("value"))
    for k, v in (s.get("power") or {}).items():
        put("power." + _safe(k), v)
    for i, g in enumerate(s.get("gpu") or []):
        put(f"gpu.{i}.busy", g.get("busy"))
        put(f"gpu.{i}.power", g.get("power"))
        put(f"gpu.{i}.vram", g.get("vram_used"))
        put(f"gpu.{i}.temp", g.get("temp"))
    for ap in s.get("apps") or []:
        for k in ("cpu", "mem", "read", "write", "rx", "tx"):
            put(f"app.{_safe(ap['app'])}.{k}", ap.get(k))
    return out


def sensor_key(x):
    """Stabil nøgle (hwmon-numrene kan skifte ved genstart)."""
    lbl = x.get("label") or x["id"].split(".")[-1]
    return _safe(f"{x['chip']}-{x.get('disk') or x.get('dev') or ''}-{x['kind']}-{lbl}")


class Store:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.ring = collections.deque(maxlen=RING_SECONDS)
        self.db = sqlite3.connect(path, check_same_thread=False, timeout=30)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=NORMAL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS metric (id INTEGER PRIMARY KEY, name TEXT UNIQUE);
            CREATE TABLE IF NOT EXISTS h1m (m INTEGER, ts INTEGER, v REAL, PRIMARY KEY (m, ts)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS h15m (m INTEGER, ts INTEGER, v REAL, PRIMARY KEY (m, ts)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT);
            CREATE TABLE IF NOT EXISTS smart (serial TEXT, ts INTEGER, data TEXT, PRIMARY KEY (serial, ts)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS tests (id INTEGER PRIMARY KEY, serial TEXT, dev TEXT, kind TEXT,
                origin TEXT, started INTEGER, finished INTEGER, result TEXT, passed INTEGER, lba INTEGER);
            CREATE TABLE IF NOT EXISTS sched_runs (serial TEXT, kind TEXT, ts INTEGER, PRIMARY KEY (serial, kind));
            CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, ts INTEGER, level TEXT, key TEXT,
                params TEXT, subject TEXT);
            CREATE TABLE IF NOT EXISTS disk_status (serial TEXT PRIMARY KEY, status TEXT, ts INTEGER);
            CREATE TABLE IF NOT EXISTS pool_usage (pool TEXT, ts INTEGER, alloc REAL, size REAL,
                PRIMARY KEY (pool, ts)) WITHOUT ROWID;
            CREATE TABLE IF NOT EXISTS insight_log (id INTEGER PRIMARY KEY, key TEXT, level TEXT, params TEXT,
                context TEXT, start INTEGER, end INTEGER);
            CREATE INDEX IF NOT EXISTS insight_log_start ON insight_log(start);
        """)
        self.db.commit()
        self._mid = {name: i for i, name in self.db.execute("SELECT id, name FROM metric")}
        self._last_1m = int(time.time() // 60)
        self._last_15m = int(time.time() // 900)

    # --- Målinger ---

    def add_sample(self, t, flat):
        with self.lock:
            self.ring.append((t, flat))
            minute = int(t // 60)
            if minute != self._last_1m:
                self._aggregate_1m(self._last_1m)
                self._last_1m = minute
                q = int(t // 900)
                if q != self._last_15m:
                    self._aggregate_15m(self._last_15m)
                    self._last_15m = q
                    self._cleanup(t)

    def _metric_id(self, name):
        i = self._mid.get(name)
        if i is None:
            cur = self.db.execute("INSERT OR IGNORE INTO metric(name) VALUES (?)", (name,))
            i = cur.lastrowid or self.db.execute("SELECT id FROM metric WHERE name=?", (name,)).fetchone()[0]
            self._mid[name] = i
        return i

    def _aggregate_1m(self, minute):
        lo, hi = minute * 60, minute * 60 + 60
        sums, counts = {}, {}
        for t, flat in self.ring:
            if lo <= t < hi:
                for k, v in flat.items():
                    sums[k] = sums.get(k, 0.0) + v
                    counts[k] = counts.get(k, 0) + 1
        if not sums:
            return
        rows = [(self._metric_id(k), lo, sums[k] / counts[k]) for k in sums]
        self.db.executemany("INSERT OR REPLACE INTO h1m VALUES (?,?,?)", rows)
        self.db.commit()

    def _aggregate_15m(self, q):
        lo, hi = q * 900, q * 900 + 900
        self.db.execute("INSERT OR REPLACE INTO h15m SELECT m, ?, AVG(v) FROM h1m WHERE ts >= ? AND ts < ? GROUP BY m",
                        (lo, lo, hi))
        self.db.commit()

    def _cleanup(self, now):
        self.db.execute("DELETE FROM h1m WHERE ts < ?", (now - KEEP_1M,))
        self.db.execute("DELETE FROM h15m WHERE ts < ?", (now - KEEP_15M,))
        self.db.execute("DELETE FROM smart WHERE ts < ?", (now - KEEP_SMART,))
        self.db.execute("DELETE FROM events WHERE ts < ?", (now - 365 * 86400,))
        self.db.execute("DELETE FROM insight_log WHERE start < ?", (now - 365 * 86400,))
        self.db.execute("DELETE FROM pool_usage WHERE ts < ?", (now - KEEP_SMART,))
        self.db.commit()

    def metric_names(self):
        with self.lock:
            names = set(self._mid)
            if self.ring:
                names |= set(self.ring[-1][1])
            return sorted(names)

    def history(self, metrics, rng):
        """{metric: [[ts, v], ...]}. metrics kan slutte på * (prefiks)."""
        with self.lock:
            names = self._expand(metrics)
            out = {n: [] for n in names}
            if rng == "10m":
                cutoff = time.time() - RING_SECONDS
                for t, flat in self.ring:
                    if t < cutoff:
                        continue
                    for n in names:
                        if n in flat:
                            out[n].append([round(t, 1), flat[n]])
                return out
            table, span = {"1h": ("h1m", 3600), "24h": ("h1m", 86400), "7d": ("h15m", 7 * 86400)}.get(rng, ("h1m", 3600))
            since = time.time() - span
            for n in names:
                mid = self._mid.get(n)
                if mid is None:
                    continue
                out[n] = [[ts, v] for ts, v in self.db.execute(
                    f"SELECT ts, v FROM {table} WHERE m=? AND ts>=? ORDER BY ts", (mid, since))]
            # Den igangværende periode fra ringbufferen, så grafen når helt frem.
            if table == "h1m" and self.ring:
                cur_lo = int(time.time() // 60) * 60
                for n in names:
                    vals = [f[n] for t, f in self.ring if t >= cur_lo and n in f]
                    if vals:
                        out[n].append([cur_lo, sum(vals) / len(vals)])
            return out

    def _expand(self, metrics):
        all_names = None
        res = []
        for m in metrics:
            if m.endswith("*"):
                if all_names is None:
                    all_names = set(self._mid) | (set(self.ring[-1][1]) if self.ring else set())
                res += sorted(n for n in all_names if n.startswith(m[:-1]))
            else:
                res.append(m)
        return list(dict.fromkeys(res))[:400]

    def energy_kwh(self, metric, hours=24):
        """Energi ud fra gennemsnitlig effekt (W) pr. minut."""
        with self.lock:
            mid = self._mid.get(metric)
            if mid is None:
                return None
            row = self.db.execute("SELECT SUM(v), COUNT(*) FROM h1m WHERE m=? AND ts>=?",
                                  (mid, time.time() - hours * 3600)).fetchone()
            if not row or not row[1]:
                return None
            return {"kwh": row[0] / 60 / 1000, "minutes": row[1]}

    # --- Indstillinger ---

    def settings(self):
        with self.lock:
            s = json.loads(json.dumps(DEFAULT_SETTINGS))
            for k, v in self.db.execute("SELECT k, v FROM settings"):
                try:
                    val = json.loads(v)
                except ValueError:
                    continue
                if isinstance(val, dict) and isinstance(s.get(k), dict):
                    s[k] = _merge(s[k], val)
                else:
                    s[k] = val
            return s

    def save_settings(self, new):
        with self.lock:
            for k, v in new.items():
                if k in DEFAULT_SETTINGS:
                    self.db.execute("INSERT OR REPLACE INTO settings VALUES (?, ?)", (k, json.dumps(v)))
            self.db.commit()

    # --- SMART ---

    def add_smart(self, serial, ts, data):
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO smart VALUES (?,?,?)", (serial, int(ts), json.dumps(data)))
            self.db.commit()

    def last_smart_ts(self, serial):
        with self.lock:
            r = self.db.execute("SELECT MAX(ts) FROM smart WHERE serial=?", (serial,)).fetchone()
            return r[0] if r and r[0] else 0

    def smart_history(self, serial, days=60):
        with self.lock:
            rows = self.db.execute("SELECT ts, data FROM smart WHERE serial=? AND ts>=? ORDER BY ts",
                                   (serial, time.time() - days * 86400)).fetchall()
        return [(ts, json.loads(d)) for ts, d in rows]

    def add_test(self, serial, dev, kind, origin):
        with self.lock:
            cur = self.db.execute("INSERT INTO tests(serial, dev, kind, origin, started) VALUES (?,?,?,?,?)",
                                  (serial, dev, kind, origin, int(time.time())))
            self.db.commit()
            return cur.lastrowid

    def open_tests(self):
        with self.lock:
            return [dict(zip(("id", "serial", "dev", "kind", "origin", "started"), r)) for r in self.db.execute(
                "SELECT id, serial, dev, kind, origin, started FROM tests WHERE finished IS NULL")]

    def finish_test(self, tid, result, passed, lba=None):
        with self.lock:
            self.db.execute("UPDATE tests SET finished=?, result=?, passed=?, lba=? WHERE id=?",
                            (int(time.time()), result, None if passed is None else int(bool(passed)), lba, tid))
            self.db.commit()

    def tests(self, serial=None, limit=100):
        q = "SELECT id, serial, dev, kind, origin, started, finished, result, passed, lba FROM tests"
        args = ()
        if serial:
            q += " WHERE serial=?"
            args = (serial,)
        q += " ORDER BY started DESC LIMIT ?"
        with self.lock:
            rows = self.db.execute(q, args + (limit,)).fetchall()
        keys = ("id", "serial", "dev", "kind", "origin", "started", "finished", "result", "passed", "lba")
        return [dict(zip(keys, r)) for r in rows]

    def sched_last(self, serial, kind):
        with self.lock:
            r = self.db.execute("SELECT ts FROM sched_runs WHERE serial=? AND kind=?", (serial, kind)).fetchone()
            return r[0] if r else 0

    def sched_mark(self, serial, kind, ts):
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO sched_runs VALUES (?,?,?)", (serial, kind, int(ts)))
            self.db.commit()

    # --- Hændelser og diskstatus ---

    def add_event(self, level, key, params=None, subject=None):
        with self.lock:
            self.db.execute("INSERT INTO events(ts, level, key, params, subject) VALUES (?,?,?,?,?)",
                            (int(time.time()), level, key, json.dumps(params or {}), subject))
            self.db.commit()

    def events(self, limit=200):
        with self.lock:
            rows = self.db.execute("SELECT ts, level, key, params, subject FROM events ORDER BY id DESC LIMIT ?",
                                   (limit,)).fetchall()
        return [{"ts": r[0], "level": r[1], "key": r[2], "params": json.loads(r[3] or "{}"), "subject": r[4]}
                for r in rows]

    def disk_status(self, serial):
        with self.lock:
            r = self.db.execute("SELECT status FROM disk_status WHERE serial=?", (serial,)).fetchone()
            return r[0] if r else None

    def set_disk_status(self, serial, status):
        with self.lock:
            self.db.execute("INSERT OR REPLACE INTO disk_status VALUES (?,?,?)", (serial, status, int(time.time())))
            self.db.commit()

    # --- Poolens fyldning (én måling i timen, gemmes i 3 år) ---

    def add_pool_usage(self, pool, alloc, size, now=None):
        now = int(now or time.time())
        with self.lock:
            last = self.db.execute("SELECT MAX(ts) FROM pool_usage WHERE pool=?", (pool,)).fetchone()[0]
            if last and now - last < 3600:
                return
            self.db.execute("INSERT OR REPLACE INTO pool_usage VALUES (?,?,?,?)", (pool, now, alloc, size))
            self.db.commit()

    def pool_usage(self, pool, days=90):
        with self.lock:
            return self.db.execute("SELECT ts, alloc, size FROM pool_usage WHERE pool=? AND ts>=? ORDER BY ts",
                                   (pool, time.time() - days * 86400)).fetchall()

    # --- Advarselslog ---

    def insight_start(self, key, level, params, context, start):
        with self.lock:
            cur = self.db.execute("INSERT INTO insight_log(key, level, params, context, start) VALUES (?,?,?,?,?)",
                                  (key, level, json.dumps(params or {}), json.dumps(context or {}), int(start)))
            self.db.commit()
            return cur.lastrowid

    def insight_end(self, row_id, end, params=None):
        with self.lock:
            if params is None:
                self.db.execute("UPDATE insight_log SET end=? WHERE id=?", (int(end), row_id))
            else:
                self.db.execute("UPDATE insight_log SET end=?, params=? WHERE id=?",
                                (int(end), json.dumps(params), row_id))
            self.db.commit()

    def close_open_insights(self):
        """Ved opstart: advarsler, der stadig stod åbne, sluttede senest ved sidste gemte minut."""
        with self.lock:
            last = self.db.execute("SELECT MAX(ts) FROM h1m").fetchone()[0] or int(time.time())
            self.db.execute("UPDATE insight_log SET end=MAX(start, ?) WHERE end IS NULL", (last + 60,))
            self.db.commit()

    def insight_log(self, days=7, limit=300):
        with self.lock:
            rows = self.db.execute(
                "SELECT id, key, level, params, context, start, end FROM insight_log WHERE start>=? OR end IS NULL "
                "ORDER BY start DESC LIMIT ?", (time.time() - days * 86400, limit)).fetchall()
        return [{"id": r[0], "key": r[1], "level": r[2], "params": json.loads(r[3] or "{}"),
                 "context": json.loads(r[4] or "{}"), "start": r[5], "end": r[6]} for r in rows]

    # --- Normalniveau ---

    def sums_15m(self, names, since):
        """[(ts, sum)] af flere målinger pr. kvarter (fx alle diskes læs + skriv)."""
        with self.lock:
            ids = [self._mid[n] for n in names if n in self._mid]
            if not ids:
                return []
            q = f"SELECT ts, SUM(v) FROM h15m WHERE m IN ({','.join('?' * len(ids))}) AND ts>=? GROUP BY ts ORDER BY ts"
            return self.db.execute(q, (*ids, since)).fetchall()

    def recent_sum(self, names, seconds=300):
        """Gennemsnit af summen over de seneste sekunder (fra ringbufferen)."""
        with self.lock:
            cutoff = time.time() - seconds
            vals = [sum(f.get(n, 0.0) for n in names) for t, f in self.ring if t >= cutoff and any(n in f for n in names)]
        return sum(vals) / len(vals) if vals else None

    def db_size(self):
        try:
            return sum(os.path.getsize(self.path + s) for s in ("", "-wal") if os.path.exists(self.path + s))
        except OSError:
            return None


def _merge(base, new):
    out = dict(base)
    for k, v in new.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _merge(out[k], v)
        else:
            out[k] = v
    return out
