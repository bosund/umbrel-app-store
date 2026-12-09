"""Indsigt: regler, der i klar tekst fortæller, hvad der bremser eller truer NAS'en.

Returnerer [{level, key, params}], som UI'et oversætter. Niveauer: info, warning, critical.
"""

import time


def evaluate(s, sysinfo, disks_state):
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
    order = {"critical": 0, "warning": 1, "info": 2}
    out.sort(key=lambda r: order.get(r["level"], 3))
    return out
