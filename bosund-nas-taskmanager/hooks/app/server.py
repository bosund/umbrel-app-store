"""NAS Task Manager: HTTP-server med API, live-strøm (SSE) og brugerflade.

Kun Pythons standardbibliotek. Siden ligger bag Umbrels login (app_proxy).
"""

import gzip
import json
import math
import mimetypes
import os
import re
import signal
import threading
import time
import traceback
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import collectors
import fans as fans_mod
import forecast
import insights
import monitor
import store as store_mod
import system

APP_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(APP_DIR, "static")
IDLE_AFTER = 60  # sekunder uden browser, før appen går i hvile
REST_S = 30      # målinger i hvile
mimetypes.add_type("application/manifest+json", ".webmanifest")
I18N_DIR = os.path.join(APP_DIR, "i18n")
PORT = int(os.environ.get("PORT", "7460"))
DB_PATH = os.environ.get("DB_PATH", "/data/nas-taskmanager.sqlite")
VERSION = os.environ.get("APP_VERSION") or system.own_version()


class I18n:
    def __init__(self, d):
        self.dir = d
        self.cache = {}

    def langs(self):
        out = []
        for f in sorted(os.listdir(self.dir)):
            if f.endswith(".json"):
                code = f[:-5]
                out.append({"code": code, "name": self.get(code).get("_name", code)})
        return out

    def get(self, code):
        if not re.match(r"^[a-z]{2,3}(-[A-Za-z]{2,4})?$", code or ""):
            return {}
        if code not in self.cache:
            try:
                with open(os.path.join(self.dir, code + ".json"), encoding="utf-8") as f:
                    self.cache[code] = json.load(f)
            except (OSError, ValueError):
                self.cache[code] = {}
        return self.cache[code]

    def t(self, lang, key, params=None):
        txt = self.get(lang).get(key) or self.get("en").get(key) or key
        for k, v in (params or {}).items():
            txt = txt.replace("{" + k + "}", _fmt(v))
        return txt


def _fmt(v):
    if isinstance(v, float):
        return f"{v:.1f}"
    if isinstance(v, (dict, list)):
        return ""
    return str(v)


