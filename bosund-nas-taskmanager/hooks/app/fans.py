"""Blæserstyring for Minisforum N5-serien (eksperimentel, slået fra som standard).

Hver kanal kan stå på BIOS-automatik, en fast hastighed eller en kurve
(temperatur -> procent) med en valgt temperaturkilde. Sikkerhed:

- Manuel styring starter altid på 100 % og holder det i 10 sekunder.
- Ingen kanal kan sættes under MIN_PCT.
- Bliver kilden for varm (EMERGENCY), køres der 100 %.
- Mangler kilden (fejl, ikke standby), går kanalen tilbage til BIOS-automatik.
- Står en blæser med omdrejningsmåler stille, mens den burde køre, går
  kanalen tilbage til automatik og markeres som fejl, indtil indstillingerne
  gemmes igen.
- Når appen stopper (SIGTERM), eller styringen slås fra, sættes alle kanaler,
  appen har rørt, tilbage til automatik. Hvis appen dør uden at nå det, gør den
  det ved næste start (kanalerne huskes i en fil). En genstart af NAS'en sætter
  også altid alt tilbage til automatik.
"""

import json
import os
import re
import threading
import time
import traceback

import ec as ec_mod
import host
from host import hpath, listdir, read, read_int

TICK_S = 5
HDD_EVERY = 120   # smartctl -n standby, så diske i standby ikke vækkes
MIN_PCT = 20
START_HOLD_S = 10
HYST_C = 2        # sænk først, når temperaturen er 2 °C under
STEP_DOWN = 5     # højst 5 procentpoint ned pr. trin (5 s)
REFRESH_S = 60    # skriv værdien igen hvert minut, hvis EC'en selv har nulstillet
STALL_MIN_PCT = 30
STALL_GRACE_S = 20
STALL_COUNT = 3
EMERGENCY = {"cpu": 90, "gpu": 90, "nvme": 75, "hdd": 55}
SOURCES = ("cpu", "gpu", "nvme", "hdd")
MODES = ("auto", "fixed", "curve")
HAS_TACH = {"cpu_fan", "ssd_fan", "hdd_fan"}
FAN_NAME = {"cpu_fan": "CPU fan", "ssd_fan": "SSD fan", "hdd_fan": "HDD fans", "pcie_fan": "PCIe fan"}

DEFAULT_CURVES = {
    "cpu_fan": ("cpu", [[45, 30], [60, 45], [75, 70], [85, 100]]),
    "ssd_fan": ("nvme", [[40, 30], [50, 45], [60, 70], [70, 100]]),
    "hdd_fan": ("hdd", [[35, 30], [40, 45], [45, 70], [50, 100]]),
    "pcie_fan": ("cpu", [[45, 30], [60, 45], [75, 70], [85, 100]]),
}
DEFAULT = {"enabled": False, "channels": {
    ch: {"mode": "auto", "fixed": 60, "source": src, "curve": curve} for ch, (src, curve) in DEFAULT_CURVES.items()}}


def validate(cfg):
    """Returnerer en renset konfiguration eller kaster ValueError."""
    if not isinstance(cfg, dict):
        raise ValueError("config")
    out = {"enabled": bool(cfg.get("enabled")), "channels": {}}
    chans = cfg.get("channels") or {}
    for ch in ec_mod.CHANNELS:
        c = chans.get(ch) or DEFAULT["channels"][ch]
        mode, src = c.get("mode"), c.get("source")
        if mode not in MODES or src not in SOURCES:
            raise ValueError(f"{ch}: mode/source")
        fixed = int(c.get("fixed", 60))
        if not MIN_PCT <= fixed <= 100:
            raise ValueError(f"{ch}: fixed")
        curve = c.get("curve")
        if not isinstance(curve, list) or len(curve) != 4:
            raise ValueError(f"{ch}: curve")
        pts = []
        for p in curve:
            t, v = int(p[0]), int(p[1])
            if not (20 <= t <= 100 and MIN_PCT <= v <= 100):
                raise ValueError(f"{ch}: curve range")
            if pts and (t <= pts[-1][0] or v < pts[-1][1]):
                raise ValueError(f"{ch}: curve order")
            pts.append([t, v])
        out["channels"][ch] = {"mode": mode, "fixed": fixed, "source": src, "curve": pts}
    return out


def interp(curve, t):
    if t <= curve[0][0]:
        return curve[0][1]
    for (t0, v0), (t1, v1) in zip(curve, curve[1:]):
        if t <= t1:
            return round(v0 + (v1 - v0) * (t - t0) / (t1 - t0))
    return curve[-1][1]


def pct_to_raw(pct):
    return round(max(0, min(100, pct)) * 255 / 100)


# --- Temperaturkilder -----------------------------------------------------------

def hwmon_temps():
    """{'cpu': Tctl, 'gpu': edge, 'nvme': højeste Composite}."""
    base = hpath("/sys/class/hwmon")
    out, nvme = {}, []
    for h in listdir(base):
        d = os.path.join(base, h)
        name = (read(os.path.join(d, "name")) or "").strip()
        v = read_int(os.path.join(d, "temp1_input"))
        if v is None:
            continue
        if name == "k10temp" or name == "coretemp":
            out["cpu"] = v / 1000
        elif name == "amdgpu":
            out["gpu"] = v / 1000
        elif name == "nvme":
            nvme.append(v / 1000)
    if nvme:
        out["nvme"] = max(nvme)
    return out


