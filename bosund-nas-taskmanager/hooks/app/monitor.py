"""Løbende diskovervågning, SMART-tests med planlægning og varsler (webhook)."""

import datetime
import json
import threading
import time
import traceback
import urllib.request

import diskhealth
import host

READ_EVERY = 600       # SMART-aflæsning (vækker ikke diske i standby)
SNAPSHOT_EVERY = 3600  # historik i databasen
FARM_EVERY = 3600


def local_tz():
    """Værtens tidszone (containeren kører i UTC)."""
    try:
        from zoneinfo import ZoneInfo
        with open(host.hpath("/etc/localtime"), "rb") as f:
            return ZoneInfo.from_file(f)
    except Exception:
        return datetime.timezone.utc


class Notifier:
    def __init__(self, store, i18n):
        self.store = store
        self.i18n = i18n

    def event(self, level, key, params=None, subject=None):
        self.store.add_event(level, key, params, subject)
        s = self.store.settings()
        url = (s.get("webhook_url") or "").strip()
        rank = {"info": 0, "warning": 1, "critical": 2}
        if not url or rank.get(level, 0) < rank.get(s.get("webhook_min_level", "warning"), 1):
            return
        threading.Thread(target=self._send, args=(s, level, key, params or {}, subject), daemon=True).start()

    def _send(self, s, level, key, params, subject):
        lang = s.get("notify_lang") or "da"
        title = self.i18n.t(lang, "notify.title." + level)
        msg = self.i18n.t(lang, key, params)
        if subject:
            msg = f"{subject}: {msg}"
        try:
            send_webhook(s["webhook_url"], s.get("webhook_format", "ntfy"), level, title, msg)
        except Exception as e:  # noqa: BLE001
            self.store.add_event("warning", "ev.webhook_failed", {"error": str(e)[:200]})


def send_webhook(url, fmt, level, title, msg):
    if fmt == "json":
        body = json.dumps({"title": title, "message": msg, "level": level, "source": "NAS Task Manager"}).encode()
        req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    else:
        prio = {"critical": "urgent", "warning": "high"}.get(level, "default")
        req = urllib.request.Request(url, data=msg.encode("utf-8"), headers={
            "Title": title.encode("utf-8").decode("latin-1", "ignore"), "Priority": prio,
            "Tags": {"critical": "rotating_light", "warning": "warning"}.get(level, "information_source")})
    with urllib.request.urlopen(req, timeout=15) as r:
        r.read()