class App:
    def __init__(self):
        os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
        self.store = store_mod.Store(DB_PATH)
        for suffix in ("", "-wal", "-shm"):
            try:
                os.chown(DB_PATH + suffix, 1000, 1000)
            except OSError:
                pass
        self.i18n = I18n(I18N_DIR)
        self.notifier = monitor.Notifier(self.store, self.i18n)
        self.sysinfo = {}
        self.sysinfo_t = 0
        self.extra = {"iostat": {}, "smb": None, "kernel": [], "zfs_events": []}
        self.sampler = collectors.Sampler(self.pool_names)
        self.procs = collectors.ProcessSampler()
        self.procs_lock = threading.Lock()
        self.latest = None
        self.latest_flat = {}
        self.latest_insights = []
        self.trends = {"baseline": {}, "forecast": {}}
        self._cur_sample = None
        self.store.close_open_insights()
        self.stabilizer = insights.Stabilizer(self._log_start, self._log_end)
        self.cond = threading.Condition()
        # Hviletilstand: 60 s efter at den sidste browser er lukket måles der kun hvert 30. sekund
        # (eller slet ikke, hvis det er slået fra i indstillingerne).
        self.clients = 0
        self.last_req = time.time()
        self.act = threading.Condition()
        self.background = self.store.settings().get("background", "30s")
        self.disks = monitor.DiskMonitor(self.store, self.notifier, lambda: self.sysinfo, self.refresh_sysinfo)
        self.fans = fans_mod.FanController(self.store, self.notifier, self.sampler.ec,
                                           os.path.join(os.path.dirname(DB_PATH), "fans-state.json"))
        self.started = time.time()

    # --- Advarselslog ---

    def _log_start(self, item):
        """Gem en advarsel, når den bliver vist. Faste info-forhold (fx en ubrugt disk) logges ikke."""
        if item["level"] == "info" and not item["transient"]:
            return None
        s = self._cur_sample or {}
        apps = s.get("apps") or []
        ctx = {}
        top = max(apps, key=lambda a: a.get("cpu") or 0, default=None)
        if top and (top.get("cpu") or 0) >= 50:
            ctx["cpu"] = [top["app"], round(top["cpu"])]
        top = max(apps, key=lambda a: (a.get("read") or 0) + (a.get("write") or 0), default=None)
        if top and (top.get("read") or 0) + (top.get("write") or 0) >= 1e6:
            ctx["io"] = [top["app"], (top.get("read") or 0) + (top.get("write") or 0)]
        top = max(apps, key=lambda a: a.get("mem") or 0, default=None)
        if top:
            ctx["mem"] = [top["app"], top.get("mem")]
        return self.store.insight_start(item["key"], item["level"], item["params"], ctx, item["since"])

    def _log_end(self, row_id, params, end):
        self.store.insight_end(row_id, end, params)

    # --- Hviletilstand ---

    def active(self):
        """Har nogen siden åben (en live-forbindelse eller et API-kald inden for det seneste minut)?"""
        return self.clients > 0 or time.time() - self.last_req < IDLE_AFTER

    def touch(self, delta=0):
        """Registrér aktivitet fra en browser; vækker trådene, hvis appen hvilede."""
        with self.act:
            was = self.active()
            self.clients += delta
            self.last_req = time.time()
            if not was:
                self.act.notify_all()

    def nap(self, active_s, rest_s):
        """Vent active_s (siden er åben) eller rest_s (ingen ser med). Vågner straks, når siden åbnes.
        rest_s=None venter, til nogen åbner siden."""
        start = time.time()
        with self.act:
            while True:
                act = self.active()
                if act:
                    left = start + active_s - time.time()
                else:
                    left = None if rest_s is None else start + rest_s - time.time()
                if left is not None and left <= 0:
                    return
                # Mens siden er åben, tjekkes der jævnligt, om den er lukket igen.
                self.act.wait(min(left, 30) if left is not None else None)

    def refresh_sysinfo(self):
        self.sysinfo = system.collect_all()
        self.sysinfo_t = time.time()
        return self.sysinfo

    def pool_names(self):
        return [p["name"] for p in ((self.sysinfo.get("zfs") or {}).get("pools") or [])]

    # --- Baggrundstråde ---

    def start(self):
        for target in (self.loop_sample, self.loop_system, self.loop_iostat, self.loop_slow, self.loop_trends,
                       self.disks.run, self.fans.run):
            threading.Thread(target=target, daemon=True).start()

    def loop_sample(self):
        nxt = time.time()
        while True:
            act = self.active()
            if not act and self.background == "off":
                with self.act:
                    self.act.wait_for(self.active)
                self.sampler.prev.clear()  # ingen gennemsnit hen over pausen
                self.sampler.prev_t = None
                nxt = time.time()
                act = True
            self.sampler.slow_sensor_s = 5 if act else 60
            try:
                s = self.sampler.sample()
                s["sensors"].extend(self.hdd_sensors())
                flat = store_mod.flatten_sample(s)
                self.store.add_sample(s["t"], flat)
                self._cur_sample = s
                ins = self.stabilizer.update(insights.evaluate(s, self.sysinfo, self.disks.states(), self.trends),
                                             s.get("t"))
                with self.cond:
                    self.latest = s
                    self.latest_flat = flat
                    self.latest_insights = ins
                    self.cond.notify_all()
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            if self.active():
                nxt += 1
                if time.time() - nxt > 5:
                    nxt = time.time()
                time.sleep(max(0.05, nxt - time.time()))
            else:
                # Hvert 30. sekund, fast placeret i minuttet (:15 og :45), så hvert minut får to målinger.
                target = math.floor((time.time() - 15) / REST_S) * REST_S + REST_S + 15
                with self.act:
                    self.act.wait_for(self.active, timeout=max(0.05, target - time.time()))
                nxt = time.time()

    def hdd_sensors(self):
        """Harddiskenes SMART-temperatur som sensorer (graf og historik). Den nyeste af
        blæserstyringens aflæsning (hvert 2. minut) og diskovervågningens (hvert 10. minut).
        Diske i standby og gamle værdier udelades; intet her vækker en disk."""
        now = time.time()
        out = {}
        for dev, st in self.disks.states().items():
            if st.get("nvme") or st.get("standby") or st.get("error"):
                continue
            if isinstance(st.get("temp"), (int, float)) and now - (st.get("t") or 0) < 900:
                out[dev] = (st.get("t") or 0, st["temp"])
        if now - self.fans.hdd_t < 300:
            for dev, v in self.fans.hdd_disks.items():
                if v == "standby":
                    out.pop(dev, None)
                elif isinstance(v, (int, float)):
                    out[dev] = (self.fans.hdd_t, v)
        return [{"id": f"smart.{dev}", "chip": "smart", "dev": dev, "disk": dev, "kind": "temp",
                 "label": "HDD", "value": v} for dev, (_, v) in sorted(out.items())]

    def loop_system(self):
        while True:
            try:
                self.refresh_sysinfo()
                self.extra["smb"] = system.smb_sessions() if self.active() else None
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            self.nap(30, None if self.background == "off" else 300)

    def loop_iostat(self):
        time.sleep(3)
        while True:
            if self.active():  # kun til ZFS-fanen; kører ikke, når ingen ser med
                try:
                    self.extra["iostat"] = system.zfs_iostat()
                except Exception:  # noqa: BLE001
                    traceback.print_exc()
            self.nap(25, None)

    def loop_trends(self):
        """Normalniveau og poolens fyldning (hvert minut; poolen gemmes én gang i timen)."""
        time.sleep(20)
        while True:
            try:
                fc = {}
                fresh = time.time() - self.sysinfo_t < 600  # gamle tal (målinger slået fra) gemmes ikke
                for p in (self.sysinfo.get("zfs") or {}).get("pools") or []:
                    if fresh and p.get("alloc") is not None and p.get("size"):
                        self.store.add_pool_usage(p["name"], p["alloc"], p["size"])
                        fc[p["name"]] = forecast.pool_forecast(self.store.pool_usage(p["name"], 90))
                base = forecast.compute_baseline(self.store, self.latest, store_mod.sensor_key)
                self.trends = {"baseline": base, "forecast": fc}
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            time.sleep(60)

    def loop_slow(self):
        time.sleep(10)
        seen = set()
        first = True
        while True:
            try:
                self.extra["kernel"] = system.kernel_errors()
                ev = system.zfs_events()
                self.extra["zfs_events"] = ev
                # Nye ZFS-fejlhændelser giver en hændelse i appen.
                for e in ev:
                    k = e["time"] + e["class"]
                    if k not in seen:
                        seen.add(k)
                        if not first and (".io" in e["class"] or "checksum" in e["class"] or "statechange" in e["class"]
                                          or "data" in e["class"]):
                            self.notifier.event("warning", "ev.zfs_event", {"class": e["class"]})
                first = False
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            time.sleep(300)

    # --- API ---

    def snapshot(self):
        return {"sample": self.latest, "insights": self.latest_insights, "flat": self.latest_flat, "version": VERSION,
                "baseline": self.trends.get("baseline"),
                "cpu_model": self.sampler.cpu_model, "ncpu": self.sampler.ncpu}

    def system_info(self):
        si = dict(self.sysinfo)
        si.update(self.extra)
        si["forecast"] = self.trends.get("forecast") or {}
        si["app"] = {"version": VERSION, "started": self.started, "db_size": self.store.db_size(),
                     "metrics": len(self.store.metric_names())}
        return si

    def processes(self):
        with self.procs_lock:
            return self.procs.sample()

    def disks_view(self):
        st = self.disks.states()
        return {
            "disks": st, "tests": self.store.tests(limit=100), "next": self.disks.next_runs(),
            "schedule": self.store.settings()["schedule"],
        }

    def energy(self):
        s = self.store.settings()
        out = {}
        names = self.store.metric_names()
        gpus = (self.latest or {}).get("gpu") or []
        has_pkg = any(n.startswith("power.") for n in names)
        for name in names:
            if name.startswith("gpu.") and name.endswith(".power") and has_pkg:
                i = int(name.split(".")[1]) if name.split(".")[1].isdigit() else -1
                if 0 <= i < len(gpus) and gpus[i].get("integrated"):
                    continue  # samme måling som RAPL-pakken
            if name.startswith("power.") or (name.startswith("gpu.") and name.endswith(".power")):
                e = self.store.energy_kwh(name, 24)
                if e:
                    e["cost"] = e["kwh"] * float(s.get("price_kwh") or 0) * (1440 / max(e["minutes"], 1))
                    e["kwh_day"] = e["kwh"] * 1440 / max(e["minutes"], 1)
                    out[name] = e
        return {"energy": out, "price_kwh": s.get("price_kwh"), "currency": s.get("currency")}