def rotational_disks():
    out = []
    for dev in listdir(hpath("/sys/block")):
        if re.match(r"^sd[a-z]+$", dev) and (read(hpath(f"/sys/block/{dev}/queue/rotational")) or "").strip() == "1":
            out.append(dev)
    return out


def hdd_temps():
    """{disk: temperatur eller "standby" eller None} for alle harddiske."""
    out = {}
    for dev in rotational_disks():
        rc, txt, _ = host.run(["smartctl", "-n", "standby", "-j", "-A", f"/dev/{dev}"], timeout=20)
        try:
            j = json.loads(txt or "{}")
        except ValueError:
            j = {}
        t = (j.get("temperature") or {}).get("current")
        if isinstance(t, (int, float)) and 0 < t < 100:
            out[dev] = t
        elif "STANDBY" in (txt or "").upper() or (rc & 2 and "standby" in json.dumps(j).lower()):
            out[dev] = "standby"
        else:
            out[dev] = None
    return out


def hdd_temp(per_disk=None):
    """(højeste temperatur eller None, alle i standby?)."""
    d = hdd_temps() if per_disk is None else per_disk
    temps = [v for v in d.values() if isinstance(v, (int, float))]
    return (max(temps) if temps else None), (bool(d) and all(v == "standby" for v in d.values()))


