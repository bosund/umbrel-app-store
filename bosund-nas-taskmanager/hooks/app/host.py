"""Adgang til værtens filer og programmer.

Containeren kører med `pid: host` og `privileged: true`. Så er /proc værtens, og
/proc/1/root er værtens rodfilsystem (med værtens /sys, hvor net-interfaces og
cgroups ses som på værten). Programmer som smartctl og zpool køres på værten med
`nsenter -t 1 -m`, så de matcher kernemodulerne.

Uden for Umbrel (lokal test) sættes HOST_ROOT=/ og HOST_EXEC=local.
"""

import os
import subprocess

HOST_ROOT = os.environ.get("HOST_ROOT", "/proc/1/root").rstrip("/") or ""
HOST_EXEC = os.environ.get("HOST_EXEC", "nsenter")  # nsenter | local
# /proc er værtens, når containeren har pid: host. Netværk ligger i PID 1's
# net-namespace (containerens eget /proc/net er containerens).
PROC = os.environ.get("HOST_PROC", "/proc")


def hpath(path):
    """Sti på værten (fx /sys/class/net) set fra containeren."""
    return HOST_ROOT + path


def read(path, default=None):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return f.read()
    except OSError:
        return default


def read_host(path, default=None):
    return read(hpath(path), default)


def read_int(path, default=None):
    v = read(path)
    if v is None:
        return default
    try:
        return int(v.strip())
    except ValueError:
        return default


def listdir(path):
    try:
        return sorted(os.listdir(path))
    except OSError:
        return []


class HostCommandError(Exception):
    pass


def run(args, timeout=30, check=False):
    """Kører et program på værten. Returnerer (returncode, stdout, stderr).

    returncode 127 betyder, at programmet ikke findes.
    """
    if HOST_EXEC == "nsenter":
        cmd = ["nsenter", "-t", "1", "-m", "--"] + list(args)
    else:
        cmd = list(args)
    try:
        p = subprocess.run(cmd, capture_output=True, timeout=timeout, text=True,
                           errors="replace", env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"})
    except FileNotFoundError:
        return 127, "", "not found"
    except subprocess.TimeoutExpired:
        return 124, "", "timeout"
    if check and p.returncode != 0:
        raise HostCommandError(f"{args[0]}: {p.returncode}: {p.stderr.strip()[:200]}")
    return p.returncode, p.stdout, p.stderr
