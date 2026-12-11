"""Diskhelbred: SMART-aflæsning, fortolkning pr. leverandør, status og trend.

Alle tekster til brugeren returneres som (nøgle, parametre), så UI'et kan
oversætte dem (i18n). Status: ok, warning, critical, unknown, standby.
"""

import json
import re
import time

import host

# --- Modeller ------------------------------------------------------------------
# (regex på model, familie, garanti i år, workload-rating TB/år, NAS-disk, SMR)
MODEL_DB = [
    (r"^ST\d+VN\d", "Seagate IronWolf", 3, 180, True, False),
    (r"^ST\d+N[ET]\d", "Seagate IronWolf Pro", 5, 300, True, False),
    (r"^ST\d+NM\d", "Seagate Exos", 5, 550, True, False),
    (r"^ST\d+VX\d", "Seagate SkyHawk", 3, 180, False, False),
    (r"^ST\d+DM00[4-9]", "Seagate BarraCuda", 2, 55, False, True),
    (r"^ST\d+DM\d", "Seagate BarraCuda", 2, 55, False, False),
    (r"^WDC? ?WD\d+EFAX", "WD Red (SMR)", 3, 180, True, True),
    (r"^WDC? ?WD\d+EF[RZP]X", "WD Red Plus", 3, 180, True, False),
    (r"^WDC? ?WD\d+(FFBX|FFWX|KFBX|KFGX)", "WD Red Pro", 5, 300, True, False),
    (r"^WDC? ?WD\d+PURZ", "WD Purple", 3, 180, False, False),
    (r"^WDC? ?WD\d+EAZX|^WDC? ?WD\d+EZAZ", "WD Blue/Elements", 2, 55, False, False),
    (r"^(WDC )?WUH\d|^(HGST )?HUH\d|^WDC? ?WUS\d", "WD Ultrastar", 5, 550, True, False),
    (r"^TOSHIBA (HDWG|MG|N300)|^(HDWG|MG\d)", "Toshiba N300/MG", 3, 180, True, False),
]

# ATA-attributter, der i Backblazes data hænger sammen med fejl.
CRITICAL_COUNTERS = {5: "reallocated", 187: "uncorrectable", 188: "cmd_timeout",
                     197: "pending", 198: "offline_uncorrectable"}
LOAD_CYCLE_RATING = 600000
# Tællere, der typisk stammer fra én hændelse (kabel, strøm, brat nedlukning). Står de stille
# i mindst STABLE_AFTER sekunder, er de kun en oplysning. Stiger de, advarer trends().
STABLE_OK = {"cmd_timeout"}
STABLE_AFTER = 48 * 3600


def model_info(model):
    m = (model or "").strip()
    for rx, fam, war, wl, nas, smr in MODEL_DB:
        if re.search(rx, m, re.I):
            return {"family": fam, "warranty_years": war, "workload_tb_year": wl, "nas": nas, "smr": smr}
    return None


def vendor_of(model, vendor=""):
    s = f"{vendor} {model}".upper()
    if s.strip().startswith("ST") or "SEAGATE" in s or re.match(r"^ST\d", (model or "").upper()):
        return "seagate"
    if "WDC" in s or (model or "").upper().startswith(("WD", "WUH", "WUS")) or "WESTERN" in s or "HGST" in s:
        return "wd"
    if "TOSHIBA" in s:
        return "toshiba"
    return "other"


# --- Aflæsning -----------------------------------------------------------------


def smartctl(dev, args, timeout=60):
    rc, out, err = host.run(["smartctl", "-j"] + args + [f"/dev/{dev}"], timeout=timeout)
    data = None
    try:
        data = json.loads(out) if out.strip() else None
    except ValueError:
        data = None
    return rc, data, err