class FanController:
    def __init__(self, store, notifier, ec, state_path):
        self.store, self.notifier, self.ec = store, notifier, ec
        self.state_path = state_path
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.st = {ch: self._blank() for ch in ec_mod.CHANNELS}
        self.temps = {}
        self.hdd = (None, False)
        self.hdd_disks = {}  # {disk: temperatur | "standby" | None} fra seneste aflæsning
        self.hdd_t = 0
        self.rpm = {}
        self.error = None
        self.ec_fails = 0
        self.stopping = False

    @staticmethod
    def _blank():
        return {"manual": False, "pct": None, "entered": 0, "changed": 0, "last_write": 0,
                "zero": 0, "fault": None, "reason": None, "target": None}

    def config(self):
        raw = self.store.settings().get("fans") or DEFAULT
        try:
            return validate(raw)
        except (ValueError, TypeError, KeyError):
            return validate(DEFAULT)

    def save(self, cfg):
        clean = validate(cfg)
        self.store.save_settings({"fans": clean})
        with self.lock:
            for s in self.st.values():
                s["fault"] = None
                s["zero"] = 0
        self.wake.set()
        return clean

    # --- Husk rørte kanaler -----------------------------------------------------
    def _persist(self):
        touched = [ch for ch, s in self.st.items() if s["manual"]]
        try:
            with open(self.state_path, "w", encoding="utf-8") as f:
                json.dump({"manual": touched}, f)
        except OSError:
            pass

    def recover(self):
        """Efter et nedbrud: sæt kanaler, appen havde rørt, tilbage til automatik."""
        try:
            with open(self.state_path, encoding="utf-8") as f:
                touched = json.load(f).get("manual") or []
        except (OSError, ValueError):
            return
        for ch in touched:
            if ch in ec_mod.AUTO_CMD:
                try:
                    self.ec.set_auto(ch)
                    print(f"fans: {ch} sat tilbage til automatik efter genstart", flush=True)
                except Exception as e:  # noqa: BLE001
                    # Ukendt hastighed i EC'en: prøv igen senere (_auto/release), og start på 100 %.
                    self.st[ch].update(manual=True, pct=None, entered=0)
                    print(f"fans: kunne ikke sætte {ch} til automatik: {e}", flush=True)
        self._persist()

    # --- Skrivning --------------------------------------------------------------
    def _auto(self, ch, reason=None):
        s = self.st[ch]
        if s["manual"]:
            self.ec.set_auto(ch)
            s["manual"] = False
            s["pct"] = None
            self._persist()
        s["reason"] = reason
        s["target"] = None

    def _write(self, ch, pct, now):
        s = self.st[ch]
        if not s["manual"]:
            # Registrér kanalen, før EC'en ændres: fejler skrivningen halvvejs, eller dør
            # processen, sætter release()/recover() den stadig tilbage til automatik.
            s["manual"] = True
            s["entered"] = now
            self._persist()
        try:
            self.ec.set_pwm(ch, pct_to_raw(pct))
        except Exception:
            s["pct"] = None  # ukendt værdi i EC'en: næste skrivning starter forfra på 100 %
            raise
        if pct != s["pct"]:
            s["changed"] = now
        s["pct"] = pct
        s["last_write"] = now

    def release(self):
        """Alle rørte kanaler tilbage til automatik (ved stop og når styringen slås fra)."""
        with self.lock:
            for ch in ec_mod.CHANNELS:
                try:
                    self._auto(ch)
                except Exception as e:  # noqa: BLE001
                    print(f"fans: kunne ikke sætte {ch} til automatik: {e}", flush=True)

    def shutdown(self):
        self.stopping = True  # en kørende tick skriver ikke mere
        got = self.lock.acquire(timeout=2)  # låsen holdes kun under korte EC-kald
        try:
            if any(s["manual"] for s in self.st.values()):
                self.release()
                print("fans: alle blæsere tilbage til automatik", flush=True)
        finally:
            if got:
                self.lock.release()

    # --- Løkken -----------------------------------------------------------------
    def run(self):
        if not self.ec.supported:
            return
        self.recover()
        while not self.stopping:
            try:
                self.tick(time.time())
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            self.wake.wait(TICK_S)
            self.wake.clear()

    def tick(self, now):
        cfg = self.config()
        if self.stopping:
            return
        if not cfg["enabled"]:
            with self.lock:
                if any(s["manual"] for s in self.st.values()):
                    self.release()
                for s in self.st.values():
                    s["target"] = None
            return
        # Kilderne læses uden låsen (smartctl kan tage op til 20 s pr. disk), så shutdown()
        # og /api/fans aldrig venter på dem.
        temps = hwmon_temps()
        need_hdd = any(c["mode"] != "auto" and c["source"] == "hdd" for c in cfg["channels"].values())
        if need_hdd and now - self.hdd_t >= HDD_EVERY:
            self.hdd_disks = hdd_temps()
            self.hdd = hdd_temp(self.hdd_disks)
            self.hdd_t = now
        if self.hdd[0] is not None:
            temps["hdd"] = self.hdd[0]
        try:
            rpm, err = self.ec.read_rpm(), None
        except Exception as e:  # noqa: BLE001
            rpm, err = None, f"{type(e).__name__}: {e}"
        with self.lock:
            if self.stopping:
                return
            self.temps = temps
            if err:
                self.ec_fails += 1
                self.error = err
                if self.ec_fails >= 3:
                    # Uden kontakt til EC'en kan vi ikke se blæserne: prøv at give dem tilbage til BIOS'en.
                    self.release()
                return
            self.rpm, self.ec_fails, self.error = rpm, 0, None
            for ch, c in cfg["channels"].items():
                try:
                    self._channel(ch, c, now)
                except Exception as e:  # noqa: BLE001
                    self.st[ch]["reason"] = "error"
                    self.error = f"{ch}: {type(e).__name__}: {e}"

    def _channel(self, ch, c, now):
        s = self.st[ch]
        if s["fault"]:
            self._auto(ch, "fault")
            return
        if c["mode"] == "auto":
            self._auto(ch)
            return
        src = c["source"]
        t = self.temps.get(src)
        asleep = t is None and src == "hdd" and self.hdd[1]  # alle harddiske sover
        if t is None and not asleep:
            # Uden temperatur virker nødstoppet ikke: BIOS'en overtager (også ved fast hastighed).
            self._auto(ch, "no_source")
            return
        if c["mode"] == "fixed":
            want = c["fixed"]
        else:
            want = c["curve"][0][1] if asleep else interp(c["curve"], t)
        reason = None
        if t is not None and t >= EMERGENCY[src]:
            want, reason = 100, "emergency"
        want = max(MIN_PCT, min(100, want))
        s["target"] = want
        s["reason"] = reason
        if not s["manual"] or s["pct"] is None:
            self._write(ch, 100, now)  # start altid på fuld fart (også når EC-værdien er ukendt)
            s["entered"] = now
            return
        if now - s["entered"] < START_HOLD_S:
            return
        cur = s["pct"] if s["pct"] is not None else 100
        if want < cur and reason is None:
            if c["mode"] == "curve" and t is not None:
                want = max(want, min(cur, interp(c["curve"], t + HYST_C)))
            want = max(want, cur - STEP_DOWN)
        if want != cur or now - s["last_write"] >= REFRESH_S:
            self._write(ch, want, now)
        # Står blæseren stille?
        if ch in HAS_TACH and cur >= STALL_MIN_PCT and now - s["changed"] >= STALL_GRACE_S:
            r = self.rpm.get(ch)
            s["zero"] = s["zero"] + 1 if r == 0 else 0
            if s["zero"] >= STALL_COUNT:
                s["fault"] = "stalled"
                self._auto(ch, "fault")
                self.notifier.event("warning", "ev.fan_stalled", {"fan": FAN_NAME[ch], "pct": cur})
                print(f"fans: {ch} står stille ved {cur} %, tilbage til automatik", flush=True)

    def view(self):
        cfg = self.config()
        with self.lock:
            return {"supported": self.ec.supported, "board": self.ec.board, "config": cfg,
                    "min_pct": MIN_PCT, "emergency": EMERGENCY, "error": self.error,
                    "temps": dict(self.temps) if cfg["enabled"] else hwmon_temps(),
                    "hdd_standby": self.hdd[1], "rpm": dict(self.rpm) if cfg["enabled"] else {},
                    "state": {ch: {"manual": s["manual"], "pct": s["pct"], "target": s["target"],
                                   "fault": s["fault"], "reason": s["reason"]} for ch, s in self.st.items()}}
