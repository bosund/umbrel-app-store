"""Indsamling af målinger fra /proc, /sys og ZFS' kstat.

Hver parse_*-funktion tager tekst og returnerer tal, så de kan testes mod
udtræk fra en rigtig enhed. Sampler-klassen holder forrige måling og regner
hastigheder (pr. sekund) og procenter ud fra forskellen.
"""

import json
import functools
import os
import re
import time

import ec as ec_mod
import host
from host import PROC, hpath, read, read_host, read_int, listdir

SECTOR = 512

# --- Parsere -------------------------------------------------------------------


def parse_kstat(text):
    """ZFS kstat (navn type data) -> {navn: int}."""
    out = {}
    if not text:
        return out
    for line in text.splitlines()[2:]:
        parts = line.split()
        if len(parts) == 3:
            try:
                out[parts[0]] = int(parts[2])
            except ValueError:
                pass
    return out


def parse_proc_stat(text):
    cpus, extra = {}, {}
    for line in (text or "").splitlines():
        parts = line.split()
        if not parts:
            continue
        if parts[0].startswith("cpu"):
            vals = [int(x) for x in parts[1:]] + [0] * 10
            cpus[parts[0]] = {
                "user": vals[0] + vals[1], "system": vals[2], "idle": vals[3],
                "iowait": vals[4], "irq": vals[5] + vals[6], "steal": vals[7],
            }
        elif parts[0] in ("ctxt", "processes", "procs_running", "procs_blocked", "btime"):
            extra[parts[0]] = int(parts[1])
        elif parts[0] == "intr":
            extra["intr"] = int(parts[1])
    return cpus, extra


def parse_meminfo(text):
    out = {}
    for line in (text or "").splitlines():
        m = re.match(r"(\S+):\s+(\d+)(?:\s+kB)?", line)
        if m:
            out[m.group(1)] = int(m.group(2)) * (1024 if line.endswith("kB") else 1)
    return out


def parse_vmstat(text):
    out = {}
    for line in (text or "").splitlines():
        k, _, v = line.partition(" ")
        if k in ("pswpin", "pswpout", "pgmajfault", "pgfault", "oom_kill"):
            out[k] = int(v)
    return out


def parse_pressure(text):
    """PSI -> {'some': avg10, 'full': avg10, 'some60': ..}"""
    out = {}
    for line in (text or "").splitlines():
        parts = line.split()
        if not parts:
            continue
        kv = dict(p.split("=") for p in parts[1:])
        out[parts[0]] = float(kv.get("avg10", 0))
        out[parts[0] + "60"] = float(kv.get("avg60", 0))
        out[parts[0] + "300"] = float(kv.get("avg300", 0))
    return out


DISK_RX = re.compile(r"^(sd[a-z]+|nvme\d+n\d+|vd[a-z]+|hd[a-z]+|mmcblk\d+)$")


def parse_diskstats(text):
    out = {}
    for line in (text or "").splitlines():
        p = line.split()
        if len(p) < 14 or not DISK_RX.match(p[2]):
            continue
        out[p[2]] = {
            "rio": int(p[3]), "rsec": int(p[5]), "rticks": int(p[6]),
            "wio": int(p[7]), "wsec": int(p[9]), "wticks": int(p[10]),
            "inflight": int(p[11]), "ioticks": int(p[12]), "wticks_q": int(p[13]),
        }
    return out


def parse_netdev(text):
    out = {}
    for line in (text or "").splitlines()[2:]:
        name, _, rest = line.partition(":")
        v = rest.split()
        if len(v) < 16:
            continue
        out[name.strip()] = {
            "rx": int(v[0]), "rxp": int(v[1]), "rxerr": int(v[2]), "rxdrop": int(v[3]),
            "tx": int(v[8]), "txp": int(v[9]), "txerr": int(v[10]), "txdrop": int(v[11]),
        }
    return out


def parse_snmp(text):
    out = {}
    lines = (text or "").splitlines()
    for a, b in zip(lines[::2], lines[1::2]):
        ka, kb = a.split(), b.split()
        if ka and kb and ka[0] == kb[0]:
            out[ka[0].rstrip(":")] = {k: int(v) for k, v in zip(ka[1:], kb[1:]) if v.lstrip("-").isdigit()}
    return out