def read_smart(dev, wake=False):
    """Fuld SMART-aflæsning. Vækker ikke en disk i standby, medmindre wake=True."""
    args = ["-x"] if wake else ["-x", "-n", "standby"]
    rc, data, err = smartctl(dev, args)
    if rc == 127:
        return {"error": "smartctl_missing"}
    if data is None:
        return {"error": "no_output", "rc": rc, "stderr": err[:300]}
    msgs = " ".join(m.get("string", "") for m in (data.get("smartctl") or {}).get("messages", []))
    if "STANDBY" in msgs.upper() or "SLEEP" in msgs.upper():
        return {"standby": True, "raw": data}
    return {"raw": data, "rc": rc}


def read_farm(dev):
    rc, data, _ = smartctl(dev, ["-l", "farm"], timeout=60)
    if not data:
        return None
    for k, v in data.items():
        if "farm" in k.lower() and isinstance(v, dict):
            return v
    return None


def flatten(d, prefix=""):
    out = {}
    if isinstance(d, dict):
        for k, v in d.items():
            out.update(flatten(v, f"{prefix}{k}."))
    elif isinstance(d, list):
        for i, v in enumerate(d[:50]):
            out.update(flatten(v, f"{prefix}{i}."))
    else:
        out[prefix.rstrip(".")] = d
    return out


def farm_summary(farm):
    """Udvalgte FARM-felter fundet ud fra navnene (strukturen varierer)."""
    if not farm:
        return None
    flat = flatten(farm)
    num = {k: v for k, v in flat.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}

    def find(*patterns, agg="first"):
        vals = []
        for p in patterns:
            rx = re.compile(p, re.I)
            vals += [v for k, v in num.items() if rx.search(k)]
            if vals and agg == "first":
                return vals[0]
        if not vals:
            return None
        return sum(vals) if agg == "sum" else max(vals)

    sectors_w = find(r"logical_sectors_written$", r"sectors_written$")
    sectors_r = find(r"logical_sectors_read$", r"sectors_read$")
    # Nøgler fra smartctl 7.4 (seagate_farm_log), fx page_4_environment_statistics.highest_temp.
    # max_temp/min_temp er diskens specifikation, ikke målte værdier.
    return {
        "power_on_hours": find(r"power_on_hours$"),
        "head_flight_hours": find(r"head_flight_hours$", r"head_flying_hours$"),
        "bytes_written": sectors_w * 512 if sectors_w else None,
        "bytes_read": sectors_r * 512 if sectors_r else None,
        "max_temp": find(r"environment\w*\.highest_temp$", r"\.highest_temp$"),
        "min_temp": find(r"environment\w*\.lowest_temp$"),
        "temp_limit": find(r"environment\w*\.max_temp$"),
        "over_temp_time": find(r"over_temp_time$"),
        "shock_events": find(r"shock", r"g_sense|gsense", agg="sum"),
        "reallocated_sectors": find(r"error_statistics\.number_of_reallocated_sectors$", r"reallocat\w*sectors$"),
        "realloc_candidates": find(r"error_statistics\.number_of_reallocated_candidate_sectors$"),
        "unrecoverable": find(r"number_of_unrecoverable_read_errors$"),
        "read_recovery": find(r"number_of_read_recovery_attempts$"),
        "fields": len(flat),
    }


# --- Fortolkning ---------------------------------------------------------------


def first_int(s):
    m = re.match(r"\s*(\d+)", str(s or ""))
    return int(m.group(1)) if m else None


def ata_attrs(raw, vendor):
    out = {}
    for a in ((raw.get("ata_smart_attributes") or {}).get("table") or []):
        aid = a.get("id")
        rv = (a.get("raw") or {}).get("value", 0)
        rs = (a.get("raw") or {}).get("string", "")
        counter = first_int(rs)
        if counter is None:
            counter = rv
        extra = None
        if vendor == "seagate" and aid in (1, 7, 195):
            # Pakket 48-bit: øverste 16 bit er fejl, nederste 32 er operationer.
            counter = rv >> 32
            extra = {"ops": rv & 0xFFFFFFFF}
        if aid == 188 and vendor == "seagate" and rv > 0xFFFF and counter == rv:
            counter = rv & 0xFFFF
        if aid in (190, 194):
            counter = rv & 0xFF
        out[aid] = {
            "id": aid, "name": a.get("name"), "value": a.get("value"), "worst": a.get("worst"),
            "thresh": a.get("thresh"), "raw": rv, "raw_string": rs, "counter": counter,
            "when_failed": a.get("when_failed") or "", "prefailure": (a.get("flags") or {}).get("prefailure", False),
            "extra": extra,
        }
    return out


