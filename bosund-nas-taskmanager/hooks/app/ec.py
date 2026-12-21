"""Blæsere og temperaturer fra EC'en (ITE IT5571) i Minisforum N5-serien.

Læser omdrejninger og kan (via fans.py) sætte hastigheden. Protokollen er fra github.com/ltdstudio/minisforum-n5-it5571
(GPL-2.0, udforsket på F8NAA-firmware V0.14). Issue #8 dér bekræfter samme
registerkort på bundkortet F8NAB.

- Temperaturer og den ønskede PWM-procent ligger i den almindelige ACPI EC RAM.
  De læses gennem kernens /sys/kernel/debug/ec/ec0/io (ec_sys), så kernens
  ACPI-EC-lås bruges. umbrelOS 2.1 har ikke den fil, og så springes de over. Portene 0x62/0x66 må aldrig bruges direkte
  herfra: de deles med kernens ACPI EC-driver.
- Omdrejninger ligger kun i EC'ens PMC2-kanal (porte 0x68/0x6c, kommando 0xd5
  efterfulgt af en underkommando). Den bruges ikke af kernen og læses via
  /dev/port (containeren er privileged; kernens lockdown skal være "none").

Skrivning (fra 1.7.0) sker kun gennem set_pwm() og set_auto(), som bruger
driverens egne kommandoer (n5_set_pwm_locked og n5_set_auto_locked).
Underkommandoerne er begrænset til listerne herunder. Selve styringen og
sikkerheden ligger i fans.py.
"""

import os
import threading
import time

from host import hpath, read

BOARDS = {"F8NAA", "F8NAB"}
EC_IO = "/sys/kernel/debug/ec/ec0/io"

PMC2_DATA = 0x68
PMC2_CMD = 0x6C
PMC2_FAN_COMMAND = 0xD5
OBF, IBF = 0x01, 0x02

# Kanal -> (høj, lav) underkommando. PCIe-blæseren har ingen omdrejningsmåler.
RPM_READS = {"cpu_fan": (0x19, 0x18), "ssd_fan": (0x17, 0x16), "hdd_fan": (0x15, 0x14)}
ALLOWED_SUB = {c for pair in RPM_READS.values() for c in pair}
FAN_LABEL = {"cpu_fan": "CPU Fan", "ssd_fan": "SSD Fan", "hdd_fan": "HDD Fan"}

# Skrivning: kanal -> (registre, der får PWM-værdien 0–255, kommando der aktiverer dem).
# CPU og PCIe har en kurve med fire punkter i EC'en; alle fire sættes til samme værdi.
PWM_WRITES = {"cpu_fan": ((0x23, 0x25, 0x27, 0x29), 0x20), "ssd_fan": ((0x2F,), 0x2D),
              "hdd_fan": ((0x2C,), 0x2A), "pcie_fan": ((0x33, 0x35, 0x37, 0x39), 0x30)}
# Tilbage til EC'ens/BIOS'ens automatik.
AUTO_CMD = {"cpu_fan": 0x21, "ssd_fan": 0x2E, "hdd_fan": 0x2B, "pcie_fan": 0x31}
CHANNELS = tuple(PWM_WRITES)
WRITE_SUB = {r for regs, _ in PWM_WRITES.values() for r in regs}
ACTION_SUB = {a for _, a in PWM_WRITES.values()} | set(AUTO_CMD.values())

# EC RAM-adresse -> nøgle. Fortegnsbyte i °C, 0 og 0xff betyder ingen måling.
TEMPS = ((0x09, "cpu_temp", "CPU Temp"), (0x04, "system_temp", "System Temp"),
         (0x05, "board_temp", "Board Temp"), (0x06, "ambient_temp", "Ambient Temp"))
PWM_REQ = 0x34  # firmwarens ønskede blæserhastighed i procent (0–100)

WAIT_S = 0.05
BACKOFF_S = 600


class EcTimeout(Exception):
    pass


def board():
    """(produkt, bundkort, bios) fra DMI."""
    def dmi(n):
        return (read(hpath("/sys/class/dmi/id/" + n)) or "").strip()
    return dmi("product_name"), dmi("board_name"), dmi("bios_version")


