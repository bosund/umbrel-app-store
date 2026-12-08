"""Lille side til Cloudflare Tunnel på umbrelOS.

Viser cloudflareds status (fra metrics-porten) og lader brugeren indsætte eller
skifte tunnel-tokenet. Tokenet gemmes i TOKEN_FILE, som cloudflared læser med
--token-file. Efter et skift stoppes cloudflared-processen (den kører i denne
containers proces-namespace), og Docker starter den igen med det nye token.

Kun Pythons standardbibliotek. Siden ligger bag Umbrels login (app_proxy).
"""

import base64
import html
import json
import os
import re
import secrets
import signal
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT = int(os.environ.get("PORT", "3000"))
TOKEN_FILE = os.environ.get("TOKEN_FILE", "/data/token")
METRICS_URL = os.environ.get("METRICS_URL", "http://cloudflared:40901").rstrip("/")

# Beskytter formularen mod at blive sendt fra andre sider (CSRF).
FORM_KEY = secrets.token_urlsafe(32)

TOKEN_RX = re.compile(r"eyJ[A-Za-z0-9+/=_-]{20,}")


# --- Token -------------------------------------------------------------------
def parse_token(raw):
    """Finder tokenet i det indsatte (også hele installationskommandoen).

    Returnerer (token, tunnel_id) eller kaster ValueError.
    """
    candidates = TOKEN_RX.findall(raw or "")
    if not candidates:
        raise ValueError("Fandt intet token. Det starter med \"eyJ\".")
    token = max(candidates, key=len)
    try:
        padded = token + "=" * (-len(token) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.replace("+", "-").replace("/", "_")))
        tunnel_id = data["t"]
        if not (data.get("a") and data.get("s")):
            raise KeyError
    except (ValueError, KeyError, TypeError):
        raise ValueError("Det ligner ikke et Cloudflare Tunnel-token.")
    return token, str(tunnel_id)


def read_token():
    try:
        with open(TOKEN_FILE, encoding="utf-8") as f:
            return f.read().strip() or None
    except OSError:
        return None


def write_token(token):
    tmp = TOKEN_FILE + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(token + "\n")
    os.replace(tmp, TOKEN_FILE)


def mask(token):
    return f"{token[:6]}{'•' * 12}{token[-4:]}" if token else ""


def token_info():
    token = read_token()
    if not token:
        return None
    try:
        _, tunnel_id = parse_token(token)
    except ValueError:
        tunnel_id = None
    return {"masked": mask(token), "tunnelId": tunnel_id}


# --- cloudflared ---------------------------------------------------------------
def cloudflared_pids():
    pids = []
    for entry in os.listdir("/proc"):
        if not entry.isdigit():
            continue
        try:
            with open(f"/proc/{entry}/comm", encoding="utf-8") as f:
                if f.read().strip() == "cloudflared":
                    pids.append(int(entry))
        except OSError:
            pass
    return pids


def restart_cloudflared():
    """Stopper cloudflared; Docker (restart: unless-stopped) starter den igen."""
    pids = cloudflared_pids()
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass

    def force_kill():
        time.sleep(8)
        for pid in cloudflared_pids():
            if pid in pids:
                try:
                    os.kill(pid, signal.SIGKILL)
                except OSError:
                    pass

    if pids:
        threading.Thread(target=force_kill, daemon=True).start()
    return bool(pids)