def parse_txgs(text, n=20):
    """Seneste afsluttede TXG'er: gennemsnitlig synk-tid (ms), dirty og skrevet."""
    rows = []
    for line in (text or "").splitlines()[1:]:
        p = line.split()
        if len(p) >= 12 and p[2] == "C":
            rows.append({"ndirty": int(p[3]), "nwritten": int(p[5]), "stime": int(p[11]), "otime": int(p[8])})
    rows = rows[-n:]
    if not rows:
        return None
    return {
        "sync_ms": sum(r["stime"] for r in rows) / len(rows) / 1e6,
        "sync_max_ms": max(r["stime"] for r in rows) / 1e6,
        "dirty": sum(r["ndirty"] for r in rows) / len(rows),
        "written": sum(r["nwritten"] for r in rows) / len(rows),
        "interval_s": sum(r["otime"] for r in rows) / len(rows) / 1e9,
    }


def parse_objset(text):
    d = parse_kstat(text)
    name = None
    for line in (text or "").splitlines():
        p = line.split()
        if len(p) == 3 and p[0] == "dataset_name":
            name = p[2]
    return name, d


def parse_cgroup_kv(text):
    out = {}
    for line in (text or "").splitlines():
        p = line.split()
        if len(p) == 2 and p[1].isdigit():
            out[p[0]] = int(p[1])
    return out


def parse_io_stat(text):
    r = w = 0
    for line in (text or "").splitlines():
        for kv in line.split()[1:]:
            k, _, v = kv.partition("=")
            if k == "rbytes":
                r += int(v)
            elif k == "wbytes":
                w += int(v)
    return r, w


def app_from_container(name):
    """bosund-stash_server_1 -> (bosund-stash, server)."""
    name = name.lstrip("/")
    m = re.match(r"^(.+?)_([^_]+)_\d+$", name)
    if m:
        return m.group(1), m.group(2)
    return name, ""


# --- Statiske/langsomme oplysninger -------------------------------------------


# Chips, hvor en aflæsning sender en kommando til hardwaren (NVMe-controller, RAM-modulets
# temperaturchip over SMBus). De vækker enheden og tager op til 20 ms, så de læses sjældnere.
SLOW_CHIPS = {"nvme", "spd5118", "jc42", "drivetemp"}


def hwmon(cache=None, refresh_slow=True):
    """Alle hwmon-sensorer: [{chip, label, kind, value, max, crit, min}].
    cache (dict): seneste værdier for de langsomme chips, som genbruges, når refresh_slow er False."""
    base = hpath("/sys/class/hwmon")
    out = []
    for h in listdir(base):
        d = os.path.join(base, h)
        chip = (read(os.path.join(d, "name")) or h).strip()
        slow = chip in SLOW_CHIPS and cache is not None
        if slow and not refresh_slow and h in cache:
            out.extend(dict(x) for x in cache[h])
            continue
        start = len(out)
        dev = os.path.realpath(os.path.join(d, "device"))
        devname = os.path.basename(dev) if os.path.exists(dev) else ""
        files = set(listdir(d))
        for f in sorted(files):
            m = re.match(r"^(temp|fan|in|power|curr)(\d+)_(input|average)$", f)
            if not m:
                continue
            kind, idx = m.group(1), m.group(2)
            if m.group(3) == "average" and f"{kind}{idx}_input" in files:
                continue
            raw = read_int(os.path.join(d, f))
            if raw is None:
                continue
            scale = {"temp": 1000, "in": 1000, "curr": 1000, "power": 1e6, "fan": 1}[kind]
            label = (read(os.path.join(d, f"{kind}{idx}_label")) or "").strip()
            item = {"id": f"{h}.{kind}{idx}", "chip": chip, "dev": devname, "kind": kind,
                    "label": label, "value": raw / scale}
            for lim in ("max", "crit", "min"):
                v = read_int(os.path.join(d, f"{kind}{idx}_{lim}"))
                if v is not None and abs(v) < 10**9:
                    item[lim] = v / scale
            out.append(item)
        if slow:
            cache[h] = [dict(x) for x in out[start:]]
    return out