class N5Ec:
    def __init__(self):
        self.lock = threading.Lock()
        self.product, self.board, self.bios = board()
        self.supported = self.board in BOARDS
        self.port_fd = None
        self.error = None
        self.fails = 0
        self.off_until = 0

    # --- ACPI EC RAM via kernen ------------------------------------------------
    def ec_path(self):
        for p in (hpath(EC_IO), EC_IO):
            if os.path.exists(p):
                return p
        return None

    def ec_bytes(self, offsets):
        fd = os.open(self.ec_path() or hpath(EC_IO), os.O_RDONLY)
        try:
            return {o: (os.pread(fd, 1, o) or b"\0")[0] for o in offsets}
        finally:
            os.close(fd)

    def ec_dump(self):
        """Hele EC RAM (256 byte, ca. 256 EC-transaktioner). Kun til fejlsøgning."""
        fd = os.open(self.ec_path() or hpath(EC_IO), os.O_RDONLY)
        try:
            return os.pread(fd, 256, 0)
        finally:
            os.close(fd)

    # --- PMC2 via /dev/port ------------------------------------------------------
    def _inb(self, port):
        return os.pread(self.port_fd, 1, port)[0]

    def _outb(self, value, port):
        os.pwrite(self.port_fd, bytes([value]), port)

    def _wait(self, mask, want_set):
        end = time.monotonic() + WAIT_S
        n = 0
        while True:
            if bool(self._inb(PMC2_CMD) & mask) == want_set:
                return
            if time.monotonic() > end:
                raise EcTimeout(f"PMC2 status 0x{self._inb(PMC2_CMD):02x}")
            n += 1
            if n > 20:
                time.sleep(0.0002)

    def _pmc2_begin(self, sub):
        for _ in range(16):  # tøm gamle svar
            if not self._inb(PMC2_CMD) & OBF:
                break
            self._inb(PMC2_DATA)
        self._wait(IBF, False)
        self._outb(PMC2_FAN_COMMAND, PMC2_CMD)
        self._wait(IBF, False)
        self._outb(sub, PMC2_DATA)
        self._wait(IBF, False)

    def _pmc2_read(self, sub):
        if sub not in ALLOWED_SUB:
            raise ValueError("ikke en læsekommando")
        self._pmc2_begin(sub)
        self._wait(OBF, True)
        return self._inb(PMC2_DATA)

    def _pmc2_write(self, sub, value):
        if sub not in WRITE_SUB or not 0 <= value <= 255:
            raise ValueError("ikke en tilladt skrivning")
        self._pmc2_begin(sub)
        self._outb(value, PMC2_DATA)
        self._wait(IBF, False)

    def _pmc2_action(self, sub):
        if sub not in ACTION_SUB:
            raise ValueError("ikke en tilladt kommando")
        self._pmc2_begin(sub)

    def _open_port(self):
        if self.port_fd is None:
            self.port_fd = os.open("/dev/port", os.O_RDWR)

    def set_pwm(self, channel, raw):
        """Manuel hastighed 0–255. Kaster OSError/EcTimeout/ValueError ved fejl."""
        if not self.supported:
            raise ValueError("ukendt bundkort")
        regs, action = PWM_WRITES[channel]
        raw = int(raw)
        with self.lock:
            self._open_port()
            for r in regs:
                self._pmc2_write(r, raw)
            self._pmc2_action(action)

    def set_auto(self, channel):
        if not self.supported:
            raise ValueError("ukendt bundkort")
        with self.lock:
            self._open_port()
            self._pmc2_action(AUTO_CMD[channel])

    def read_rpm(self):
        """{kanal: rpm} for kanaler med omdrejningsmåler."""
        if not self.supported:
            return {}
        with self.lock:
            self._open_port()
            return {k: self._rpm(hi, lo) for k, (hi, lo) in RPM_READS.items()}

    def _rpm(self, hi_sub, lo_sub):
        for _ in range(4):
            hi = self._pmc2_read(hi_sub)
            lo = self._pmc2_read(lo_sub)
            if self._pmc2_read(hi_sub) == hi:
                v = (hi << 8) | lo
                return None if v >= 0xFFFF else v
        return None

    # --- Samlet aflæsning -------------------------------------------------------
    def sample(self):
        """Liste i samme form som collectors.hwmon(): chip n5_ec."""
        if not self.supported or time.time() < self.off_until:
            return []
        out = []
        with self.lock:
            try:
                # EC RAM er valgfri: uden kernens debugfs-fil vises kun omdrejninger.
                if self.ec_path():
                    b = self.ec_bytes([o for o, _, _ in TEMPS] + [PWM_REQ])
                    for off, key, label in TEMPS:
                        v = b[off]
                        if not 0 < v < 125:  # 0 og negative/0xff = ingen måling
                            continue
                        out.append(self._item("temp", key, label, v))
                    if b[PWM_REQ] <= 100:
                        out.append(self._item("pwm", "fan_request", "Fan Request", b[PWM_REQ]))
                self._open_port()
                for key, (hi, lo) in RPM_READS.items():
                    rpm = self._rpm(hi, lo)
                    if rpm is not None:
                        out.append(self._item("fan", key, FAN_LABEL[key], rpm))
                self.fails = 0
                self.error = None
            except (OSError, EcTimeout) as e:
                self.fails += 1
                self.error = f"{type(e).__name__}: {e}"
                if self.fails >= 3:
                    self.off_until = time.time() + BACKOFF_S
                    self.fails = 0
                    print(f"ec: pause i {BACKOFF_S} s efter gentagne fejl: {self.error}", flush=True)
        return out

    @staticmethod
    def _item(kind, key, label, value):
        return {"id": f"ec.{key}", "chip": "n5_ec", "dev": "", "kind": kind,
                "label": label, "key": key, "value": value}

    def info(self):
        return {"supported": self.supported, "product": self.product, "board": self.board,
                "bios": self.bios, "error": self.error, "paused": time.time() < self.off_until,
                "ec_ram": self.ec_path() is not None}
