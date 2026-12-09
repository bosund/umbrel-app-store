"""Indsigt: regler, der i klar tekst fortæller, hvad der bremser eller truer NAS'en.

Returnerer [{level, key, params}], som UI'et oversætter. Niveauer: info, warning, critical.
evaluate() ser kun på det seneste sekund. Stabilizer gør listen rolig, så den ikke skifter
hvert sekund: en indsigt om belastning skal holde i et minut, før den vises, og bliver
stående i fem minutter, efter at den er forsvundet. Tallene i teksten er gennemsnit og
opdateres én gang i minuttet.
"""

import time
from collections import deque

# Indsigter, der bygger på øjebliksværdier (rater og belastning) og derfor svinger.
# De øvrige bygger på tilstand (pool, SMART, tjenester), som kun ændrer sig sjældent.
TRANSIENT = {"ins.io_pressure", "ins.iowait", "ins.mem_pressure", "ins.swapping", "ins.arc_low",
             "ins.l2_low", "ins.cpu_hot", "ins.top_io_app", "ins.disk_busy", "ins.app_cpu",
             "ins.tcp_retrans", "ins.unusual", "ins.unusual_temp"}
# Parametre, der siger, hvad en indsigt handler om (ikke hvor meget).
IDENTITY = ("disk", "pool", "app", "unit", "iface", "what")
RAISE_S = 60       # så længe skal en svingende indsigt have været til stede ...
RAISE_FRAC = 0.75  # ... i mindst så stor en del af målingerne (hvert sekund eller hvert 30. sekund)
HOLD_S = 300       # så længe bliver den stående, efter at den er forsvundet
HOLD_STATE_S = 15  # tilstandsindsigter forsvinder næsten med det samme
REFRESH_S = 60     # så tit opdateres tallene i teksten
LEVELS = {"critical": 0, "warning": 1, "info": 2}


def _average(samples):
    """Gennemsnit af talparametre over vinduet; alt andet tages fra den seneste måling."""
    latest = dict(samples[-1][1])
    for k, v in latest.items():
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            continue
        vals = [p.get(k) for _, p in samples]
        vals = [x for x in vals if isinstance(x, (int, float)) and not isinstance(x, bool)]
        if vals:
            m = sum(vals) / len(vals)
            latest[k] = round(m) if isinstance(v, int) else round(m, 1)
    return latest


class Stabilizer:
    """Holder styr på hver indsigt over tid (pr. emne og niveau)."""

    def __init__(self, on_start=None, on_end=None):
        """on_start(item) -> id kaldes, når en indsigt bliver vist; on_end(id, params, now), når
        den forsvinder. Bruges til advarselsloggen. Samme emne logges kun én gang ad gangen."""
        self.tracks = {}
        self.ticks = deque()  # tidspunkter for alle målinger i vinduet
        self.on_start, self.on_end = on_start, on_end

    def _logged_elsewhere(self, tid):
        key, ident, level = tid
        return any(t2[0] == key and t2[1] == ident and t2 != tid and tr.get("log_id") is not None
                   for t2, tr in self.tracks.items())

    def update(self, raw, now=None):
        now = time.time() if now is None else now
        self.ticks.append(now)
        while self.ticks and self.ticks[0] < now - RAISE_S:
            self.ticks.popleft()
        for r in raw:
            ident = tuple((k, r["params"].get(k)) for k in IDENTITY if k in r["params"])
            tid = (r["key"], ident, r["level"])
            tr = self.tracks.get(tid)
            if tr is None:
                tr = self.tracks[tid] = {"first": now, "hits": deque(), "samples": deque(),
                                         "active": False, "since": None, "params": None, "refreshed": 0}
            tr["last"] = now
            tr["hits"].append(now)
            tr["samples"].append((now, r["params"]))
        best = {}
        for tid, tr in list(self.tracks.items()):
            key, ident, level = tid
            transient = key in TRANSIENT
            while tr["hits"] and tr["hits"][0] < now - RAISE_S:
                tr["hits"].popleft()
            while len(tr["samples"]) > 1 and tr["samples"][0][0] < now - REFRESH_S:
                tr["samples"].popleft()
            if not tr["active"]:
                if not transient:
                    ready = tr["last"] == now
                else:
                    ready = now - tr["first"] >= RAISE_S and len(tr["hits"]) >= RAISE_FRAC * len(self.ticks)
                if ready:
                    tr["active"], tr["since"], tr["refreshed"] = True, tr["first"], now
                    tr["params"] = _average(tr["samples"]) if transient else dict(tr["samples"][-1][1])
                    if self.on_start and not self._logged_elsewhere(tid):
                        try:
                            tr["log_id"] = self.on_start({"key": key, "level": level, "params": tr["params"],
                                                         "since": tr["since"], "transient": transient})
                        except Exception:  # noqa: BLE001 - loggen må ikke vælte indsigterne
                            tr["log_id"] = None
                elif now - tr["last"] > RAISE_S:
                    del self.tracks[tid]  # nåede aldrig at blive vist
                    continue
                else:
                    continue
            elif now - tr["last"] > (HOLD_S if transient else HOLD_STATE_S):
                if self.on_end and tr.get("log_id") is not None:
                    try:
                        self.on_end(tr["log_id"], tr["params"], tr["last"])
                    except Exception:  # noqa: BLE001
                        pass
                del self.tracks[tid]
                continue
            elif now - tr["refreshed"] >= REFRESH_S and tr["last"] > tr["refreshed"]:
                tr["params"] = _average(tr["samples"]) if transient else dict(tr["samples"][-1][1])
                tr["refreshed"] = now
            item = {"level": level, "key": key, "params": tr["params"]}
            if transient:
                item["since"] = round(tr["since"])
            # Samme emne på flere niveauer: vis kun det alvorligste.
            cur = best.get((key, ident))
            if cur is None or LEVELS[level] < LEVELS[cur["level"]]:
                best[(key, ident)] = item
        out = list(best.values())
        out.sort(key=lambda r: (LEVELS.get(r["level"], 3), r.get("since") or 0))
        return out


