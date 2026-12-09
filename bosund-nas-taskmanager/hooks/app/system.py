"""Oplysninger, der hentes med værtens programmer (zpool, zfs, lsblk, systemctl,
smbstatus, dmesg). Køres sjældnere end Sampler, i en baggrundstråd."""

import json
import os
import platform
import re
import time

import host


def _json(args, timeout=30):
    rc, out, _ = host.run(args, timeout=timeout)
    if rc != 0 or not out.strip():
        return None
    try:
        return json.loads(out)
    except ValueError:
        return None


def resolve_dev(path):
    """/dev/disk/by-umbrel-id/...-part2 -> ('sda2', 'sda')."""
    if not path:
        return None, None
    name = os.path.basename(path)
    p = host.hpath(path)
    for _ in range(5):
        try:
            target = os.readlink(p)
        except OSError:
            break
        name = os.path.basename(target)
        p = os.path.join(os.path.dirname(p), target)
    return name, parent_disk(name)


def parent_disk(part):
    if not part:
        return None
    m = re.match(r"^(nvme\d+n\d+)(p\d+)?$", part)
    if m:
        return m.group(1)
    m = re.match(r"^(mmcblk\d+)(p\d+)?$", part)
    if m:
        return m.group(1)
    m = re.match(r"^([a-z]+?)(\d+)?$", part)
    return m.group(1) if m else part


def _walk_vdevs(vdevs, cls, out):
    for name, v in (vdevs or {}).items():
        c = v.get("class") or cls
        if v.get("vdev_type") in ("disk", "file"):
            part, disk = resolve_dev(v.get("path"))
            out.append({
                "name": name, "class": c, "type": v.get("vdev_type"), "state": v.get("state"),
                "part": part, "disk": disk,
                "alloc": v.get("alloc_space"), "size": v.get("total_space"),
                "read_errors": v.get("read_errors", 0), "write_errors": v.get("write_errors", 0),
                "checksum_errors": v.get("checksum_errors", 0), "slow_ios": v.get("slow_ios", 0),
            })
        if v.get("vdevs"):
            _walk_vdevs(v["vdevs"], c, out)


def parse_pools(status, listing):
    pools = []
    for name, p in ((status or {}).get("pools") or {}).items():
        vdevs = []
        _walk_vdevs(p.get("vdevs"), "normal", vdevs)
        for k in ("special", "dedup", "logs", "l2cache", "spares"):
            if p.get(k):
                _walk_vdevs(p[k], k, vdevs)
        props = (((listing or {}).get("pools") or {}).get(name) or {}).get("properties") or {}
        pv = lambda k: (props.get(k) or {}).get("value")
        scan = p.get("scan_stats") or {}
        pool = {
            "name": name, "state": p.get("state"), "status": p.get("status"), "action": p.get("action"),
            "size": pv("size"), "alloc": pv("allocated"), "free": pv("free"),
            "frag": pv("fragmentation"), "cap": pv("capacity"), "dedup": pv("dedupratio"),
            "health": pv("health") or p.get("state"), "errors": p.get("error_count", 0),
            "vdevs": vdevs, "scan": _scan(scan) if scan else None,
        }
        pools.append(pool)
    return pools


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _scan(s):
    total = _num(s.get("to_examine")) or 0
    done = _num(s.get("examined")) or _num(s.get("issued")) or 0
    return {
        "function": s.get("function"), "state": s.get("state"),
        "start": _num(s.get("start_time")), "end": _num(s.get("end_time")),
        "pct": 100.0 * done / total if total else None,
        "errors": _num(s.get("errors")) or 0, "processed": _num(s.get("processed")),
        "rate": _num(s.get("rate")) if s.get("rate") is not None else None,
    }


IOSTAT_COLS = ["alloc", "free", "rops", "wops", "rbw", "wbw", "tw_r", "tw_w", "dw_r", "dw_w",
               "sq_r", "sq_w", "aq_r", "aq_w", "scrub", "trim", "rebuild"]


def parse_iostat(text):
    """zpool iostat -Hpvl -> {navn: {...}} med ventetider i ms."""
    out = {}
    for line in (text or "").splitlines():
        p = line.split("\t")
        if len(p) < 15:
            continue
        row = {}
        for k, v in zip(IOSTAT_COLS, p[1:]):
            try:
                row[k] = int(v)
            except ValueError:
                row[k] = None
        for k in ("tw_r", "tw_w", "dw_r", "dw_w", "sq_r", "sq_w", "aq_r", "aq_w", "scrub"):
            if row.get(k) is not None:
                row[k] = row[k] / 1e6
        out[p[0].strip()] = row
    return out