def fetch(path, timeout=3):
    with urllib.request.urlopen(METRICS_URL + path, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


def get_status():
    status = {"state": "stopped", "connections": 0, "version": None, "routes": [], "token": token_info()}
    try:
        try:
            code, body = fetch("/ready")
        except urllib.error.HTTPError as e:
            code, body = e.code, e.read().decode("utf-8", "replace")
        ready = json.loads(body) if body.strip().startswith("{") else {}
        status["connections"] = int(ready.get("readyConnections") or 0)
        status["state"] = "connected" if code == 200 and status["connections"] > 0 else "connecting"
    except (OSError, ValueError):
        return status  # cloudflared kører ikke (fx intet token endnu)

    try:
        _, metrics = fetch("/metrics")
        m = re.search(r'^build_info\{[^}]*version="([^"]+)"', metrics, re.M)
        status["version"] = m.group(1) if m else None
    except (OSError, ValueError):
        pass

    try:
        _, body = fetch("/config")
        ingress = (json.loads(body).get("config") or {}).get("ingress") or []
        status["routes"] = [
            {"hostname": r.get("hostname", ""), "path": r.get("path", ""), "service": r.get("service", "")}
            for r in ingress
            if r.get("hostname")
        ]
    except (OSError, ValueError, AttributeError):
        pass
    return status


# --- HTML ----------------------------------------------------------------------
PAGE = """<!DOCTYPE html>
<html lang="da">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cloudflare Tunnel</title>
<style>
  :root { color-scheme: light dark; --accent: #f38020; --muted: #8a8f98; --line: rgba(128,128,128,.25); }
  * { box-sizing: border-box; }
  body { font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; margin: 0; padding: 32px 16px; }
  main { max-width: 680px; margin: 0 auto; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; }
  h1 { font-size: 22px; margin: 0; }
  h2 { font-size: 15px; margin: 28px 0 8px; }
  .muted { color: var(--muted); }
  .card { border: 1px solid var(--line); border-radius: 10px; padding: 16px 18px; margin-top: 16px; }
  .status { display: flex; align-items: center; gap: 10px; font-weight: 600; }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: var(--muted); flex: none; }
  .connected .dot { background: #2ea043; }
  .connecting .dot { background: #d29922; }
  .stopped .dot { background: #cf222e; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 6px 0; border-top: 1px solid var(--line); vertical-align: top; word-break: break-all; }
  td:first-child { padding-right: 12px; }
  textarea { width: 100%; min-height: 84px; font: 13px ui-monospace, monospace; padding: 8px; border-radius: 8px;
             border: 1px solid var(--line); background: transparent; color: inherit; }
  button { margin-top: 10px; background: var(--accent); color: #fff; border: 0; border-radius: 8px;
           padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer; }
  .msg { padding: 10px 14px; border-radius: 8px; margin-top: 16px; }
  .ok { background: rgba(46,160,67,.15); }
  .err { background: rgba(207,34,46,.15); }
  code { font: 13px ui-monospace, monospace; }
  ol { padding-left: 20px; margin: 6px 0; }
</style>
</head>
<body>
<main>
  <header>
    <h1>Cloudflare Tunnel</h1>
    <span class="muted" id="version"></span>
  </header>
  {message}
  <div class="card">
    <div class="status stopped" id="status"><span class="dot"></span><span id="status-text">Henter status…</span></div>
    <div class="muted" id="tunnel" style="margin-top:6px"></div>
    <h2>Offentlige adresser</h2>
    <div id="routes" class="muted">–</div>
  </div>

  <div class="card">
    <h2 style="margin-top:0">Tunnel-token</h2>
    <div id="current" class="muted" style="margin-bottom:8px">{current}</div>
    <form method="post" action="token">
      <input type="hidden" name="key" value="{key}">
      <textarea name="token" placeholder="Indsæt tokenet (eyJ…) eller hele installationskommandoen fra Cloudflare" required></textarea>
      <button type="submit">{button}</button>
    </form>
  </div>

  <div class="card muted">
    <h2 style="margin-top:0">Sådan sætter du en tunnel op</h2>
    <ol>
      <li>Åbn <a href="https://one.dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare Zero Trust</a> → Networks → Tunnels → Create a tunnel → Cloudflared.</li>
      <li>Kopiér installationskommandoen (den indeholder tokenet), og indsæt den herover.</li>
      <li>Tilføj offentlige adresser i Cloudflare under tunnelens <em>Public hostnames</em>. Som service bruger du fx
        <code>http://{domain}:&lt;appens port&gt;</code>.</li>
    </ol>
  </div>
</main>
<script>
const LABEL = { connected: "Forbundet", connecting: "Forbinder…", stopped: "Kører ikke" };
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function refresh() {
  try {
    const s = await (await fetch("status.json", { cache: "no-store" })).json();
    const el = document.getElementById("status");
    el.className = "status " + s.state;
    let text = LABEL[s.state];
    if (s.state === "connected") text += ` (${s.connections} forbindelser til Cloudflare)`;
    if (s.state === "stopped") text += s.token ? " – starter inden for et minut" : " – indsæt et token herunder";
    document.getElementById("status-text").textContent = text;
    document.getElementById("version").textContent = s.version ? "cloudflared " + s.version : "";
    document.getElementById("tunnel").textContent = s.token && s.token.tunnelId ? "Tunnel-ID: " + s.token.tunnelId : "";
    const routes = document.getElementById("routes");
    routes.innerHTML = s.routes.length
      ? "<table>" + s.routes.map(r => `<tr><td><a href="https://${esc(r.hostname)}" target="_blank" rel="noopener">${esc(r.hostname + r.path)}</a></td><td class="muted">→ ${esc(r.service)}</td></tr>`).join("") + "</table>"
      : (s.state === "connected" ? "Ingen endnu. Tilføj dem i Cloudflare Zero Trust." : "–");
  } catch (e) { /* prøv igen næste gang */ }
}
refresh();
setInterval(refresh, 5000);
</script>
</body>
</html>
"""


def render_page(message="", domain="umbrel.local"):
    info = token_info()
    current = f"Gemt token: <code>{html.escape(info['masked'])}</code>" if info else "Intet token gemt endnu."
    return (
        PAGE.replace("{message}", message)
        .replace("{current}", current)
        .replace("{button}", "Skift token" if info else "Gem og start")
        .replace("{key}", FORM_KEY)
        .replace("{domain}", html.escape(domain))
    )


MESSAGES = {
    "gemt": ("ok", "Tokenet er gemt. Tunnelen genstarter og forbinder om få sekunder."),
    "gemt-start": ("ok", "Tokenet er gemt. Tunnelen starter inden for et minut."),
}


# --- HTTP ------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    server_version = "bosund-cloudflared"

    def log_message(self, fmt, *args):
        if not self.path.startswith(("/status.json", "/health")):
            super().log_message(fmt, *args)

    def send(self, code, body, ctype="text/html; charset=utf-8", headers=None):
        data = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def domain(self):
        host = (self.headers.get("Host") or "umbrel.local").split(":")[0]
        return host if re.fullmatch(r"[A-Za-z0-9.-]+", host) else "umbrel.local"

    def do_GET(self):
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/health":
            return self.send(200, "ok", "text/plain")
        if url.path == "/status.json":
            return self.send(200, json.dumps(get_status()), "application/json")
        if url.path == "/":
            q = urllib.parse.parse_qs(url.query)
            msg = ""
            if q.get("besked", [""])[0] in MESSAGES:
                cls, text = MESSAGES[q["besked"][0]]
                msg = f'<div class="msg {cls}">{html.escape(text)}</div>'
            return self.send(200, render_page(msg, self.domain()))
        self.send(404, "Ikke fundet", "text/plain")

    def do_POST(self):
        if urllib.parse.urlsplit(self.path).path != "/token":
            return self.send(404, "Ikke fundet", "text/plain")
        length = int(self.headers.get("Content-Length") or 0)
        if length > 64 * 1024:
            return self.send(413, "For stor", "text/plain")
        form = urllib.parse.parse_qs(self.rfile.read(length).decode("utf-8", "replace"))
        if not secrets.compare_digest(form.get("key", [""])[0], FORM_KEY):
            msg = '<div class="msg err">Siden var forældet. Prøv igen.</div>'
            return self.send(400, render_page(msg, self.domain()))
        try:
            token, _ = parse_token(form.get("token", [""])[0])
        except ValueError as e:
            msg = f'<div class="msg err">{html.escape(str(e))}</div>'
            return self.send(400, render_page(msg, self.domain()))
        write_token(token)
        restarted = restart_cloudflared()
        self.send(303, "", headers={"Location": "./?besked=" + ("gemt" if restarted else "gemt-start")})


if __name__ == "__main__":
    print(f"Lytter på port {PORT}; token i {TOKEN_FILE}; metrics fra {METRICS_URL}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
