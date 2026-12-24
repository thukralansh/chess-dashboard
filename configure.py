"""First-run setup: asks whose games to analyse and saves the answer in config.json."""
import json, re, sys, urllib.error, urllib.request
from pathlib import Path

FILE = Path(__file__).resolve().parent / "config.json"

def ask():
    while True:
        user = input("Your chess.com username: ").strip().lower()
        if not re.fullmatch(r"[a-z0-9_-]{2,30}", user):
            print("That isn't a valid chess.com username.")
            continue
        try:
            urllib.request.urlopen(urllib.request.Request(
                f"https://api.chess.com/pub/player/{user}", headers={"User-Agent": "chess-dashboard/0.1"}), timeout=30).close()
        except urllib.error.HTTPError as e:
            if e.code in (404, 410):
                print("There's no chess.com player with that name. Check the spelling.")
                continue
            sys.exit(f"chess.com returned an error ({e.code}). Try again in a few minutes.")
        except urllib.error.URLError as e:
            sys.exit(f"Couldn't reach chess.com ({e.reason}).")
        return user, input(f"Name to show on the dashboard [{user}]: ").strip() or user

if __name__ == "__main__":
    try:
        user, name = ask()
    except (EOFError, KeyboardInterrupt):
        sys.exit("\nSetup cancelled.")
    FILE.write_text(json.dumps({"username": user, "name": name}, ensure_ascii=False) + "\n")