def zfs_info():
    status = _json(["zpool", "status", "-j", "--json-int", "-p"])
    listing = _json(["zpool", "list", "-j", "--json-int", "-p"])
    pools = parse_pools(status, listing)
    rc, out, _ = host.run(["zfs", "list", "-Hp", "-t", "filesystem,volume",
                           "-o", "name,used,avail,refer,compressratio,mountpoint,recordsize,compression"])
    datasets = []
    for line in out.splitlines() if rc == 0 else []:
        p = line.split("\t")
        if len(p) >= 8:
            datasets.append({"name": p[0], "used": _num(p[1]), "avail": _num(p[2]), "refer": _num(p[3]),
                             "ratio": _num(p[4]), "mount": p[5], "recordsize": _num(p[6]), "compression": p[7]})
    rc, out, _ = host.run(["zfs", "list", "-Hp", "-t", "snapshot", "-o", "name,used"])
    snaps = [l.split("\t") for l in out.splitlines()] if rc == 0 else []
    return {
        "available": status is not None, "pools": pools, "datasets": datasets,
        "snapshots": {"count": len(snaps), "used": sum(_num(s[1]) or 0 for s in snaps if len(s) > 1)},
    }


def zfs_iostat():
    rc, out, _ = host.run(["zpool", "iostat", "-Hpvl", "-y", "5", "1"], timeout=20)
    return parse_iostat(out) if rc == 0 else {}


def zfs_events(limit=60):
    rc, out, _ = host.run(["zpool", "events", "-H"], timeout=15)
    if rc != 0:
        return []
    ev = []
    for line in out.splitlines():
        # "Dec  9 2026 09:10:20.737327499<TAB>sysevent.fs.zfs.config_sync"
        when, _, cls = line.rpartition("\t")
        if cls.strip():
            ev.append({"time": " ".join(when.split()).rsplit(".", 1)[0], "class": cls.strip()})
    ev = [e for e in ev if not e["class"].startswith(("sysevent.fs.zfs.history_event", "sysevent.fs.zfs.config_sync"))]
    return ev[-limit:]


def disks():
    """Alle fysiske diske med partitioner (lsblk)."""
    data = _json(["lsblk", "-J", "-b", "-o", "NAME,SIZE,TYPE,ROTA,MODEL,SERIAL,TRAN,FSTYPE,MOUNTPOINT,VENDOR,REV"])
    out = []
    for d in (data or {}).get("blockdevices", []):
        if d.get("type") != "disk" or d["name"].startswith(("zram", "loop", "sr")):
            continue
        out.append({
            "name": d["name"], "size": d.get("size"), "rotational": bool(d.get("rota")),
            "model": (d.get("model") or "").strip(), "serial": (d.get("serial") or "").strip(),
            "tran": d.get("tran"), "vendor": (d.get("vendor") or "").strip(), "rev": d.get("rev"),
            "parts": [{"name": c["name"], "size": c.get("size"), "fstype": c.get("fstype"),
                       "mount": c.get("mountpoint")} for c in d.get("children") or []],
        })
    return out


def system_disk_name(disk_list):
    for d in disk_list:
        for p in d["parts"]:
            if (p.get("mount") or "").startswith("/run/rugix/mounts/system") or p.get("mount") == "/":
                return d["name"]
    return None


def failed_units():
    rc, out, _ = host.run(["systemctl", "list-units", "--state=failed", "--no-legend", "--plain", "--no-pager"])
    units = []
    for line in out.splitlines() if rc in (0, 1) else []:
        p = line.split(None, 4)
        if p:
            units.append({"unit": p[0], "desc": p[4] if len(p) > 4 else ""})
    return units


def smb_sessions():
    rc, out, _ = host.run(["smbstatus", "-j"], timeout=15)
    if rc == 127:
        return None
    try:
        d = json.loads(out)
    except ValueError:
        return {"sessions": [], "shares": [], "files": []}
    sessions = [{"user": s.get("username"), "machine": s.get("remote_machine"), "host": s.get("hostname"),
                 "version": s.get("session_dialect"), "encrypted": (s.get("encryption") or {}).get("degree")}
                for s in (d.get("sessions") or {}).values()]
    shares = [{"share": t.get("service"), "machine": t.get("machine"), "connected": t.get("connected_at")}
              for t in (d.get("tcons") or {}).values()]
    files = []
    for f in (d.get("open_files") or {}).values():
        opens = list((f.get("opens") or {}).values())
        files.append({"path": f.get("service_path", "") + "/" + f.get("filename", ""),
                      "user": (opens[0].get("uid") if opens else None),
                      "mode": (opens[0].get("access_mask") or {}).get("text") if opens else None})
    return {"sessions": sessions, "shares": shares, "files": files[:200]}