def nvme_hwmon_map():
    """nvme-hwmon -> nvmeXnY via device-link."""
    out = {}
    base = hpath("/sys/class/hwmon")
    for h in listdir(base):
        dev = os.path.realpath(os.path.join(base, h, "device"))
        name = os.path.basename(dev)
        if name.startswith("nvme"):
            out[h] = name
    return out


def net_meta():
    base = hpath("/sys/class/net")
    out = {}
    for i in listdir(base):
        d = os.path.join(base, i)
        out[i] = {
            "speed": read_int(os.path.join(d, "speed")),
            "state": (read(os.path.join(d, "operstate")) or "").strip(),
            "mtu": read_int(os.path.join(d, "mtu")),
            "mac": (read(os.path.join(d, "address")) or "").strip(),
            "virtual": not os.path.exists(os.path.join(d, "device")),
        }
    return out


def cpu_freqs():
    base = hpath("/sys/devices/system/cpu")
    out = {}
    for c in listdir(base):
        if re.match(r"^cpu\d+$", c):
            v = read_int(os.path.join(base, c, "cpufreq", "scaling_cur_freq"))
            if v:
                out[c] = v / 1000.0  # MHz
    return out


@functools.lru_cache(maxsize=1)
def cpu_model():
    for line in (read(PROC + "/cpuinfo") or "").splitlines():
        if line.startswith("model name"):
            return line.split(":", 1)[1].strip()
    return ""


def gpu_info():
    out = []
    base = hpath("/sys/class/drm")
    for c in listdir(base):
        if not re.match(r"^card\d+$", c):
            continue
        d = os.path.join(base, c, "device")
        busy = read_int(os.path.join(d, "gpu_busy_percent"))
        if busy is None:
            continue
        g = {"card": c, "busy": busy,
             "vram_used": read_int(os.path.join(d, "mem_info_vram_used")),
             "vram_total": read_int(os.path.join(d, "mem_info_vram_total")),
             "gtt_used": read_int(os.path.join(d, "mem_info_gtt_used"))}
        for h in listdir(os.path.join(d, "hwmon")):
            hd = os.path.join(d, "hwmon", h)
            p = read_int(os.path.join(hd, "power1_input")) or read_int(os.path.join(hd, "power1_average"))
            if p is not None:
                g["power"] = p / 1e6
            t = read_int(os.path.join(hd, "temp1_input"))
            if t is not None:
                g["temp"] = t / 1000
            f = read_int(os.path.join(hd, "freq1_input"))
            if f is not None:
                g["freq_mhz"] = f / 1e6
        # En integreret Radeon (APU) måler effekt for hele chippen (PPT), ikke kun grafikken.
        # Den må ikke lægges oven i RAPL-pakken, ellers tælles strømmen to gange.
        g["integrated"] = bool(g["vram_total"] is not None and g["vram_total"] <= 4 << 30 and "Radeon" in cpu_model())
        out.append(g)
    return out


def rapl_energy():
    """[(navn, energy_uj, max_range)] for RAPL-pakker."""
    base = hpath("/sys/class/powercap")
    out = []
    for z in listdir(base):
        if re.match(r"^[a-z-]+rapl:\d+$", z):
            d = os.path.join(base, z)
            e = read_int(os.path.join(d, "energy_uj"))
            if e is not None:
                out.append(((read(os.path.join(d, "name")) or z).strip(), e,
                            read_int(os.path.join(d, "max_energy_range_uj"), 2**32)))
    return out


def zram():
    out = []
    base = hpath("/sys/block")
    for z in listdir(base):
        if z.startswith("zram"):
            mm = (read(os.path.join(base, z, "mm_stat")) or "").split()
            if len(mm) >= 3:
                out.append({"dev": z, "disksize": read_int(os.path.join(base, z, "disksize"), 0),
                            "orig": int(mm[0]), "compr": int(mm[1]), "mem": int(mm[2])})
    return out


def block_meta():
    """Diskmodel, rotation og størrelse fra sysfs."""
    out = {}
    base = hpath("/sys/block")
    for b in listdir(base):
        if not DISK_RX.match(b):
            continue
        d = os.path.join(base, b)
        out[b] = {
            "size": read_int(os.path.join(d, "size"), 0) * SECTOR,
            "rotational": read_int(os.path.join(d, "queue", "rotational"), 0) == 1,
            "model": (read(os.path.join(d, "device", "model")) or "").strip(),
        }
    return out