def summarize(dev, res, disk_meta=None, farm=None):
    """Kort, ensartet oversigt over en disk (ATA eller NVMe)."""
    raw = res.get("raw") or {}
    meta = disk_meta or {}
    model = raw.get("model_name") or meta.get("model") or ""
    vendor = vendor_of(model, raw.get("model_family", ""))
    nvme = bool(raw.get("nvme_smart_health_information_log")) or dev.startswith("nvme")
    s = {
        "dev": dev, "model": model, "family": raw.get("model_family"), "serial": raw.get("serial_number") or meta.get("serial"),
        "firmware": raw.get("firmware_version"), "capacity": (raw.get("user_capacity") or {}).get("bytes") or meta.get("size"),
        "rpm": raw.get("rotation_rate"), "vendor": vendor, "nvme": nvme,
        "standby": bool(res.get("standby")), "error": res.get("error"),
        "smart_supported": (raw.get("smart_support") or {}).get("available", nvme),
        "smart_enabled": (raw.get("smart_support") or {}).get("enabled", nvme),
        "passed": (raw.get("smart_status") or {}).get("passed"),
        "temp": (raw.get("temperature") or {}).get("current"),
        "power_on_hours": (raw.get("power_on_time") or {}).get("hours"),
        "power_cycles": raw.get("power_cycle_count"),
        "info": model_info(model),
        "interface_speed": ((raw.get("interface_speed") or {}).get("current") or {}).get("string"),
        "test": test_status(raw),
        "tests_supported": tests_supported(raw, nvme),
        "selftest_log": selftest_log(raw),
        "t": time.time(),
    }
    sct = raw.get("ata_sct_temperature_history") or {}
    st = raw.get("temperature") or {}
    s["temp_lifetime_max"] = st.get("lifetime_max") or sct.get("lifetime_max")
    s["temp_lifetime_min"] = st.get("lifetime_min")
    s["temp_limit"] = st.get("op_limit_max") or sct.get("op_limit_max") or (70 if nvme else 60)
    if nvme:
        h = raw.get("nvme_smart_health_information_log") or {}
        s["nvme_health"] = {
            "critical_warning": h.get("critical_warning", 0), "percentage_used": h.get("percentage_used"),
            "available_spare": h.get("available_spare"), "spare_threshold": h.get("available_spare_threshold"),
            "media_errors": h.get("media_errors", 0), "unsafe_shutdowns": h.get("unsafe_shutdowns", 0),
            "data_written": (h.get("data_units_written") or 0) * 512000,
            "data_read": (h.get("data_units_read") or 0) * 512000,
            "error_log_entries": h.get("num_err_log_entries", 0),
            "warning_temp_time": h.get("warning_temp_time", 0), "critical_comp_time": h.get("critical_comp_time", 0),
        }
        s["counters"] = {"media_errors": s["nvme_health"]["media_errors"],
                         "percentage_used": s["nvme_health"]["percentage_used"] or 0}
        s["bytes_written"] = s["nvme_health"]["data_written"]
        s["bytes_read"] = s["nvme_health"]["data_read"]
    else:
        attrs = ata_attrs(raw, vendor)
        s["attrs"] = list(attrs.values())
        c = lambda i: attrs[i]["counter"] if i in attrs else None
        s["counters"] = {name: c(i) for i, name in CRITICAL_COUNTERS.items() if c(i) is not None}
        if c(199) is not None:
            s["counters"]["crc"] = c(199)
        if c(193) is not None:
            s["load_cycles"] = c(193)
        if c(4) is not None:
            s["start_stops"] = c(4)
        if c(1) is not None and vendor == "seagate":
            s["counters"]["read_errors"] = c(1)
        if c(7) is not None and vendor == "seagate":
            s["counters"]["seek_errors"] = c(7)
        # Workload: device statistics (logiske sektorer) eller attribut 241/242.
        ds = devstat(raw)
        s["bytes_written"] = ds.get("written") or ((attrs[241]["raw"] * 512) if 241 in attrs else None)
        s["bytes_read"] = ds.get("read") or ((attrs[242]["raw"] * 512) if 242 in attrs else None)
        s["errors_logged"] = ((raw.get("ata_smart_error_log") or {}).get("extended") or {}).get("count") or \
            ((raw.get("ata_smart_error_log") or {}).get("summary") or {}).get("count") or 0
    if farm:
        s["farm"] = farm_summary(farm)
        if s["farm"] and s["farm"].get("bytes_written"):
            s["bytes_written"] = s["bytes_written"] or s["farm"]["bytes_written"]
    return s


