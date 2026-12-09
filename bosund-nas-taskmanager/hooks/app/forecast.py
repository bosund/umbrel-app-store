"""Forudsigelser og normalniveau.

pool_forecast: hvornår poolen bliver fuld, ud fra medianen af den daglige vækst (robust over
for enkelte store flytninger, som ellers ville give et alt for kort svar).

baseline: hvad der er normalt for en måling på dette tidspunkt. Helst samme ugedag og time de
seneste uger; ellers samme time de seneste dage. Tiderne er værtens (UTC), men det er de samme
for alle dage, så sammenligningen holder.
"""

import statistics
import time

MIN_DAYS = 7  # så mange dages målinger, før der gives et bud på fyldning


def pool_forecast(rows, now=None):
    """rows: [(ts, alloc, size)] stigende. Returnerer dict eller None, hvis der ingen data er."""
    if not rows:
        return None
    now = now or time.time()
    days = {}
    for ts, alloc, size in rows:
        days[int(ts // 86400)] = (alloc, size)  # sidste måling pr. døgn
    keys = sorted(days)
    alloc, size = days[keys[-1]]
    out = {"alloc": alloc, "size": size, "days": len(keys)}
    if len(keys) < MIN_DAYS:
        return out
    # Vækst pr. døgn, delt ud på dagene imellem, hvis der mangler et døgn.
    deltas = []
    for a, b in zip(keys, keys[1:]):
        deltas.append((days[b][0] - days[a][0]) / (b - a))
    deltas = deltas[-30:]
    per_day = statistics.median(deltas)
    out["per_day"] = per_day
    if per_day <= 0 or not size:
        out["growing"] = False
        return out
    out["growing"] = True
    for pct in (80, 90, 100):
        target = size * pct / 100
        if alloc < target:
            out[f"d{pct}"] = round((target - alloc) / per_day, 1)
    return out


# Målinger, der sammenlignes med det normale: navn -> (gulv, regel). "ratio": mindst 3 gange
# det normale og mindst gulvet over; "diff": mindst gulvet over (temperaturer).
BASELINE_RULES = {
    "cpu": (25.0, "ratio"),        # procentpoint
    "disk": (30e6, "ratio"),       # B/s
    "net": (5e6, "ratio"),         # B/s
    "power": (15.0, "ratio"),      # W
    "temp": (12.0, "diff"),        # °C
}


def baseline_groups(sample, sensor_key):
    """Hvilke målinger hver gruppe består af (summeres)."""
    s = sample or {}
    groups = {"cpu": ["cpu.busy"]}
    disks = sorted((s.get("disks") or {}).keys())
    if disks:
        groups["disk"] = [f"disk.{d}.{k}" for d in disks for k in ("read", "write")]
    phys = sorted(n for n, v in (s.get("net") or {}).items() if v.get("kind") == "physical")
    if phys:
        groups["net"] = [f"net.{n}.{k}" for n in phys for k in ("rx", "tx")]
    power = sorted((s.get("power") or {}).keys())
    if power:
        groups["power"] = [f"power.{power[0]}"]
    cpu_t = next((x for x in s.get("sensors") or [] if x.get("chip") in ("k10temp", "coretemp") and x.get("kind") == "temp"), None)
    if cpu_t:
        groups["temp"] = ["sensor." + sensor_key(cpu_t)]
    return groups


def normal_value(rows, now=None):
    """rows: [(ts, v)] fra kvartersmålinger. Returnerer (median, basis, antal dage) eller None."""
    now = now or time.time()
    cur = time.gmtime(now)
    older = [(ts, v) for ts, v in rows if ts < now - 12 * 3600]
    same_hour = [(ts, v) for ts, v in older if time.gmtime(ts).tm_hour == cur.tm_hour]
    weekday = [(ts, v) for ts, v in same_hour if time.gmtime(ts).tm_wday == cur.tm_wday]
    n_week = len({int(ts // 86400) for ts, _ in weekday})
    if n_week >= 3:
        return statistics.median(v for _, v in weekday), "weekday", n_week
    n_days = len({int(ts // 86400) for ts, _ in same_hour})
    if n_days >= 4:
        return statistics.median(v for _, v in same_hour), "hour", n_days
    return None


_NORMAL_CACHE = {}
NORMAL_TTL = 900  # normalniveauet gælder pr. time, så det regnes kun om hvert kvarter


def compute_baseline(store, sample, sensor_key, now=None):
    """{gruppe: {now, normal, basis, days, unusual}}."""
    now = now or time.time()
    out = {}
    for name, names in baseline_groups(sample, sensor_key).items():
        cur = store.recent_sum(names, 300)
        key = (id(store), name, tuple(names))
        hit = _NORMAL_CACHE.get(key)
        if hit and now - hit[0] < NORMAL_TTL and int(hit[0] // 3600) == int(now // 3600):
            nv = hit[1]
        else:
            nv = normal_value(store.sums_15m(names, now - 36 * 86400), now)
            _NORMAL_CACHE[key] = (now, nv)
        if cur is None or nv is None:
            continue
        normal, basis, days = nv
        floor, rule = BASELINE_RULES[name]
        if rule == "ratio":
            unusual = cur >= 3 * max(normal, 0) and cur - normal >= floor
        else:
            unusual = cur - normal >= floor
        out[name] = {"now": cur, "normal": normal, "basis": basis, "days": days, "unusual": unusual}
    return out