def evaluate(s, sysinfo, disks_state, extra=None):
    """extra: {"baseline": {...}, "forecast": {pool: {...}}} fra serveren (kan mangle)."""
    out = []
    add = lambda lvl, key, **p: out.append({"level": lvl, "key": key, "params": p})
    if not s:
        return out
    psi = s.get("psi") or {}
    io60 = (psi.get("io") or {}).get("some60")
    if io60 is not None:
        if io60 >= 20:
            add("warning", "ins.io_pressure", pct=round(io60, 1))
        elif io60 >= 10:
            add("info", "ins.io_pressure", pct=round(io60, 1))
    iow = (s.get("cpu") or {}).get("iowait")
    if iow is not None and iow >= 20:
        add("warning", "ins.iowait", pct=round(iow, 1))
    mem60 = (psi.get("memory") or {}).get("some60")
    if mem60 is not None and mem60 >= 5:
        add("warning", "ins.mem_pressure", pct=round(mem60, 1))
    m = s.get("mem") or {}
    zr = s.get("zram") or []
    swapped = sum(z["orig"] for z in zr) if zr else m.get("swap_used", 0)
    swapin = (s.get("vm") or {}).get("swapin") or 0
    if swapped > 2 * 2**30 or (m.get("swap_total") and m.get("swap_used", 0) > 0.25 * m["swap_total"]):
        arc = (s.get("arc") or {}).get("size") or 0
        add("warning" if swapin > 50 else "info", "ins.swapping", swapped=swapped, arc=arc, swapin=round(swapin))
    oom = (s.get("vm") or {}).get("oom_kill")
    if oom:
        add("warning", "ins.oom", n=oom)
    a = s.get("arc") or {}
    if a.get("hit_total_pct") is not None and a["hit_total_pct"] < 80:
        add("info", "ins.arc_low", pct=round(a["hit_total_pct"], 1))
    l2 = s.get("l2")
    if l2 and l2.get("hit_total_pct") is not None and l2.get("size", 0) > 10 * 2**30 and l2["hit_total_pct"] < 15:
        add("info", "ins.l2_low", pct=round(l2["hit_total_pct"], 1), read=l2.get("read_total"),
            written=l2.get("write_total"))
    zfs = (sysinfo or {}).get("zfs") or {}
    in_pool = set()
    for p in zfs.get("pools") or []:
        for v in p.get("vdevs") or []:
            if v.get("disk"):
                in_pool.add(v["disk"])
        if p.get("state") and p["state"] != "ONLINE":
            add("critical", "ins.pool_state", pool=p["name"], state=p["state"])
        if p.get("errors"):
            add("warning", "ins.pool_errors", pool=p["name"], n=p["errors"])
        cap = p.get("cap")
        if isinstance(cap, (int, float)):
            if cap >= 90:
                add("critical", "ins.pool_full", pool=p["name"], pct=cap)
            elif cap >= 80:
                add("warning", "ins.pool_full", pool=p["name"], pct=cap)
        sc = p.get("scan")
        if not sc or not sc.get("end"):
            if not (sc and sc.get("state") == "SCANNING"):
                add("info", "ins.scrub_never", pool=p["name"])
        elif sc.get("function") == "SCRUB" and time.time() - sc["end"] > 35 * 86400:
            add("info", "ins.scrub_old", pool=p["name"], days=int((time.time() - sc["end"]) / 86400))
        if sc and sc.get("state") == "SCANNING":
            add("info", "ins.scrub_running", pool=p["name"], pct=round(sc.get("pct") or 0, 1))
    sysdisk = (sysinfo or {}).get("system_disk")
    if zfs.get("available"):
        for d in (sysinfo or {}).get("disks") or []:
            if d["name"] not in in_pool and d["name"] != sysdisk:
                add("info", "ins.unused_disk", disk=d["name"], model=d.get("model"), size=d.get("size"))
    for u in (sysinfo or {}).get("failed_units") or []:
        add("warning", "ins.failed_unit", unit=u["unit"])
    for x in s.get("sensors") or []:
        if x["chip"] == "k10temp" and x["kind"] == "temp" and x["value"] >= 90:
            add("warning", "ins.cpu_hot", temp=round(x["value"]))
    # Hvem bruger diskene?
    apps = s.get("apps") or []
    disks = s.get("disks") or {}
    total_io = sum((d.get("read") or 0) + (d.get("write") or 0) for d in disks.values())
    app_io = [(ap["app"], (ap.get("read") or 0) + (ap.get("write") or 0)) for ap in apps]
    app_io.sort(key=lambda x: -x[1])
    if app_io and total_io > 20e6 and app_io[0][1] > 0.5 * total_io:
        add("info", "ins.top_io_app", app=app_io[0][0], rate=app_io[0][1], pct=round(100 * app_io[0][1] / total_io))
    for name, d in disks.items():
        if d.get("util") is not None and d["util"] >= 90:
            add("warning", "ins.disk_busy", disk=name, pct=round(d["util"]))
    for ap in apps:
        if (ap.get("cpu") or 0) >= 200:
            add("info", "ins.app_cpu", app=ap["app"], pct=round(ap["cpu"]))
        if (ap.get("restarts") or 0) >= 5:
            add("warning", "ins.app_restarts", app=ap["app"], n=ap["restarts"])
        if ap.get("health") == "unhealthy":
            add("warning", "ins.app_unhealthy", app=ap["app"])
    tcp = s.get("tcp") or {}
    if (tcp.get("retrans_pct") or 0) > 2 and (tcp.get("outsegs") or 0) > 100:
        add("info", "ins.tcp_retrans", pct=round(tcp["retrans_pct"], 1))
    for n, v in (s.get("net") or {}).items():
        if v.get("kind") == "physical" and v.get("state") == "up" and v.get("speed") and v["speed"] < 1000:
            add("info", "ins.link_slow", iface=n, speed=v["speed"])
    for st in (disks_state or {}).values():
        if st.get("status") in ("warning", "critical"):
            reasons = [r for r in st.get("reasons") or [] if r["level"] in ("warning", "critical")]
            add(st["status"], "ins.disk_health", disk=st.get("dev"), model=st.get("model"),
                reason=reasons[0] if reasons else None)
        t = st.get("test") or {}
        if t.get("running"):
            add("info", "ins.test_running", disk=st.get("dev"), pct=t.get("progress"))
    extra = extra or {}
    # Usædvanligt i forhold til det normale på dette tidspunkt.
    for what, b in (extra.get("baseline") or {}).items():
        if not b.get("unusual"):
            continue
        if what == "temp":
            add("info", "ins.unusual_temp", what=what, now=round(b["now"], 1), normal=round(b["normal"], 1),
                diff=round(b["now"] - b["normal"]), basis=b["basis"])
        else:
            add("info", "ins.unusual", what=what, now=b["now"], normal=b["normal"], basis=b["basis"],
                factor=round(b["now"] / b["normal"], 1) if b["normal"] > 0 else None,
                fmt={"cpu": "pct", "power": "w"}.get(what, "rate"))
    # Poolen bliver fuld.
    for pool, fc in (extra.get("forecast") or {}).items():
        d = (fc or {}).get("d100")
        if d is not None and d < 365:
            add("warning" if d < 90 else "info", "ins.pool_forecast", pool=pool, eta=int(d),
                d90=int(fc["d90"]) if fc.get("d90") is not None else None)
    order = {"critical": 0, "warning": 1, "info": 2}
    out.sort(key=lambda r: order.get(r["level"], 3))
    return out