def devstat(raw):
    out = {}
    for page in ((raw.get("ata_device_statistics") or {}).get("pages") or []):
        for t in page.get("table") or []:
            n = (t.get("name") or "").lower()
            if n == "logical sectors written":
                out["written"] = (t.get("value") or 0) * 512
            elif n == "logical sectors read":
                out["read"] = (t.get("value") or 0) * 512
    return out


def tests_supported(raw, nvme):
    if not raw:
        return []
    if nvme:
        oac = (raw.get("nvme_optional_admin_commands") or {})
        sup = oac.get("self_test") if isinstance(oac, dict) else None
        if sup is None:
            sup = "nvme_self_test_log" in raw
        return ["short", "long"] if sup else []
    cap = ((raw.get("ata_smart_data") or {}).get("capabilities") or {})
    if not cap.get("self_tests_supported", True):
        return []
    kinds = ["short", "long"]
    if cap.get("conveyance_self_test_supported"):
        kinds.append("conveyance")
    return kinds


def test_status(raw):
    """Kørende test: {'running': bool, 'remaining': %, 'progress': %, 'eta_min': ...}."""
    st = (raw.get("ata_smart_data") or {}).get("self_test") or {}
    if st:
        status = st.get("status") or {}
        val = status.get("value", 0)
        running = (val >> 4) == 15
        rem = status.get("remaining_percent")
        polling = st.get("polling_minutes") or {}
        return {"running": running, "remaining": rem if running else None,
                "progress": (100 - rem) if running and rem is not None else None,
                "last": status.get("string"), "passed": status.get("passed"),
                "minutes": {"short": polling.get("short"), "long": polling.get("extended"),
                            "conveyance": polling.get("conveyance")}}
    nv = raw.get("nvme_self_test_log") or {}
    if nv:
        op = (nv.get("current_self_test_operation") or {}).get("value", 0)
        pct = nv.get("current_self_test_completion_percent")
        return {"running": op != 0, "progress": pct if op else None,
                "remaining": (100 - pct) if op and pct is not None else None,
                "last": None, "minutes": {"short": 2, "long": None}}
    return {"running": False}


def selftest_log(raw):
    out = []
    t = (((raw.get("ata_smart_self_test_log") or {}).get("extended") or {}).get("table")
         or ((raw.get("ata_smart_self_test_log") or {}).get("standard") or {}).get("table") or [])
    for e in t[:25]:
        st = e.get("status") or {}
        out.append({"type": (e.get("type") or {}).get("string"), "result": st.get("string"),
                    "passed": st.get("passed"), "hours": e.get("lifetime_hours"), "lba": e.get("lba"),
                    "remaining": st.get("remaining_percent")})
    for e in ((raw.get("nvme_self_test_log") or {}).get("table") or [])[:25]:
        r = e.get("self_test_result") or {}
        out.append({"type": (e.get("self_test_code") or {}).get("string"), "result": r.get("string"),
                    "passed": r.get("value") == 0, "hours": e.get("power_on_hours"), "lba": e.get("lba")})
    return out