# --- Containere ----------------------------------------------------------------

_container_cache = {}


def containers():
    """Kørende containere fra cgroups + config.v2.json: {id: {...}}."""
    out = {}
    # systemd-driver (umbrelOS): system.slice/docker-<id>.scope. cgroupfs-driver: docker/<id>.
    for base, rx in ((hpath("/sys/fs/cgroup/system.slice"), r"^docker-([0-9a-f]{64})\.scope$"),
                     (hpath("/sys/fs/cgroup/docker"), r"^([0-9a-f]{64})$")):
        for d in listdir(base):
            m = re.match(rx, d)
            if m:
                cid = m.group(1)
                out[cid] = dict(_container_info(cid), cgroup=os.path.join(base, d))
    return out


def _container_info(cid, max_age=30):
    c = _container_cache.get(cid)
    now = time.time()
    if c and now - c["_t"] < max_age:
        return c
    cfg = {}
    txt = read_host(f"/var/lib/docker/containers/{cid}/config.v2.json")
    if txt:
        try:
            cfg = json.loads(txt)
        except ValueError:
            cfg = {}
    name = (cfg.get("Name") or cid[:12]).lstrip("/")
    app, svc = app_from_container(name)
    state = cfg.get("State") or {}
    health = (state.get("Health") or {}).get("Status")
    info = {"_t": now, "id": cid, "name": name, "app": app, "service": svc,
            "image": (cfg.get("Config") or {}).get("Image", ""),
            "started": state.get("StartedAt"), "health": health,
            "restarts": cfg.get("RestartCount", 0), "running": state.get("Running", True)}
    _container_cache[cid] = info
    return info


# --- Sampler -------------------------------------------------------------------


