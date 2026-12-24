"""Build a read-only copy of your dashboard for Streamlit in live/, and push it if live/ is a git repository.
usage: python publish.py [--build]   (--build stops before pushing)

The copy is public to anyone who can open the app. It shows your username, never the name in config.json."""
import base64, gzip, json, shutil, subprocess, sys
import insights
from db import ME, NAME, ROOT, SITE
from server import FAVICON, PIECES

LIVE, SOURCE = ROOT / "live", ROOT / "streamlit"

def build():
    if not ME.cache.exists():
        sys.exit("There's no report to publish yet. Run ./chess first.")
    report = json.loads(ME.cache.read_text())
    report["name"] = ME.user
    details = {g["id"]: insights.game_detail(g["id"]) for g in report["games"]}
    data = json.dumps({"site": SITE, "report": report, "details": details, "pieces": PIECES.decode()}, separators=(",", ":"))
    if NAME.lower() != ME.user and NAME.lower() in data.lower():
        sys.exit("Stopped: the name in config.json would have been published.")
    page = (ROOT / "index.html").read_text()
    tag = '<script src="/app.js"></script>'
    assert page.count(tag) == 1
    packed = base64.b64encode(gzip.compress(data.encode(), mtime=0)).decode()
    page = page.replace('<link rel="icon" type="image/svg+xml" href="/favicon.svg">\n', "").replace("Loading your games", "Loading games").replace(
        tag, f'<script type="text/plain" id="packed">{packed}</script>\n<script>{(SOURCE / "live.js").read_text()}</script>\n'
             f'<script>{(ROOT / "app.js").read_text()}</script>')
    (LIVE / ".streamlit").mkdir(parents=True, exist_ok=True)
    (LIVE / "dashboard.html").write_text(page)
    (LIVE / "favicon.svg").write_bytes(FAVICON)
    for f in ("streamlit_app.py", "requirements.txt"):
        shutil.copy(SOURCE / f, LIVE / f)
    shutil.copy(SOURCE / "config.toml", LIVE / ".streamlit" / "config.toml")
    print(f"Built {len(details)} games, {len(page) / 1e6:.1f} MB.")

def push():
    git = lambda *a: subprocess.run(["git", "-C", str(LIVE), *a], capture_output=True, text=True)
    if not (LIVE / ".git").exists():
        return print("live/ isn't a git repository yet, so nothing was pushed. See the README.")
    git("add", "-A")
    if git("diff", "--cached", "--quiet").returncode:
        r = git("commit", "-m", "Update dashboard")
        if r.returncode:
            sys.exit("Couldn't save the update: " + (r.stderr or r.stdout))
    r = git("push", "origin", "HEAD")
    if r.returncode:
        sys.exit("Couldn't push: " + r.stderr)
    print("Published. The app updates in a minute or so.")

if __name__ == "__main__":
    build()
    if "--build" not in sys.argv:
        push()
