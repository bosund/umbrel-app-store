"""Enhedstests af parserne og diskhelbred-reglerne.

Udtrækkene i fixtures/ er hentet fra en rigtig umbrelOS-enhed (serienumre og
poolnavn er erstattet). Kør fra appens mappe:

    python -m unittest discover -s tests
"""

import json
import os
import sys
import time
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "hooks", "app"))

import collectors  # noqa: E402
import diskhealth  # noqa: E402
import forecast  # noqa: E402
import insights  # noqa: E402
import store  # noqa: E402
import system  # noqa: E402


def fx(name):
    with open(os.path.join(HERE, "fixtures", name), encoding="utf-8") as f:
        return f.read()


class ProcParsers(unittest.TestCase):
    def test_arcstats(self):
        a = collectors.parse_kstat(fx("arcstats"))
        self.assertGreater(a["hits"], 0)
        self.assertIn("l2_hits", a)
        self.assertGreater(a["c_max"], a["size"] // 10)

    def test_diskstats_skips_partitions(self):
        d = collectors.parse_diskstats(fx("diskstats"))
        self.assertIn("sda", d)
        self.assertIn("nvme0n1", d)
        self.assertNotIn("nvme0n1p1", d)
        self.assertNotIn("sda2", d)
        self.assertNotIn("zram0", d)

    def test_stat(self):
        cpus, extra = collectors.parse_proc_stat(fx("stat"))
        self.assertIn("cpu", cpus)
        self.assertIn("cpu0", cpus)
        self.assertGreater(extra["ctxt"], 0)

    def test_meminfo_bytes(self):
        m = collectors.parse_meminfo(fx("meminfo"))
        self.assertEqual(m["MemTotal"], 30546988 * 1024)

    def test_netdev(self):
        n = collectors.parse_netdev(fx("netdev"))
        self.assertIn("enp3s0", n)
        self.assertGreater(n["enp3s0"]["rx"], 0)

    def test_snmp(self):
        s = collectors.parse_snmp(fx("snmp"))
        self.assertIn("RetransSegs", s["Tcp"])

    def test_txgs(self):
        t = collectors.parse_txgs(fx("txgs"))
        self.assertGreater(t["sync_ms"], 0)
        self.assertGreater(t["interval_s"], 1)

    def test_objset(self):
        name, d = collectors.parse_objset(fx("objset"))
        self.assertIn("nread", d)

    def test_zfetch(self):
        self.assertIn("hits", collectors.parse_kstat(fx("zfetchstats")))

    def test_app_from_container(self):
        self.assertEqual(collectors.app_from_container("/bosund-stash_server_1"), ("bosund-stash", "server"))
        self.assertEqual(collectors.app_from_container("immich_machine-learning_1"), ("immich", "machine-learning"))


class ZfsParsers(unittest.TestCase):
    STATUS = {"pools": {"tank": {"name": "tank", "state": "ONLINE", "error_count": 0,
              "vdevs": {"tank": {"vdev_type": "root", "class": "normal", "vdevs": {
                  "d1": {"vdev_type": "disk", "path": "/dev/sda2", "class": "normal", "state": "ONLINE",
                         "alloc_space": 5, "total_space": 10, "read_errors": 0, "write_errors": 0, "checksum_errors": 0}}}},
              "special": {"s1": {"vdev_type": "disk", "path": "/dev/nvme2n1p3", "class": "special", "state": "ONLINE"}},
              "l2cache": {"c1": {"vdev_type": "disk", "path": "/dev/nvme2n1p2", "class": "l2cache", "state": "ONLINE"}},
              "scan_stats": {"function": "SCRUB", "state": "FINISHED", "end_time": 1700000000, "to_examine": 100,
                             "examined": 100, "errors": 0}}}}
    LIST = {"pools": {"tank": {"properties": {"size": {"value": 100}, "capacity": {"value": 59},
                                              "fragmentation": {"value": 3}, "health": {"value": "ONLINE"}}}}}

    def test_pools(self):
        p = system.parse_pools(self.STATUS, self.LIST)[0]
        self.assertEqual(p["cap"], 59)
        classes = {v["class"]: v for v in p["vdevs"]}
        self.assertEqual(set(classes), {"normal", "special", "l2cache"})
        self.assertEqual(classes["normal"]["disk"], "sda")
        self.assertEqual(classes["special"]["disk"], "nvme2n1")
        self.assertEqual(p["scan"]["pct"], 100.0)

    def test_parent_disk(self):
        self.assertEqual(system.parent_disk("sda2"), "sda")
        self.assertEqual(system.parent_disk("nvme2n1p3"), "nvme2n1")
        self.assertEqual(system.parent_disk("nvme0n1"), "nvme0n1")

    def test_iostat(self):
        line = "d1\t7340704702464\t4650843987968\t86\t90\t29991510\t82119952\t95106295\t92505693\t51066103\t11177327\t48388307\t1344\t28810029\t84045996\t-\t-\t-"
        r = system.parse_iostat(line)["d1"]
        self.assertEqual(r["rops"], 86)
        self.assertAlmostEqual(r["tw_r"], 95.106295)
        self.assertIsNone(r["scrub"])


def ata(attrs, model="ST12000VN0008-2JH101", passed=True, log=None):
    return {"raw": {
        "model_name": model, "serial_number": "X1", "smart_status": {"passed": passed},
        "temperature": {"current": 38}, "power_on_time": {"hours": 20000}, "power_cycle_count": 50,
        "ata_smart_attributes": {"table": [
            {"id": i, "name": n, "value": v, "worst": v, "thresh": th, "flags": {"prefailure": i in (1, 5, 7)},
             "raw": {"value": raw, "string": str(raw) if s is None else s}} for i, n, v, th, raw, s in attrs]},
        "ata_smart_data": {"self_test": {"status": {"value": 0, "string": "completed without error", "passed": True},
                                         "polling_minutes": {"short": 1, "extended": 1100}},
                           "capabilities": {"self_tests_supported": True, "conveyance_self_test_supported": False}},
        "ata_smart_self_test_log": {"standard": {"table": log or []}},
    }}


HEALTHY = [
    (1, "Raw_Read_Error_Rate", 83, 44, 200000000, None),     # Seagate: 0 fejl i de øverste 16 bit
    (5, "Reallocated_Sector_Ct", 100, 10, 0, None),
    (7, "Seek_Error_Rate", 90, 45, 900000000, None),
    (187, "Reported_Uncorrect", 100, 0, 0, None),
    (188, "Command_Timeout", 100, 0, 219046674494, "219046674494"),  # pakket: 51/51/62
    (193, "Load_Cycle_Count", 99, 0, 3000, None),
    (194, "Temperature_Celsius", 38, 0, 38, "38 (0 20 0 0 0)"),
    (197, "Current_Pending_Sector", 100, 0, 0, None),
    (198, "Offline_Uncorrectable", 100, 0, 0, None),
    (199, "UDMA_CRC_Error_Count", 200, 0, 0, None),
]


class DiskHealth(unittest.TestCase):
    def test_model_db(self):
        self.assertEqual(diskhealth.model_info("ST12000VN0008-2JH101")["family"], "Seagate IronWolf")
        self.assertTrue(diskhealth.model_info("WDC WD40EFAX-68JH4N1")["smr"])
        self.assertEqual(diskhealth.model_info("WDC WD80EFZX-68UW8N0")["family"], "WD Red Plus")
        self.assertIsNone(diskhealth.model_info("Netac NVMe SSD 500GB"))
        self.assertEqual(diskhealth.vendor_of("ST12000VN0008-2JH101"), "seagate")
        self.assertEqual(diskhealth.vendor_of("WDC WD80EFZX"), "wd")

    def test_seagate_decoding(self):
        s = diskhealth.summarize("sdb", ata(HEALTHY))
        status, reasons = diskhealth.evaluate(s)
        self.assertEqual(s["counters"]["read_errors"], 0)  # pakket 48-bit afkodet
        self.assertEqual(s["counters"]["cmd_timeout"], 62)  # som på den rigtige pool-disk
        self.assertEqual(status, "warning", reasons)
        self.assertEqual(s["tests_supported"], ["short", "long"])

    def test_seagate_packed_errors(self):
        attrs = [a if a[0] != 1 else (1, "Raw_Read_Error_Rate", 83, 44, (3 << 32) | 1234, None) for a in HEALTHY]
        s = diskhealth.summarize("sdb", ata(attrs))
        self.assertEqual(s["counters"]["read_errors"], 3)

    def test_pending_sectors_warning(self):
        attrs = [a if a[0] != 197 else (197, "Current_Pending_Sector", 100, 0, 8, None) for a in HEALTHY]
        status, reasons = diskhealth.evaluate(diskhealth.summarize("sdb", ata(attrs)))
        self.assertEqual(status, "warning")
        self.assertIn("dh.counter.pending", [r["key"] for r in reasons])

    def test_smart_failed_critical(self):
        status, _ = diskhealth.evaluate(diskhealth.summarize("sdb", ata(HEALTHY, passed=False)))
        self.assertEqual(status, "critical")

    def test_below_threshold_critical(self):
        attrs = [a if a[0] != 5 else (5, "Reallocated_Sector_Ct", 9, 10, 3000, None) for a in HEALTHY]
        status, reasons = diskhealth.evaluate(diskhealth.summarize("sdb", ata(attrs)))
        self.assertEqual(status, "critical")

    def test_failed_selftest(self):
        log = [{"type": {"string": "Extended offline"}, "status": {"string": "Completed: read failure", "passed": False},
                "lifetime_hours": 19990, "lba": 123}]
        status, reasons = diskhealth.evaluate(diskhealth.summarize("sdb", ata(HEALTHY, log=log)))
        self.assertEqual(status, "critical")

    def test_rising_trend(self):
        now = time.time()
        hist = [(now - 5 * 86400, {"reallocated": 0}), (now - 3600, {"reallocated": 0})]
        attrs = [a if a[0] != 5 else (5, "Reallocated_Sector_Ct", 100, 10, 4, None) for a in HEALTHY]
        status, reasons = diskhealth.evaluate(diskhealth.summarize("sdb", ata(attrs)), hist)
        self.assertIn("dh.rising", [r["key"] for r in reasons])

    def test_running_test(self):
        r = ata(HEALTHY)
        r["raw"]["ata_smart_data"]["self_test"]["status"] = {"value": 249, "remaining_percent": 90, "string": "in progress"}
        s = diskhealth.summarize("sdb", r)
        self.assertTrue(s["test"]["running"])
        self.assertEqual(s["test"]["progress"], 10)

    def test_nvme(self):
        res = {"raw": {"model_name": "Netac NVMe SSD 500GB", "serial_number": "N1", "smart_status": {"passed": True},
                       "temperature": {"current": 45},
                       "nvme_smart_health_information_log": {"critical_warning": 0, "percentage_used": 85, "available_spare": 100,
                                                             "available_spare_threshold": 10, "media_errors": 0,
                                                             "data_units_written": 1000000},
                       "nvme_self_test_log": {"current_self_test_operation": {"value": 0}, "table": []}}}
        s = diskhealth.summarize("nvme0n1", res)
        self.assertTrue(s["nvme"])
        self.assertEqual(s["bytes_written"], 512000 * 1000000)
        status, reasons = diskhealth.evaluate(s)
        self.assertEqual(status, "warning")
        self.assertIn("dh.nvme_wear", [r["key"] for r in reasons])

    def test_counter_growth_flat(self):
        # Som pool-disken: 62 timeouts, der har stået stille i hele historikken.
        now = time.time()
        hist = [(now - h * 3600, {"cmd_timeout": 62, "pending": 0}) for h in range(60, 0, -1)]
        g = diskhealth.counter_growth({"cmd_timeout": 62, "pending": 0}, hist, now)
        self.assertEqual(set(g), {"cmd_timeout"})  # 0 og uændret vises ikke
        c = g["cmd_timeout"]
        self.assertEqual((c["d1"], c["d7"], c["d30"], c["changed"]), (0, 0, 0, None))
        self.assertAlmostEqual(c["since"], now - 60 * 3600)
        self.assertLessEqual(len(c["series"]), 31)

    def test_counter_growth_rising(self):
        now = time.time()
        hist = [(now - 10 * 86400, {"reallocated": 0}), (now - 5 * 86400, {"reallocated": 2}),
                (now - 3600 * 5, {"reallocated": 2}), (now - 3600 * 2, {"reallocated": 6})]
        c = diskhealth.counter_growth({"reallocated": 6}, hist, now)["reallocated"]
        self.assertEqual((c["d1"], c["d7"], c["d30"]), (4, 4, 6))
        self.assertAlmostEqual(c["changed"], now - 3600 * 2)
        # En tæller, der er gået ned (fx efter en firmwareopdatering), vises, fordi den er ændret.
        c = diskhealth.counter_growth({"crc": 0}, [(now - 86400, {"crc": 3})], now)["crc"]
        self.assertEqual(c["d7"], -3)

    def test_counter_growth_no_history(self):
        c = diskhealth.counter_growth({"cmd_timeout": 62}, [])["cmd_timeout"]
        self.assertIsNone(c["since"])
        self.assertIsNone(c["d7"])
        self.assertEqual(diskhealth.counter_growth({"pending": 0}, []), {})

    def test_stable_cmd_timeout_is_info(self):
        now = time.time()
        s = diskhealth.summarize("sdb", ata(HEALTHY))
        hist = [(now - 3 * 86400, {"cmd_timeout": 62}), (now - 3600, {"cmd_timeout": 62})]
        status, reasons = diskhealth.evaluate(s, hist)
        self.assertEqual(status, "ok", reasons)
        self.assertIn("dh.counter_stable.cmd_timeout", [r["key"] for r in reasons])
        # Under 48 timers historik: stadig en advarsel.
        status, _ = diskhealth.evaluate(s, [(now - 3600, {"cmd_timeout": 62})])
        self.assertEqual(status, "warning")
        # Stiger den, advares der igen.
        status, reasons = diskhealth.evaluate(s, [(now - 3 * 86400, {"cmd_timeout": 60}), (now - 3600, {"cmd_timeout": 62})])
        self.assertEqual(status, "warning")
        self.assertIn("dh.rising", [r["key"] for r in reasons])

    def test_farm_summary(self):
        # Nøglerne som smartctl 7.4 skriver dem for en IronWolf.
        farm = {"page_1_drive_information": {"head_flight_hours": 369},
                "page_2_workload_statistics": {"logical_sectors_written": 2000, "logical_sectors_read": 10},
                "page_3_error_statistics": {"number_of_reallocated_sectors": 0, "number_of_reallocated_candidate_sectors": 2},
                "page_4_environment_statistics": {"highest_temp": 41, "lowest_temp": 23, "max_temp": 70, "min_temp": 5},
                "page_5_reliability_statistics": {"number_of_reallocated_sectors_by_head_0": 0}}
        f = diskhealth.farm_summary(farm)
        self.assertEqual(f["bytes_written"], 2000 * 512)
        self.assertEqual(f["max_temp"], 41)
        self.assertEqual(f["temp_limit"], 70)
        self.assertEqual(f["realloc_candidates"], 2)
        self.assertEqual(f["head_flight_hours"], 369)

    def test_standby_keeps_status(self):
        status, _ = diskhealth.evaluate({"standby": True})
        self.assertEqual(status, "standby")


class StoreTests(unittest.TestCase):
    def test_history_and_settings(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            st = store.Store(os.path.join(d, "t.sqlite"))
            t0 = (int(time.time()) // 60) * 60 - 120
            for i in range(130):
                st.add_sample(t0 + i, {"cpu.busy": float(i % 10)})
            h = st.history(["cpu.*"], "1h")
            self.assertGreaterEqual(len(h["cpu.busy"]), 2)
            self.assertEqual(len(st.history(["cpu.busy"], "10m")["cpu.busy"]), 130)
            st.save_settings({"price_kwh": 3.1, "schedule": {"short": {"hour": 4}}})
            s = st.settings()
            self.assertEqual(s["price_kwh"], 3.1)
            self.assertEqual(s["schedule"]["short"]["hour"], 4)
            self.assertTrue(s["schedule"]["long"]["enabled"])  # standard bevaret ved fletning
            st.db.close()

    def test_flatten(self):
        s = {"cpu": {"busy": 5}, "net": {"veth1": {"kind": "veth", "rx": 1}, "eth0": {"kind": "physical", "rx": 2}},
             "sensors": [{"id": "hwmon2.temp1", "chip": "nvme", "dev": "nvme0", "disk": "nvme0n1", "kind": "temp",
                          "label": "Composite", "value": 40}]}
        f = store.flatten_sample(s)
        self.assertEqual(f["cpu.busy"], 5)
        self.assertIn("net.eth0.rx", f)
        self.assertNotIn("net.veth1.rx", f)
        self.assertEqual(f["sensor.nvme-nvme0n1-temp-Composite"], 40)


class Schedule(unittest.TestCase):
    def test_occurrences(self):
        import datetime
        import monitor
        tz = datetime.timezone.utc
        now = datetime.datetime(2026, 12, 9, 12, tzinfo=tz)  # onsdag
        self.assertEqual(monitor._last_weekly(now, 6, 3), datetime.datetime(2026, 12, 6, 3, tzinfo=tz))
        self.assertEqual(monitor._next_weekly(now, 6, 3), datetime.datetime(2026, 12, 13, 3, tzinfo=tz))
        self.assertEqual(monitor._last_monthly(now, 5, 1), datetime.datetime(2026, 12, 5, 1, tzinfo=tz))
        self.assertEqual(monitor._next_monthly(now, 5, 1), datetime.datetime(2027, 1, 2, 1, tzinfo=tz))



class KernelLog(unittest.TestCase):
    def test_group(self):
        lines = ["[Wed Dec  9 09:27:58 2026] CIFS: VFS: Error connecting to socket. Aborting operation.",
                 "[Wed Dec  9 09:28:00 2026] ata3: COMRESET failed",
                 "[Wed Dec  9 09:28:58 2026] CIFS: VFS: Error connecting to socket. Aborting operation."]
        g = system.group_kernel(lines)
        self.assertEqual([x["count"] for x in g], [1, 2])
        self.assertEqual(g[1]["time"], "Wed Dec  9 09:28:58 2026")
        self.assertEqual(g[1]["first"], "Wed Dec  9 09:27:58 2026")

class InsightStability(unittest.TestCase):
    def swap(self, lvl, n):
        return [{"level": lvl, "key": "ins.swapping", "params": {"swapped": 4 << 30, "swapin": n}}]

    def test_transient_needs_a_minute_and_holds(self):
        st = insights.Stabilizer()
        t0 = 1000.0
        for i in range(59):
            self.assertEqual(st.update(self.swap("info", 100 + i), t0 + i), [])
        out = st.update(self.swap("info", 200), t0 + 60)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["since"], 1000)
        first = out[0]["params"]["swapin"]
        # Tallene står stille mellem opdateringerne, og indsigten bliver stående i 5 min.
        for i in range(61, 300):
            out = st.update([], t0 + i)
            self.assertEqual(out[0]["params"]["swapin"], first)
        self.assertEqual(st.update([], t0 + 361), [])

    def test_rest_mode_every_30_seconds(self):
        # I hvile måles hvert 30. sekund: tre målinger i træk (et minut) giver en indsigt, én alene gør ikke.
        st = insights.Stabilizer()
        self.assertEqual(st.update(self.swap("info", 100), 1000.0), [])
        self.assertEqual(st.update(self.swap("info", 100), 1030.0), [])
        self.assertEqual(len(st.update(self.swap("info", 100), 1060.0)), 1)
        st = insights.Stabilizer()
        for i, hit in enumerate([True, False, False, True, False, False, True]):
            out = st.update(self.swap("info", 100) if hit else [], 1000.0 + 30 * i)
        self.assertEqual(out, [])

    def test_flapping_never_shows(self):
        st = insights.Stabilizer()
        for i in range(300):
            out = st.update(self.swap("warning", 80) if i % 2 else [], 1000.0 + i)
        self.assertEqual(out, [])

    def test_worst_level_wins_and_state_is_instant(self):
        st = insights.Stabilizer()
        pool = [{"level": "critical", "key": "ins.pool_state", "params": {"pool": "p", "state": "DEGRADED"}}]
        self.assertEqual(st.update(pool, 1.0)[0]["level"], "critical")
        self.assertNotIn("since", st.update(pool, 2.0)[0])
        for i in range(70):
            out = st.update(self.swap("info", 10) + self.swap("warning", 90), 10.0 + i)
        self.assertEqual([o["level"] for o in out if o["key"] == "ins.swapping"], ["warning"])


class Forecast(unittest.TestCase):
    def test_pool_ignores_one_big_copy(self):
        day = 86400
        rows = [(i * day, 100e9 + i * 10e9, 1000e9) for i in range(10)]
        rows[3] = (3 * day, rows[3][1] + 300e9, 1000e9)  # én stor flytning
        rows = [(ts, a + (300e9 if i > 3 else 0), sz) for i, (ts, a, sz) in enumerate(rows)]
        fc = forecast.pool_forecast(rows)
        self.assertAlmostEqual(fc["per_day"], 10e9)
        self.assertAlmostEqual(fc["d100"], (1000e9 - rows[-1][1]) / 10e9, places=0)

    def test_pool_needs_a_week(self):
        fc = forecast.pool_forecast([(i * 86400, 1.0, 10.0) for i in range(3)])
        self.assertNotIn("d100", fc)
        self.assertEqual(fc["days"], 3)

    def test_normal_prefers_same_weekday(self):
        now = 40 * 86400 + 14 * 3600  # samme time hver dag
        rows = [(now - d * 86400, 50.0 if d % 7 == 0 else 5.0) for d in range(1, 36)]
        normal, basis, n = forecast.normal_value(rows, now)
        self.assertEqual((normal, basis, n), (50.0, "weekday", 5))
        normal, basis, _ = forecast.normal_value(rows[:6], now)
        self.assertEqual((normal, basis), (5.0, "hour"))


if __name__ == "__main__":
    unittest.main()