class Sampler:
    """Måler hvert sekund (hvert 30. sekund, når ingen ser med) og regner forskelle ud."""

    def __init__(self, pool_names_fn=lambda: []):
        self.prev = {}
        self.prev_t = None
        self.pool_names_fn = pool_names_fn
        self.slow = {}
        self.slow_t = 0
        self.hw_cache = {}
        self.hw_t = 0
        self.ec = ec_mod.N5Ec()
        self.ec_cache = []
        self.slow_sensor_s = 5  # sættes af serveren: 5 s, når siden er åben, ellers 60 s
        self.cpu_model = cpu_model()
        self.ncpu = os.cpu_count() or 1

    def _rate(self, key, value, dt):
        old = self.prev.get(key)
        self.prev[key] = value
        if old is None or dt <= 0 or value < old:
            return None
        return (value - old) / dt

    def sample(self):
        now = time.time()
        dt = (now - self.prev_t) if self.prev_t else 0
        self.prev_t = now
        s = {"t": now}
        r = lambda k, v: self._rate(k, v, dt)

        # CPU
        cpus, extra = parse_proc_stat(read(PROC + "/stat"))
        cpu = {}
        for name, v in cpus.items():
            tot = sum(v.values())
            prev = self.prev.get("cpu:" + name)
            self.prev["cpu:" + name] = (tot, v)
            if prev and tot > prev[0]:
                d = tot - prev[0]
                cpu[name] = {k: round(100.0 * (v[k] - prev[1][k]) / d, 2) for k in v}
                cpu[name]["busy"] = round(100 - cpu[name]["idle"], 2)
        s["cpu"] = cpu.get("cpu", {})
        s["cores"] = [cpu[k] for k in sorted((k for k in cpu if k != "cpu"), key=lambda x: int(x[3:]))]
        s["freq"] = cpu_freqs()
        s["sched"] = {"ctxt": r("ctxt", extra.get("ctxt", 0)), "intr": r("intr", extra.get("intr", 0)),
                      "forks": r("forks", extra.get("processes", 0)),
                      "running": extra.get("procs_running"), "blocked": extra.get("procs_blocked")}
        s["boot"] = extra.get("btime")
        la = (read(PROC + "/loadavg") or "0 0 0 0/0").split()
        s["load"] = [float(x) for x in la[:3]]
        s["tasks"] = int(la[3].split("/")[1]) if "/" in la[3] else None
        up = (read(PROC + "/uptime") or "0").split()
        s["uptime"] = float(up[0])

        # Hukommelse
        mi = parse_meminfo(read(PROC + "/meminfo"))
        arc = parse_kstat(read(PROC + "/spl/kstat/zfs/arcstats"))
        arc_size = arc.get("size", 0)
        total = mi.get("MemTotal", 0)
        avail = mi.get("MemAvailable", 0)
        s["mem"] = {
            "total": total, "free": mi.get("MemFree", 0), "available": avail,
            "used": max(0, total - avail - (arc_size if arc else 0)) if arc else total - avail,
            "arc": arc_size, "cached": mi.get("Cached", 0), "buffers": mi.get("Buffers", 0),
            "slab": mi.get("Slab", 0), "dirty": mi.get("Dirty", 0), "writeback": mi.get("Writeback", 0),
            "committed": mi.get("Committed_AS", 0), "commit_limit": mi.get("CommitLimit", 0),
            "shmem": mi.get("Shmem", 0), "anon": mi.get("AnonPages", 0),
            "swap_total": mi.get("SwapTotal", 0), "swap_free": mi.get("SwapFree", 0),
            "swap_used": mi.get("SwapTotal", 0) - mi.get("SwapFree", 0),
            "hugepages": mi.get("HugePages_Total", 0),
        }
        vm = parse_vmstat(read(PROC + "/vmstat"))
        s["vm"] = {"swapin": r("pswpin", vm.get("pswpin", 0)), "swapout": r("pswpout", vm.get("pswpout", 0)),
                   "majflt": r("pgmajfault", vm.get("pgmajfault", 0)), "oom_kill": vm.get("oom_kill", 0)}
        s["zram"] = zram()
        s["psi"] = {k: parse_pressure(read(f"{PROC}/pressure/{k}")) for k in ("cpu", "memory", "io")}

        # ZFS
        if arc:
            hits, miss = arc.get("hits", 0), arc.get("misses", 0)
            dh, dm = r("arc_h", hits), r("arc_m", miss)
            ddh = r("arc_dh", arc.get("demand_data_hits", 0) + arc.get("demand_metadata_hits", 0))
            ddm = r("arc_dm", arc.get("demand_data_misses", 0) + arc.get("demand_metadata_misses", 0))
            l2h, l2m = r("l2_h", arc.get("l2_hits", 0)), r("l2_m", arc.get("l2_misses", 0))
            s["arc"] = {
                "size": arc_size, "target": arc.get("c", 0), "max": arc.get("c_max", 0), "min": arc.get("c_min", 0),
                "data": arc.get("data_size", 0), "metadata": arc.get("metadata_size", 0),
                "mru": arc.get("mru_size", 0), "mfu": arc.get("mfu_size", 0),
                "dnode": arc.get("dnode_size", 0), "hdr": arc.get("hdr_size", 0),
                "hits_total": hits, "misses_total": miss,
                "hit_total_pct": 100.0 * hits / (hits + miss) if hits + miss else None,
                "hits": dh, "misses": dm,
                "hit_pct": (100.0 * dh / (dh + dm)) if dh is not None and dm is not None and dh + dm > 0 else None,
                "demand_hit_pct": (100.0 * ddh / (ddh + ddm)) if ddh is not None and ddm is not None and ddh + ddm > 0 else None,
                "mru_hits_total": arc.get("mru_hits", 0), "mfu_hits_total": arc.get("mfu_hits", 0),
                # Bytes smidt ud af ARC pr. sekund.
                "evict": r("arc_ev", arc.get("evict_l2_cached", 0) + arc.get("evict_l2_eligible", 0)
                           + arc.get("evict_l2_ineligible", 0)),
                "memory_throttle": arc.get("memory_throttle_count", 0),
            }
            l2size = arc.get("l2_size", 0)
            s["l2"] = None
            if l2size or arc.get("l2_hits", 0):
                l2t_h, l2t_m = arc.get("l2_hits", 0), arc.get("l2_misses", 0)
                s["l2"] = {
                    "size": l2size, "asize": arc.get("l2_asize", 0),
                    "hits": l2h, "misses": l2m,
                    "hit_pct": (100.0 * l2h / (l2h + l2m)) if l2h is not None and l2m is not None and l2h + l2m > 0 else None,
                    "hit_total_pct": 100.0 * l2t_h / (l2t_h + l2t_m) if l2t_h + l2t_m else None,
                    "read_total": arc.get("l2_read_bytes", 0), "write_total": arc.get("l2_write_bytes", 0),
                    "read": r("l2_rb", arc.get("l2_read_bytes", 0)), "write": r("l2_wb", arc.get("l2_write_bytes", 0)),
                    "errors": arc.get("l2_io_error", 0) + arc.get("l2_cksum_bad", 0),
                }
            zf = parse_kstat(read(PROC + "/spl/kstat/zfs/zfetchstats"))
            ph, pm = r("zf_h", zf.get("hits", 0)), r("zf_m", zf.get("misses", 0))
            s["prefetch"] = {
                "hit_total_pct": 100.0 * zf.get("hits", 0) / (zf.get("hits", 0) + zf.get("misses", 0)) if zf.get("hits", 0) + zf.get("misses", 0) else None,
                "hit_pct": (100.0 * ph / (ph + pm)) if ph is not None and pm is not None and ph + pm > 0 else None,
            }
            zil = parse_kstat(read(PROC + "/spl/kstat/zfs/zil"))
            s["zil"] = {"commits": r("zil_c", zil.get("zil_commit_count", 0))}
            s["pools_io"] = {}
            for pool in self.pool_names_fn():
                pdir = f"{PROC}/spl/kstat/zfs/{pool}"
                rb = wb = ro = wo = 0
                for f in listdir(pdir):
                    if f.startswith("objset-"):
                        _, d = parse_objset(read(os.path.join(pdir, f)))
                        rb += d.get("nread", 0)
                        wb += d.get("nwritten", 0)
                        ro += d.get("reads", 0)
                        wo += d.get("writes", 0)
                tx = parse_txgs(read(os.path.join(pdir, "txgs")))
                s["pools_io"][pool] = {
                    "read": r(f"p_rb:{pool}", rb), "write": r(f"p_wb:{pool}", wb),
                    "rops": r(f"p_ro:{pool}", ro), "wops": r(f"p_wo:{pool}", wo),
                    "state": (read(os.path.join(pdir, "state")) or "").strip(),
                    "txg": tx,
                }
        else:
            s["arc"] = None
            s["l2"] = None

        # Diske
        disks = {}
        meta = self.slow.get("block") or {}
        for name, d in parse_diskstats(read(PROC + "/diskstats")).items():
            rio, wio = r(f"d_ri:{name}", d["rio"]), r(f"d_wi:{name}", d["wio"])
            rb, wb = r(f"d_rs:{name}", d["rsec"] * SECTOR), r(f"d_ws:{name}", d["wsec"] * SECTOR)
            busy = r(f"d_t:{name}", d["ioticks"])
            ticks = r(f"d_tk:{name}", d["rticks"] + d["wticks"])
            q = r(f"d_q:{name}", d["wticks_q"])
            ios = (rio or 0) + (wio or 0)
            disks[name] = {
                "read": rb, "write": wb, "rops": rio, "wops": wio,
                "util": min(100.0, busy / 10.0) if busy is not None else None,
                "await": (ticks / ios) if ticks is not None and ios > 0 else (0 if ticks is not None else None),
                "queue": (q / 1000.0) if q is not None else None,
                "inflight": d["inflight"],
                "rotational": meta.get(name, {}).get("rotational"),
                "model": meta.get(name, {}).get("model"),
                "size": meta.get(name, {}).get("size"),
            }
        s["disks"] = disks

        # Netværk (værtens namespace)
        nmeta = self.slow.get("net") or {}
        nets = {}
        for name, d in parse_netdev(read(PROC + "/1/net/dev")).items():
            if name == "lo":
                continue
            m = nmeta.get(name, {})
            nets[name] = {
                "rx": r(f"n_rx:{name}", d["rx"]), "tx": r(f"n_tx:{name}", d["tx"]),
                "rxp": r(f"n_rxp:{name}", d["rxp"]), "txp": r(f"n_txp:{name}", d["txp"]),
                "rx_total": d["rx"], "tx_total": d["tx"],
                "errors": d["rxerr"] + d["txerr"], "drops": d["rxdrop"] + d["txdrop"],
                "speed": m.get("speed") if (m.get("speed") or 0) > 0 else None,
                "state": m.get("state"), "mtu": m.get("mtu"),
                "kind": _iface_kind(name, m),
            }
        s["net"] = nets
        snmp = parse_snmp(read(PROC + "/1/net/snmp"))
        tcp = snmp.get("Tcp", {})
        s["tcp"] = {"estab": tcp.get("CurrEstab"), "retrans": r("tcp_re", tcp.get("RetransSegs", 0)),
                    "outsegs": r("tcp_out", tcp.get("OutSegs", 0)),
                    "active": r("tcp_ao", tcp.get("ActiveOpens", 0)), "passive": r("tcp_po", tcp.get("PassiveOpens", 0))}
        if s["tcp"]["retrans"] is not None and s["tcp"]["outsegs"]:
            s["tcp"]["retrans_pct"] = 100.0 * s["tcp"]["retrans"] / s["tcp"]["outsegs"]

        # Sensorer, strøm og GPU
        refresh = now - self.hw_t >= self.slow_sensor_s
        sensors = hwmon(self.hw_cache, refresh)
        if refresh:
            self.hw_t = now
            self.ec_cache = self.ec.sample()  # Minisforum N5: blæsere og EC-temperaturer
        sensors.extend(dict(x) for x in self.ec_cache)
        nvmap = self.slow.get("nvme_hwmon") or {}
        for x in sensors:
            h = x["id"].split(".")[0]
            if h in nvmap:
                x["disk"] = nvmap[h]
        s["sensors"] = sensors
        power = {}
        for name, e, rng in rapl_energy():
            old = self.prev.get("rapl:" + name)
            self.prev["rapl:" + name] = e
            if old is not None and dt > 0:
                de = e - old if e >= old else e + rng - old
                power[name] = de / 1e6 / dt
        s["power"] = power
        s["gpu"] = gpu_info()

        # Apps (containere fra cgroups)
        apps = {}
        for cid, c in containers().items():
            cg = c["cgroup"]
            cs = parse_cgroup_kv(read(os.path.join(cg, "cpu.stat")))
            mem = read_int(os.path.join(cg, "memory.current"), 0)
            ms = parse_cgroup_kv(read(os.path.join(cg, "memory.stat")))
            rb, wb = parse_io_stat(read(os.path.join(cg, "io.stat")))
            cpu_pct = r(f"c_cpu:{cid}", cs.get("usage_usec", 0))
            procs = (read(os.path.join(cg, "cgroup.procs")) or "").split()
            nrx = ntx = None
            if procs:
                nd = parse_netdev(read(f"{PROC}/{procs[0]}/net/dev"))
                if "eth0" in nd or any(k.startswith("eth") for k in nd):
                    rx = sum(v["rx"] for k, v in nd.items() if k != "lo")
                    tx = sum(v["tx"] for k, v in nd.items() if k != "lo")
                    nrx, ntx = r(f"c_rx:{cid}", rx), r(f"c_tx:{cid}", tx)
            ctr = {
                "id": cid[:12], "name": c["name"], "service": c["service"], "image": c["image"],
                "health": c["health"], "restarts": c["restarts"], "started": c["started"],
                "cpu": (cpu_pct / 1e4) if cpu_pct is not None else None,  # usec/s -> % af én kerne
                "mem": max(0, mem - ms.get("inactive_file", 0)), "mem_cache": ms.get("file", 0),
                "read": r(f"c_rb:{cid}", rb), "write": r(f"c_wb:{cid}", wb),
                "read_total": rb, "write_total": wb,
                "rx": nrx, "tx": ntx, "procs": len(procs),
            }
            a = apps.setdefault(c["app"], {"app": c["app"], "containers": []})
            a["containers"].append(ctr)
        for a in apps.values():
            cs = a["containers"]
            for k in ("cpu", "mem", "read", "write", "rx", "tx", "procs"):
                vals = [c[k] for c in cs if c[k] is not None]
                a[k] = sum(vals) if vals else None
            a["health"] = "unhealthy" if any(c["health"] == "unhealthy" for c in cs) else (
                "healthy" if any(c["health"] == "healthy" for c in cs) else None)
            a["restarts"] = sum(c["restarts"] or 0 for c in cs)
        for k in list(self.prev):
            if k.startswith("c_") and k.split(":", 1)[1] not in _container_cache:
                del self.prev[k]
        s["apps"] = sorted(apps.values(), key=lambda a: -(a["cpu"] or 0))

        # Langsomme metadata hvert 30. sekund
        if now - self.slow_t > 30:
            self.slow = {"net": net_meta(), "block": block_meta(), "nvme_hwmon": nvme_hwmon_map()}
            self.slow_t = now
        return s