def ssh_sessions():
    """Indloggede brugere fra systemd-logind (Debian 13 har ikke utmp/who)."""
    sessions = _json(["loginctl", "list-sessions", "--json=short"]) or []
    res = []
    for s in sessions:
        if s.get("class") != "user":
            continue
        rc, out, _ = host.run(["loginctl", "show-session", str(s["session"]), "-p", "RemoteHost",
                               "-p", "Service", "-p", "Timestamp", "-p", "Type"])
        props = dict(l.split("=", 1) for l in out.splitlines() if "=" in l) if rc == 0 else {}
        res.append({"user": s.get("user"), "tty": props.get("Service") or s.get("tty") or "",
                    "since": props.get("Timestamp", ""), "from": props.get("RemoteHost", "")})
    return res


def kernel_errors(limit=50):
    rc, out, _ = host.run(["dmesg", "--level=emerg,alert,crit,err", "-T", "--nopager"], timeout=15)
    if rc != 0:
        rc, out, _ = host.run(["dmesg", "--level=emerg,alert,crit,err", "-T"], timeout=15)
    lines = [l for l in out.splitlines() if l.strip()] if rc == 0 else []
    return group_kernel(lines)[-limit:]


def group_kernel(lines):
    """Samler gentagne kernebeskeder: [{time, first, msg, count}], ældste først."""
    groups = {}
    for line in lines:
        m = re.match(r"^\[([^\]]+)\]\s*(.*)$", line)
        when, msg = (m.group(1), m.group(2)) if m else ("", line)
        g = groups.pop(msg, None) or {"first": when, "msg": msg, "count": 0}
        g["time"] = when
        g["count"] += 1
        groups[msg] = g  # genindsæt, så rækkefølgen følger seneste forekomst
    return list(groups.values())


def os_info():
    rel = {}
    for line in (host.read_host("/etc/os-release") or "").splitlines():
        k, _, v = line.partition("=")
        rel[k] = v.strip('"')
    umbrel = (host.read_host("/opt/umbreld/package.json") or "")
    m = re.search(r'"version"\s*:\s*"([^"]+)"', umbrel)
    return {
        "os": rel.get("PRETTY_NAME"), "kernel": platform.release(),
        "hostname": (host.read_host("/etc/hostname") or "").strip(),
        "umbrel": m.group(1) if m else None,
    }


GALLERY = "https://getumbrel.github.io/umbrel-apps-gallery/{}/icon.svg"


def apps_meta():
    """Navn og ikon for installerede Umbrel-apps, fra deres umbrel-app.yml (samme
    regel for ikoner som umbreld: manifestets icon, ellers Umbrels galleri)."""
    import glob
    res = {}
    for f in glob.glob(host.hpath("/home/*/umbrel/app-data/*/umbrel-app.yml")):
        app_id = os.path.basename(os.path.dirname(f))
        try:
            with open(f, encoding="utf-8", errors="replace") as fh:
                head = fh.read(4096)
        except OSError:
            continue
        name = re.search(r"^name:\s*['\"]?(.+?)['\"]?\s*$", head, re.M)
        icon = re.search(r"^icon:\s*['\"]?(https?://\S+?)['\"]?\s*$", head, re.M)
        res[app_id] = {"name": name.group(1) if name else app_id,
                       "icon": icon.group(1) if icon else GALLERY.format(app_id)}
    return res


def own_version(app_id="bosund-nas-taskmanager"):
    """Appens version fra dens installerede umbrel-app.yml (Umbrel sætter ingen miljøvariabel).
    Filen skiftes kun ved en opdatering, som også genstarter containeren."""
    import glob
    for f in glob.glob(host.hpath(f"/home/*/umbrel/app-data/{app_id}/umbrel-app.yml")):
        try:
            with open(f, encoding="utf-8", errors="replace") as fh:
                m = re.search(r"^version:\s*['\"]?([^'\"\s]+)", fh.read(4096), re.M)
        except OSError:
            continue
        if m:
            return m.group(1)
    return ""


def collect_all():
    t = time.time()
    dl = disks()
    return {
        "t": t, "zfs": zfs_info(), "disks": dl, "system_disk": system_disk_name(dl),
        "failed_units": failed_units(), "ssh": ssh_sessions(), "os": os_info(),
        "apps_meta": apps_meta(),
    }
