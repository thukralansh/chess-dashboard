"""Shared paths, players and database schema."""
import json, re, sqlite3, sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DB = ROOT / "chess.db"
CONFIG = ROOT / "config.json"  # whose games to analyse; stays on this computer
try:
    _config = json.loads(CONFIG.read_text())
    USER = _config["username"].strip().lower()
    NAME = _config.get("name") or USER      # shown at the top of the dashboard
    SITE = _config.get("website") or ""     # optional link at the bottom
except FileNotFoundError:
    sys.exit("No config.json yet. Run ./chess to set up, or copy config.example.json.")

# Which games the dashboard covers: 10-minute rapid, rolling last 6 months
SCOPE = ("time_class='rapid' AND time_control='600' "
         "AND end_time >= CAST(strftime('%s','now','-6 months') AS INTEGER)")

# Players you look up: their latest 10-minute rapid games, kept in their own files for a day
GUESTS = ROOT / "guests"
GUEST_GAMES, GUEST_MONTHS, GUEST_HOURS = 50, 12, 24
GUEST_SCOPE = ("id IN (SELECT id FROM games WHERE time_class='rapid' AND time_control='600' "
               f"ORDER BY end_time DESC LIMIT {GUEST_GAMES})")

@dataclass(frozen=True)
class Player:
    user: str          # chess.com username, lower case
    db: Path           # games and evaluations
    cache: Path        # finished report the page reads
    scope: str
    guest: bool = True

ME = Player(USER, DB, ROOT / "data.json", SCOPE, guest=False)

def guest(name):
    """Player for a looked-up username, or None if it can't be a chess.com username."""
    name = name.strip().lower()
    if not re.fullmatch(r"[a-z0-9_-]{2,30}", name):
        return None
    return Player(name, GUESTS / f"{name}.db", GUESTS / f"{name}.json", GUEST_SCOPE)

SCHEMA = """
CREATE TABLE IF NOT EXISTS games(
  id TEXT PRIMARY KEY, url TEXT, end_time INTEGER, time_class TEXT, time_control TEXT,
  rated INTEGER, color TEXT, my_rating INTEGER, opp_rating INTEGER, opponent TEXT,
  outcome TEXT, how TEXT, eco TEXT, opening TEXT, cc_accuracy REAL, pgn TEXT, start_fen TEXT);
CREATE TABLE IF NOT EXISTS archives(url TEXT PRIMARY KEY, etag TEXT);
CREATE TABLE IF NOT EXISTS evals(
  epd TEXT PRIMARY KEY, cp INTEGER, mate INTEGER, best TEXT, pv TEXT, depth INTEGER);
CREATE TABLE IF NOT EXISTS second(epd TEXT PRIMARY KEY, cp INTEGER, mate INTEGER);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT);
"""  # cp and mate are from White's point of view

def connect(p=ME):
    p.db.parent.mkdir(exist_ok=True)
    con = sqlite3.connect(p.db, timeout=60)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.executescript(SCHEMA)
    return con
