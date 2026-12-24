"""Local dashboard: python server.py  ->  http://localhost:8765 (this computer only)."""
import json, threading, time, traceback, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import chess.svg
import analyze, insights, sync
from db import CONFIG, DB, GUEST_HOURS, GUESTS, ME, NAME, ROOT, SITE, guest

PORT = 8765
# piece drawings by Colin M.L. Burnett, bundled with python-chess
PIECES = ('<svg xmlns="http://www.w3.org/2000/svg">' + "".join(
    f'<symbol id="{"w" if k.isupper() else "b"}{k.lower()}" viewBox="0 0 45 45">{v}</symbol>'
    for k, v in chess.svg.PIECES.items()) + "</svg>").encode()
KNIGHT = chess.svg.PIECES["N"]
FAVICON = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 45 45"><rect width="45" height="45" rx="10" fill="#161b22"/>'
           f'<g transform="translate(3.4 3.2) scale(.85)">{KNIGHT}</g></svg>').encode()
# one job at a time; player is None for your own update, else the username being looked up
job = {"running": False, "player": None, "step": "", "done": 0, "total": 0, "error": None}
lock = threading.Lock()

def rebuild(p=ME):
    tmp = p.cache.with_suffix(".tmp")
    tmp.write_text(json.dumps(insights.build(p), separators=(",", ":")))
    tmp.replace(p.cache)

def refresh():
    try:
        job.update(step="Checking chess.com for new games")
        sync.sync()
        if not sync.in_scope():
            raise sync.Problem("There are no 10-minute rapid games from the last 6 months to analyse.")
        job.update(step="Stockfish is analysing new games")
        analyze.analyze(progress=lambda d, t: job.update(done=d, total=t))
        job.update(step="Updating the dashboard")
        rebuild()
    except sync.Problem as e:
        job.update(error=str(e))
    except Exception as e:
        traceback.print_exc()
        job.update(error=f"{type(e).__name__}: {e}")
    finally:
        job.update(running=False)

def remove(p):
    """Delete a guest's files. Only ever touches the guests folder."""
    for end in (".json", ".tmp", ".db", ".db-wal", ".db-shm"):
        (GUESTS / (p.user + end)).unlink(missing_ok=True)

def fresh(p):
    return p.cache.exists() and time.time() - p.cache.stat().st_mtime < GUEST_HOURS * 3600

def saved():
    """Finished guest reports, newest first."""
    files = sorted(GUESTS.glob("*.json"), key=lambda f: -f.stat().st_mtime)
    return [f.stem for f in files if fresh(guest(f.stem))]

def tidy():
    """Remove expired and half-finished guests."""
    with lock:
        busy = job["player"] if job["running"] else None
        for name in {f.name.split(".")[0] for f in GUESTS.glob("*.*")}:
            p = guest(name)
            if p and name != busy and not fresh(p):
                remove(p)

def tidy_hourly():
    while True:
        tidy()
        time.sleep(3600)

def look_up(p):
    ok = False
    try:
        job.update(step="Getting games from chess.com")
        sync.sync_guest(p)
        job.update(step="Stockfish is analysing the games")
        analyze.analyze(progress=lambda d, t: job.update(done=d, total=t), p=p)
        job.update(step="Putting the report together", total=0)
        rebuild(p)
        ok = True
    except sync.Problem as e:
        job.update(error=str(e))
    except urllib.error.HTTPError as e:
        job.update(error="chess.com is limiting requests right now. Try again in a few minutes." if e.code == 429
                   else f"chess.com returned an error ({e.code}). Try again in a few minutes.")
    except urllib.error.URLError:
        job.update(error="Couldn't reach chess.com. Check your internet connection.")
    except Exception as e:
        traceback.print_exc()
        job.update(error=f"Something went wrong ({type(e).__name__}: {e}).")
    finally:
        if not ok:
            remove(p)
        job.update(running=False)

def start(work, player=None):
    """Run work in the background. False if something else is already running."""
    with lock:
        if job["running"]:
            return job["player"] == player
        job.update(running=True, player=player, step="Starting", done=0, total=0, error=None)
        threading.Thread(target=work, daemon=True).start()
        return True

class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, kind="application/json"):
        body = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def where(self):
        """-> (parsed address, the player it is about, or None if the name is invalid)"""
        u = urlparse(self.path)
        name = parse_qs(u.query).get("player", [""])[0]
        return u, guest(name) if name and name.strip().lower() != ME.user else ME

    def do_GET(self):
        u, p = self.where()
        if p is None:
            return self.send(400, {"error": "That isn't a valid chess.com username."})
        if u.path == "/":
            self.send(200, (ROOT / "index.html").read_bytes(), "text/html")
        elif u.path == "/app.js":
            self.send(200, (ROOT / "app.js").read_bytes(), "text/javascript")
        elif u.path == "/favicon.svg":
            self.send(200, FAVICON, "image/svg+xml")
        elif u.path == "/pieces.svg":
            self.send(200, PIECES, "image/svg+xml")
        elif u.path == "/api/data":
            if p.guest and not fresh(p):
                return self.send(404, {"error": "not analysed yet"})
            self.send(200, p.cache.read_bytes())
        elif u.path == "/api/players":
            self.send(200, {"user": ME.user, "name": NAME, "site": SITE, "guests": saved()})
        elif u.path == "/api/status":
            self.send(200, job)
        elif u.path == "/api/game":
            if p.guest and not p.cache.exists():
                return self.send(404, {"error": "not found"})
            d = insights.game_detail(parse_qs(u.query).get("id", [""])[0], p)
            self.send(200 if d else 404, d or {"error": "not found"})
        else:
            self.send(404, {"error": "not found"})

    def do_POST(self):
        u, p = self.where()
        # the custom header stops other websites from triggering anything
        if self.headers.get("X-Dashboard") != "1":
            return self.send(404, {"error": "not found"})
        if p is None:
            return self.send(400, {"error": "That isn't a valid chess.com username."})
        if u.path == "/api/refresh" and not p.guest:
            return self.send(202 if start(refresh) else 409, job)
        if u.path == "/api/lookup" and p.guest:
            if fresh(p):
                return self.send(200, {"ready": True})
            return self.send(202 if start(lambda: look_up(p), p.user) else 409, job)
        if u.path == "/api/remove" and p.guest:
            with lock:
                if job["running"] and job["player"] == p.user:
                    return self.send(409, job)
                remove(p)
            return self.send(200, {})
        self.send(404, {"error": "not found"})

    def log_message(self, *a):
        pass

if __name__ == "__main__":
    newest = max(p.stat().st_mtime for p in (DB, CONFIG, ROOT / "insights.py", ROOT / "db.py"))
    if not ME.cache.exists() or ME.cache.stat().st_mtime < newest:
        print("Building dashboard data...", flush=True)
        rebuild()
    threading.Thread(target=tidy_hourly, daemon=True).start()
    print(f"Chess dashboard: http://localhost:{PORT}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