# --- Status, regler og trend --------------------------------------------------

LEVELS = {"ok": 0, "unknown": 0, "standby": 0, "warning": 1, "critical": 2}


def evaluate(s, history=None):
    """Returnerer (status, [ (niveau, nøgle, params) ]).

    history: liste af (ts, counters) for samme disk, ældste først.
    """
    reasons = []
    add = lambda lvl, key, **p: reasons.append({"level": lvl, "key": key, "params": p})
    if s.get("error"):
        return "unknown", [{"level": "unknown", "key": "dh.err." + s["error"], "params": {}}]
    if s.get("standby") and not s.get("counters"):
        return "standby", []
    if s.get("passed") is False:
        add("critical", "dh.smart_failed")
    for a in s.get("attrs") or []:
        if a.get("thresh") and a.get("value") is not None and a["value"] <= a["thresh"] and a["thresh"] > 0:
            add("critical", "dh.attr_below_thresh", name=a["name"], id=a["id"], value=a["value"], thresh=a["thresh"])
        elif a.get("when_failed") == "past":
            add("warning", "dh.attr_failed_past", name=a["name"], id=a["id"])
    log = s.get("selftest_log") or []
    if log and log[0].get("passed") is False and "abort" not in (log[0].get("result") or "").lower() \
            and "interrupt" not in (log[0].get("result") or "").lower():
        add("critical", "dh.selftest_failed", type=log[0].get("type"), result=log[0].get("result"), lba=log[0].get("lba"))
    c = s.get("counters") or {}
    if s.get("nvme"):
        h = s.get("nvme_health") or {}
        if h.get("critical_warning"):
            add("critical", "dh.nvme_critical_warning", value=h["critical_warning"])
        if h.get("available_spare") is not None and h.get("spare_threshold") is not None \
                and h["available_spare"] <= h["spare_threshold"]:
            add("critical", "dh.nvme_spare", spare=h["available_spare"], thresh=h["spare_threshold"])
        if (h.get("percentage_used") or 0) >= 100:
            add("critical", "dh.nvme_worn", pct=h["percentage_used"])
        elif (h.get("percentage_used") or 0) >= 80:
            add("warning", "dh.nvme_wear", pct=h["percentage_used"])
        if h.get("media_errors"):
            add("warning", "dh.nvme_media_errors", n=h["media_errors"])
    else:
        now = time.time()
        for name in CRITICAL_COUNTERS.values():
            v = c.get(name)
            if not v:
                continue
            if name in STABLE_OK and _unchanged_since(history or [], name, v, now - STABLE_AFTER):
                add("info", "dh.counter_stable." + name, n=v)
            else:
                add("warning", "dh.counter." + name, n=v)
    temp, limit = s.get("temp"), s.get("temp_limit") or 60
    if temp is not None:
        if temp >= limit:
            add("critical", "dh.temp_over_limit", temp=temp, limit=limit)
        elif temp >= (55 if s.get("nvme") else 50):
            add("warning", "dh.temp_high", temp=temp)
    info = s.get("info") or {}
    if info.get("smr"):
        add("info", "dh.smr", family=info.get("family"))
    if info and not info.get("nas"):
        add("info", "dh.not_nas", family=info.get("family"))
    if s.get("load_cycles") and s["load_cycles"] > LOAD_CYCLE_RATING * 0.8:
        add("warning", "dh.load_cycles", n=s["load_cycles"], rating=LOAD_CYCLE_RATING)
    poh = s.get("power_on_hours")
    if info.get("warranty_years") and poh and poh > info["warranty_years"] * 8766:
        add("info", "dh.out_of_warranty", years=round(poh / 8766, 1), warranty=info["warranty_years"])
    if info.get("workload_tb_year") and poh and poh > 720:
        tb = ((s.get("bytes_written") or 0) + (s.get("bytes_read") or 0)) / 1e12
        per_year = tb / (poh / 8766)
        s["workload_tb_year"] = round(per_year, 1)
        if per_year > info["workload_tb_year"]:
            add("warning", "dh.workload_high", tb=round(per_year), rating=info["workload_tb_year"])
    # Trend
    for t in trends(c, history or []):
        add(t["level"], t["key"], **t["params"])
    level = max((LEVELS.get(r["level"], 0) for r in reasons), default=0)
    status = {0: "ok", 1: "warning", 2: "critical"}[level]
    return status, reasons