class DiskMonitor:
    def __init__(self, store, notifier, sysinfo_fn, refresh_fn=None):
        self.store = store
        self.notify = notifier
        self.sysinfo_fn = sysinfo_fn
        self.refresh_fn = refresh_fn  # henter pool-status på ny (når baggrundsmålinger er slået fra)
        self.lock = threading.RLock()
        self.state = {}      # dev -> resumé + status
        self.raw = {}        # dev -> seneste smartctl-JSON (til fejlsøgning)
        self.last_read = {}
        self.last_farm = {}
        self.farm = {}
        self.tz = local_tz()
        self.wake = threading.Event()

    # --- Aflæsning ---

    def disk_list(self):
        si = self.sysinfo_fn() or {}
        return si.get("disks") or [], si

    def refresh(self, dev, meta=None, wake=False):
        res = diskhealth.read_smart(dev, wake=wake)
        now = time.time()
        self.last_read[dev] = now
        prev = self.state.get(dev)
        if res.get("standby") and prev and not prev.get("error"):
            with self.lock:
                prev = dict(prev, standby=True, t_standby=now)
                self.state[dev] = prev
            return prev
        if res.get("raw"):
            self.raw[dev] = res["raw"]
        s = diskhealth.summarize(dev, res, meta, self.farm.get(dev))
        if s["vendor"] == "seagate" and not s["nvme"] and not s["standby"] and not s.get("error") \
                and now - self.last_farm.get(dev, 0) > FARM_EVERY:
            self.last_farm[dev] = now
            farm = diskhealth.read_farm(dev)
            if farm:
                self.farm[dev] = farm
                s["farm"] = diskhealth.farm_summary(farm)
        serial = s.get("serial") or dev
        hist = self.store.smart_history(serial, days=31)
        status, reasons = diskhealth.evaluate(s, [(ts, d.get("counters")) for ts, d in hist])
        attr_hist = {}
        for ts, d in hist:
            for aid, (val, thr) in (d.get("norm") or {}).items():
                attr_hist.setdefault(aid, []).append((ts, val, thr))
        s["prediction"] = diskhealth.predict(attr_hist)
        s["history_points"] = len(hist)
        s["status"], s["reasons"] = status, reasons
        if pool_member := self._pool_member(dev):
            s["pool"] = pool_member
        with self.lock:
            self.state[dev] = s
        if s.get("serial") and not s["standby"] and not s.get("error") \
                and now - self.store.last_smart_ts(serial) >= SNAPSHOT_EVERY - 60:
            self.store.add_smart(serial, now, diskhealth.snapshot_for_db(s))
        if s.get("serial") and status in ("ok", "warning", "critical"):
            old = self.store.disk_status(serial)
            if old != status:
                self.store.set_disk_status(serial, status)
                if old is not None or status != "ok":
                    lvl = "info" if status == "ok" else status
                    self.notify.event(lvl, "ev.disk_status", {"from": old, "to": status, "disk": dev,
                                      "model": s["model"], "reasons": reasons[:3]}, subject=f"{dev} ({s['model']})")
        return s

    def _pool_member(self, dev):
        si = self.sysinfo_fn() or {}
        for p in ((si.get("zfs") or {}).get("pools") or []):
            for v in p.get("vdevs") or []:
                if v.get("disk") == dev:
                    return {"pool": p["name"], "class": v["class"]}
        return None

    def states(self):
        with self.lock:
            return dict(self.state)

    # --- Tests ---

    def start_test(self, dev, kind, origin="manual"):
        s = self.state.get(dev)
        if not s:
            s = self.refresh(dev, wake=True)
        if kind not in (s.get("tests_supported") or []):
            return False, "test.unsupported"
        if (s.get("test") or {}).get("running"):
            return False, "test.already_running"
        rc, data, err = diskhealth.smartctl(dev, ["-t", kind])
        msgs = " ".join(m.get("string", "") for m in ((data or {}).get("smartctl") or {}).get("messages", []))
        if rc & 0b11 or (data is None and rc != 0):
            return False, msgs or err.strip() or f"rc={rc}"
        self.store.add_test(s.get("serial") or dev, dev, kind, origin)
        self.notify.event("info", "ev.test_started", {"disk": dev, "kind": kind, "origin": origin},
                          subject=f"{dev} ({s.get('model')})")
        time.sleep(2)
        self.refresh(dev, wake=True)
        return True, "test.started"

    def abort_test(self, dev):
        rc, data, err = diskhealth.smartctl(dev, ["-X"])
        for t in self.store.open_tests():
            if t["dev"] == dev:
                self.store.finish_test(t["id"], "aborted", None)
        self.notify.event("info", "ev.test_aborted", {"disk": dev}, subject=dev)
        time.sleep(1)
        self.refresh(dev, wake=True)
        return rc & 0b11 == 0

    def _check_tests(self):
        for t in self.store.open_tests():
            s = self.state.get(t["dev"])
            if not s or s.get("standby"):
                continue
            if (s.get("test") or {}).get("running"):
                continue
            if time.time() - t["started"] < 90:
                continue
            log = s.get("selftest_log") or []
            top = log[0] if log else {}
            passed = top.get("passed")
            self.store.finish_test(t["id"], top.get("result") or "unknown", passed, top.get("lba"))
            lvl = "info" if passed else "critical"
            self.notify.event(lvl, "ev.test_finished",
                              {"disk": t["dev"], "kind": t["kind"], "result": top.get("result"), "passed": passed},
                              subject=f"{t['dev']} ({s.get('model')})")

    # --- Planlægning ---

    def _scrub_running(self, si):
        for p in ((si.get("zfs") or {}).get("pools") or []):
            sc = p.get("scan") or {}
            if sc.get("state") == "SCANNING":
                return True
        return False

    def next_runs(self):
        """Næste planlagte tidspunkter (til UI'et)."""
        cfg = self.store.settings()["schedule"]
        now = datetime.datetime.now(self.tz)
        out = {}
        if cfg["short"]["enabled"]:
            out["short"] = _next_weekly(now, cfg["short"]["weekday"], cfg["short"]["hour"]).timestamp()
        if cfg["long"]["enabled"]:
            out["long"] = _next_monthly(now, cfg["long"]["weekday"], cfg["long"]["hour"]).timestamp()
        return out

    def _schedule(self, disks, si):
        cfg = self.store.settings()["schedule"]
        if not cfg.get("enabled"):
            return
        if cfg.get("skip_during_scrub", True) and self._scrub_running(si):
            return
        fresh = []

        def may_start():
            """Lige før en planlagt test: tjek scrub med friske tal (højst én gang pr. runde)."""
            if not cfg.get("skip_during_scrub", True) or not self.refresh_fn:
                return True
            if not fresh:
                try:
                    fresh.append(not self._scrub_running(self.refresh_fn() or {}))
                except Exception:  # noqa: BLE001
                    fresh.append(True)
            return fresh[0]
        now = datetime.datetime.now(self.tz)
        excluded = set(cfg.get("exclude") or [])
        candidates = []
        for d in disks:
            s = self.state.get(d["name"])
            if not s or s.get("error") or not s.get("serial") or s["serial"] in excluded or d["name"] in excluded:
                continue
            candidates.append(s)
        # Kort test: ugentlig, alle diske samtidig (tager få minutter).
        if cfg["short"]["enabled"]:
            occ = _last_weekly(now, cfg["short"]["weekday"], cfg["short"]["hour"])
            if (now - occ).total_seconds() < 86400:
                for s in candidates:
                    if "short" in s["tests_supported"] and self.store.sched_last(s["serial"], "short") < occ.timestamp() \
                            and not (s.get("test") or {}).get("running"):
                        if not may_start():
                            return
                        self.store.sched_mark(s["serial"], "short", time.time())
                        self.start_test(s["dev"], "short", "schedule")
        # Udvidet test: månedlig, én disk ad gangen, kun i tidsvinduet.
        if cfg["long"]["enabled"]:
            occ = _last_monthly(now, cfg["long"]["weekday"], cfg["long"]["hour"])
            in_window = cfg["long"]["hour"] <= now.hour < max(cfg["long"].get("window_end", 6), cfg["long"]["hour"] + 1)
            if (now - occ).total_seconds() < 14 * 86400 and in_window:
                if not any((s.get("test") or {}).get("running") for s in candidates):
                    for s in candidates:
                        if "long" in s["tests_supported"] and self.store.sched_last(s["serial"], "long") < occ.timestamp():
                            if not may_start():
                                return
                            self.store.sched_mark(s["serial"], "long", time.time())
                            self.start_test(s["dev"], "long", "schedule")
                            break

    # --- Løkke ---

    def run(self):
        time.sleep(5)
        while True:
            try:
                disks, si = self.disk_list()
                now = time.time()
                for d in disks:
                    dev = d["name"]
                    st = self.state.get(dev) or {}
                    running = (st.get("test") or {}).get("running")
                    if now - self.last_read.get(dev, 0) >= (60 if running else READ_EVERY):
                        self.refresh(dev, d)
                known = {d["name"] for d in disks}
                with self.lock:
                    for dev in list(self.state):
                        if disks and dev not in known:
                            del self.state[dev]
                self._check_tests()
                self._schedule(disks, si)
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            self.wake.wait(60)
            self.wake.clear()


def _last_weekly(now, weekday, hour):
    d = now.replace(hour=hour, minute=0, second=0, microsecond=0)
    d -= datetime.timedelta(days=(now.weekday() - weekday) % 7)
    if d > now:
        d -= datetime.timedelta(days=7)
    return d


def _next_weekly(now, weekday, hour):
    return _last_weekly(now, weekday, hour) + datetime.timedelta(days=7)


def _first_weekday(year, month, weekday, hour, tz):
    d = datetime.datetime(year, month, 1, hour, tzinfo=tz)
    return d + datetime.timedelta(days=(weekday - d.weekday()) % 7)


def _last_monthly(now, weekday, hour):
    d = _first_weekday(now.year, now.month, weekday, hour, now.tzinfo)
    if d > now:
        y, m = (now.year, now.month - 1) if now.month > 1 else (now.year - 1, 12)
        d = _first_weekday(y, m, weekday, hour, now.tzinfo)
    return d


def _next_monthly(now, weekday, hour):
    d = _first_weekday(now.year, now.month, weekday, hour, now.tzinfo)
    if d <= now:
        y, m = (now.year, now.month + 1) if now.month < 12 else (now.year + 1, 1)
        d = _first_weekday(y, m, weekday, hour, now.tzinfo)
    return d
