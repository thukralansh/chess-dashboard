"""Download games from the chess.com public API into chess.db (only changed months)."""
import gzip, json, re, time, urllib.error, urllib.request
from db import GUEST_GAMES, GUEST_MONTHS, SCOPE, USER, connect

API = f"https://api.chess.com/pub/player/{USER}/games/archives"

def get(url, etag=None):
    h = {"User-Agent": "chess-dashboard/0.1", "Accept-Encoding": "gzip"}
    if etag:
        h["If-None-Match"] = etag
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
            body = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                body = gzip.decompress(body)
            return json.loads(body), r.headers.get("ETag")
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return None, etag
        raise

def opening_name(url):
    """.../openings/Caro-Kann-Defense-Advance-Variation-3...Bf5 -> readable name"""
    slug = (url or "").rstrip("/").split("/")[-1]
    slug = re.split(r"-\d+\.|\.\.\.", slug)[0]
    return slug.replace("-", " ").strip() or "Unknown"

class Problem(Exception):
    """Something to tell the person at the screen in plain words."""

def store(con, user, g, pgn=True):
    me = "white" if g["white"]["username"].lower() == user else "black"
    opp = "black" if me == "white" else "white"
    mine, theirs = g[me]["result"], g[opp]["result"]
    outcome = "win" if mine == "win" else "loss" if theirs == "win" else "draw"
    eco = re.search(r'\[ECO "([^"]+)"', g.get("pgn", ""))
    con.execute("INSERT OR REPLACE INTO games VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
        g["uuid"], g["url"], g["end_time"], g["time_class"], g["time_control"],
        int(g["rated"]), me, g[me]["rating"], g[opp]["rating"], g[opp]["username"],
        outcome, theirs if outcome == "win" else mine,
        eco and eco[1], opening_name(g.get("eco")),
        g.get("accuracies", {}).get(me), g.get("pgn", "") if pgn else "", g.get("initial_setup")))

def finish(con, **meta):
    for k, v in {"updated": int(time.time()), **meta}.items():
        con.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (k, str(v)))
    con.commit()

def sync():
    """Your own games, all months."""
    con = connect()
    before = con.execute("SELECT count(*) FROM games").fetchone()[0]
    for url in get(API)[0]["archives"]:
        row = con.execute("SELECT etag FROM archives WHERE url=?", (url,)).fetchone()
        data, etag = get(url, row and row["etag"])
        if data is None:
            continue
        for g in data["games"]:
            if g["rules"] == "chess":
                store(con, USER, g)
        con.execute("INSERT OR REPLACE INTO archives VALUES(?,?)", (url, etag))
        con.commit()
    finish(con)
    new = con.execute("SELECT count(*) FROM games").fetchone()[0] - before
    con.close()
    return new

def in_scope():
    """How many of your own games the dashboard covers."""
    con = connect()
    try:
        return con.execute(f"SELECT count(*) FROM games WHERE {SCOPE}").fetchone()[0]
    finally:
        con.close()

def sync_guest(p):
    """A looked-up player's newest months, going back only until there are enough games."""
    base = f"https://api.chess.com/pub/player/{p.user}"
    try:
        profile = get(base)[0]
        best = get(base + "/stats")[0].get("chess_rapid", {}).get("best", {})
        months = get(base + "/games/archives")[0]["archives"]
    except urllib.error.HTTPError as e:
        if e.code in (404, 410):
            raise Problem(f"There's no chess.com player called {p.user}. Check the spelling.")
        raise
    con, n = connect(p), 0
    try:
        for url in reversed(months[-GUEST_MONTHS:]):
            for g in get(url)[0]["games"]:
                if g["rules"] != "chess":
                    continue
                ours = g["time_class"] == "rapid" and g["time_control"] == "600"
                store(con, p.user, g, pgn=ours)       # others are only context: what was played just before
                n += ours
            if n >= GUEST_GAMES:
                break
        finish(con, name=profile["url"].rstrip("/").split("/")[-1],
               **({"peak": best["rating"], "peak_t": best["date"]} if best else {}))
    finally:
        con.close()
    if not n:
        raise Problem(f"{p.user} hasn't played any 10-minute rapid games in the last year, so there's nothing to analyse.")

if __name__ == "__main__":
    print(f"{sync()} new games")