def _iface_kind(name, meta):
    if name.startswith("veth"):
        return "veth"
    if name.startswith(("br-", "docker")):
        return "bridge"
    if name.startswith(("tailscale", "wg", "tun")):
        return "vpn"
    if meta.get("virtual"):
        return "virtual"
    return "physical"


# --- Processer -----------------------------------------------------------------


class ProcessSampler:
    """Proceslisten med CPU % og I/O-hastighed siden sidste kald."""

    def __init__(self):
        self.prev = {}
        self.prev_t = None
        self.users = {}
        self.users_t = 0
        self.clk = os.sysconf("SC_CLK_TCK") if hasattr(os, "sysconf") else 100
        self.page = os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096

    def _users(self):
        if time.time() - self.users_t > 300:
            u = {}
            for line in (read_host("/etc/passwd") or "").splitlines():
                p = line.split(":")
                if len(p) > 2:
                    u[p[2]] = p[0]
            self.users, self.users_t = u, time.time()
        return self.users

    def sample(self, detail=True):
        now = time.time()
        dt = now - self.prev_t if self.prev_t else 0
        users = self._users()
        boot = 0
        for line in (read(PROC + "/stat") or "").splitlines():
            if line.startswith("btime"):
                boot = int(line.split()[1])
        # PID -> container via cgroup.procs (virker også, når containeren har sit
        # eget cgroup-namespace og /proc/<pid>/cgroup derfor er relativ).
        pid_ctr = {}
        for cid, c in containers().items():
            for pid in (read(os.path.join(c["cgroup"], "cgroup.procs")) or "").split():
                pid_ctr[pid] = c
        out, cur = [], {}
        for pid in os.listdir(PROC):
            if not pid.isdigit():
                continue
            st = read(f"{PROC}/{pid}/stat")
            if not st:
                continue
            rp = st.rfind(")")
            comm = st[st.find("(") + 1:rp]
            f = st[rp + 2:].split()
            if len(f) < 22:
                continue
            ticks = int(f[11]) + int(f[12])
            io = read(f"{PROC}/{pid}/io") or ""
            rb = wb = 0
            for line in io.splitlines():
                if line.startswith("read_bytes:"):
                    rb = int(line.split()[1])
                elif line.startswith("write_bytes:"):
                    wb = int(line.split()[1])
            uid = None
            for line in (read(f"{PROC}/{pid}/status") or "").splitlines():
                if line.startswith("Uid:"):
                    uid = line.split()[1]
                    break
            cur[pid] = (ticks, rb, wb)
            prev = self.prev.get(pid)
            cpu = rr = wr = None
            if prev and dt > 0:
                cpu = 100.0 * (ticks - prev[0]) / self.clk / dt
                rr, wr = (rb - prev[1]) / dt, (wb - prev[2]) / dt
            c = pid_ctr.get(pid)
            p = {
                "pid": int(pid), "ppid": int(f[1]), "name": comm, "state": f[0],
                "user": users.get(uid, uid), "nice": int(f[16]), "threads": int(f[17]),
                "start": boot + int(f[19]) / self.clk, "rss": int(f[21]) * self.page,
                "cpu": cpu, "read": rr, "write": wr, "read_total": rb, "write_total": wb,
                "app": c["app"] if c else None, "container": c["name"] if c else None,
                "kthread": int(f[1]) == 2 or pid == "2",
            }
            if detail:
                cmd = (read(f"{PROC}/{pid}/cmdline") or "").replace("\0", " ").strip()
                p["cmd"] = cmd[:500]
                try:
                    p["fds"] = len(os.listdir(f"{PROC}/{pid}/fd"))
                except OSError:
                    p["fds"] = None
            out.append(p)
        self.prev, self.prev_t = cur, now
        return out