def _unchanged_since(history, name, value, before):
    """Sandt, hvis tælleren har haft samme værdi i alle punkter, og det ældste er fra før `before`."""
    pts = [(ts, cnt[name]) for ts, cnt in history if cnt and cnt.get(name) is not None]
    return bool(pts) and pts[0][0] <= before and all(v == value for _, v in pts)


def trends(current, history):
    """Vækst i fejl-tællere over 7 og 30 dage."""
    out = []
    if not history:
        return out
    now = time.time()
    for name in list(CRITICAL_COUNTERS.values()) + ["crc", "media_errors"]:
        cur = current.get(name)
        if cur is None:
            continue
        for days in (1, 7, 30):
            old = None
            for ts, cnt in history:
                if ts >= now - days * 86400:
                    old = (cnt or {}).get(name)
                    break
            if old is not None and cur > old:
                growth = cur - old
                lvl = "warning"
                if name in ("pending", "uncorrectable", "offline_uncorrectable", "media_errors") and days <= 7:
                    lvl = "critical" if growth >= 10 else "warning"
                out.append({"level": lvl, "key": "dh.rising", "params": {"counter": name, "n": growth, "days": days}})
                break
    return out


def counter_growth(current, history, now=None):
    """Hvor hurtigt fejltællerne stiger, til visning.

    Der findes ingen afprøvet metode til at forudsige en diskfejl ud fra de normaliserede
    SMART-værdier (Backblaze, Google 2007, Seagate). Det, der virker, er at holde øje med
    fejltællerne, og en tæller, der stiger, betyder mere end en, der står stille.

    history: [(ts, counters)], ældste først. Returnerer {navn: {...}} for tællere, der ikke er 0
    eller er ændret i perioden: value, d1/d7/d30 (vækst i vinduet, None uden historik),
    changed (første måling med den nuværende værdi, None hvis uændret), since (ældste måling)
    og series (sidste værdi pr. døgn).
    """
    now = now or time.time()
    out = {}
    for name, cur in (current or {}).items():
        if name == "percentage_used" or cur is None:
            continue
        pts = [(ts, c[name]) for ts, c in history if c and c.get(name) is not None]
        if not pts or pts[-1][1] != cur or now - pts[-1][0] > 60:
            pts.append((now, cur))
        changed = None
        for i in range(len(pts) - 1, 0, -1):
            if pts[i][1] != pts[i - 1][1]:
                changed = pts[i][0]
                break
        if not cur and changed is None:
            continue

        def grew(days):
            if len(pts) < 2:
                return None
            old = next(v for ts, v in pts if ts >= now - days * 86400)
            return cur - old

        days = {}
        for ts, v in pts:
            days[int(ts // 86400)] = (ts, v)
        series = list(days.values())[-31:]
        if series[0] != pts[0] and len(days) <= 31:
            series.insert(0, pts[0])  # grafen starter ved første måling
        out[name] = {"value": cur, "d1": grew(1), "d7": grew(7), "d30": grew(30), "changed": changed,
                     "since": pts[0][0] if len(pts) > 1 else None,
                     "series": [[round(ts), v] for ts, v in series]}
    return out


def snapshot_for_db(s):
    """Lille udgave til historik (gemmes hver time uden udløb)."""
    return {
        "temp": s.get("temp"), "poh": s.get("power_on_hours"), "counters": s.get("counters"),
        "norm": {a["id"]: [a["value"], a["thresh"]] for a in s.get("attrs") or [] if a.get("prefailure")},
        "written": s.get("bytes_written"), "read": s.get("bytes_read"),
        "nvme_used": (s.get("nvme_health") or {}).get("percentage_used"),
    }