APP = None


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "NASTaskManager"

    def log_message(self, fmt, *args):  # Kun fejl i loggen.
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8", cache=False):
        if isinstance(body, (dict, list)) or body is None:
            body = json.dumps(body, separators=(",", ":"), default=str).encode()
        elif isinstance(body, str):
            body = body.encode()
        gz = len(body) > 1500 and "gzip" in (self.headers.get("Accept-Encoding") or "")
        if gz:
            body = gzip.compress(body, 5)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=300" if cache else "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        if gz:
            self.send_header("Content-Encoding", "gzip")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def do_GET(self):
        try:
            self._get()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            self._send(500, {"error": str(e)})

    def do_POST(self):
        try:
            self._post()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            self._send(500, {"error": str(e)})

    def _get(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        p = u.path
        if p == "/health":
            return self._send(200, {"ok": APP.latest is not None})
        if p.startswith("/api/") and self.headers.get("X-NTM-Bg") != "1":
            APP.touch()  # kald fra en skjult fane (X-NTM-Bg) holder ikke appen vågen
        if p == "/api/stream":
            return self._stream()
        if p == "/api/snapshot":
            return self._send(200, APP.snapshot())
        if p == "/api/system":
            return self._send(200, APP.system_info())
        if p == "/api/processes":
            return self._send(200, APP.processes())
        if p == "/api/history":
            metrics = [m for m in (q.get("metrics", [""])[0]).split(",") if m]
            return self._send(200, APP.store.history(metrics, q.get("range", ["10m"])[0]))
        if p == "/api/metrics":
            return self._send(200, APP.store.metric_names())
        if p == "/api/disks":
            return self._send(200, APP.disks_view())
        m = re.match(r"^/api/disks/([a-z0-9]+)/(raw|history)$", p)
        if m:
            dev = m.group(1)
            if m.group(2) == "raw":
                return self._send(200, {"smart": APP.disks.raw.get(dev), "farm": APP.disks.farm.get(dev)})
            st = APP.disks.states().get(dev) or {}
            days = int(q.get("days", ["90"])[0])
            return self._send(200, APP.store.smart_history(st.get("serial") or dev, days))
        if p == "/api/fans":
            return self._send(200, APP.fans.view())
        if p == "/api/ec":
            ec = APP.sampler.ec
            out = ec.info()
            if q.get("dump") == ["1"] and ec.supported:
                with ec.lock:
                    out["ram"] = ec.ec_dump().hex()
            return self._send(200, out)
        if p == "/api/settings":
            return self._send(200, APP.store.settings())
        if p == "/api/events":
            return self._send(200, APP.store.events())
        if p == "/api/insight_log":
            days = min(max(int((q.get("days") or ["7"])[0] or 7), 1), 365)
            return self._send(200, APP.store.insight_log(days))
        if p == "/api/energy":
            return self._send(200, APP.energy())
        if p == "/api/i18n":
            return self._send(200, APP.i18n.langs(), cache=True)
        m = re.match(r"^/api/i18n/([A-Za-z-]+)$", p)
        if m:
            return self._send(200, APP.i18n.get(m.group(1)))
        return self._static(p)

    def _static(self, p):
        if p in ("/", ""):
            p = "/index.html"
        rel = os.path.normpath(p.lstrip("/"))
        if rel.startswith("..") or os.path.isabs(rel):
            return self._send(404, {"error": "not found"})
        path = os.path.join(STATIC, rel)
        if not os.path.isfile(path):
            return self._send(404, {"error": "not found"})
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype.endswith("javascript"):
            ctype += "; charset=utf-8"
        with open(path, "rb") as f:
            return self._send(200, f.read(), ctype)

    def _stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        last = None
        self.wfile.write(b"retry: 3000\n\n")
        APP.touch(+1)
        try:
            self._stream_loop(last)
        finally:
            APP.touch(-1)

    def _stream_loop(self, last):
        while True:
            with APP.cond:
                APP.cond.wait_for(lambda: APP.latest is not None and APP.latest is not last, timeout=15)
                s, ins, flat = APP.latest, APP.latest_insights, APP.latest_flat
            if s is last:
                self.wfile.write(b": ping\n\n")
            else:
                last = s
                data = json.dumps({"sample": s, "insights": ins, "flat": flat, "baseline": APP.trends.get("baseline")},
                                  separators=(",", ":"), default=str)
                self.wfile.write(f"data: {data}\n\n".encode())
            self.wfile.flush()

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 100000:
            raise ValueError("too large")
        raw = self.rfile.read(n) if n else b"{}"
        return json.loads(raw or b"{}")

    def _csrf_ok(self):
        if self.headers.get("X-NTM") != "1":
            return False
        origin = self.headers.get("Origin")
        if origin:
            return urllib.parse.urlparse(origin).netloc == self.headers.get("Host")
        return True

    def _post(self):
        if not self._csrf_ok():
            return self._send(403, {"error": "forbidden"})
        p = urllib.parse.urlparse(self.path).path
        body = self._body()
        m = re.match(r"^/api/disks/([a-z0-9]+)/(test|abort|refresh)$", p)
        if m:
            dev, action = m.groups()
            known = {d["name"] for d in (APP.sysinfo.get("disks") or [])}
            if dev not in known:
                return self._send(404, {"error": "unknown disk"})
            if action == "test":
                kind = body.get("kind")
                if kind not in ("short", "long", "conveyance"):
                    return self._send(400, {"error": "kind"})
                ok, msg = APP.disks.start_test(dev, kind, "manual")
                return self._send(200 if ok else 409, {"ok": ok, "message": msg})
            if action == "abort":
                return self._send(200, {"ok": APP.disks.abort_test(dev)})
            s = APP.disks.refresh(dev, wake=bool(body.get("wake")))
            return self._send(200, {"ok": True, "disk": s})
        if p == "/api/fans":
            if not APP.fans.ec.supported:
                return self._send(404, {"error": "unsupported"})
            try:
                APP.fans.save(body)
            except (ValueError, TypeError, KeyError, IndexError) as e:
                return self._send(400, {"error": str(e)})
            return self._send(200, APP.fans.view())
        if p == "/api/settings":
            allowed = {k: v for k, v in body.items() if k in store_mod.DEFAULT_SETTINGS and k != "fans"}
            if "webhook_url" in allowed and allowed["webhook_url"] and \
                    not re.match(r"^https?://", str(allowed["webhook_url"])):
                return self._send(400, {"error": "webhook_url"})
            APP.store.save_settings(allowed)
            APP.background = APP.store.settings().get("background", "30s")
            APP.disks.wake.set()
            return self._send(200, APP.store.settings())
        if p == "/api/settings/test-webhook":
            s = APP.store.settings()
            if not s.get("webhook_url"):
                return self._send(400, {"error": "no webhook"})
            lang = s.get("notify_lang") or "da"
            try:
                monitor.send_webhook(s["webhook_url"], s.get("webhook_format", "ntfy"), "info",
                                     APP.i18n.t(lang, "notify.title.info"), APP.i18n.t(lang, "notify.test"))
                return self._send(200, {"ok": True})
            except Exception as e:  # noqa: BLE001
                return self._send(502, {"ok": False, "error": str(e)[:300]})
        return self._send(404, {"error": "not found"})


def main():
    global APP
    APP = App()

    def stop(signum, frame):  # blæserne tilbage til BIOS'en, før containeren stopper
        APP.fans.shutdown()
        os._exit(0)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    APP.start()
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    srv.daemon_threads = True
    print(f"NAS Task Manager {VERSION} lytter på port {PORT}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
