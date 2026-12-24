"""Fetch new games, analyse them with Stockfish and update the dashboard.
usage: python update.py [--open]   (--open also shows the dashboard, starting it if needed)"""
import subprocess, sys, time, urllib.request, webbrowser
import server

URL = f"http://localhost:{server.PORT}"

def running():
    try:
        return urllib.request.urlopen(URL + "/api/status", timeout=2).status == 200
    except OSError:
        return False

server.refresh()
if server.job["error"]:
    sys.exit("Couldn't update: " + server.job["error"])
print("Dashboard updated.")
if "--open" in sys.argv:
    if not running():
        subprocess.Popen([sys.executable, str(server.ROOT / "server.py")], start_new_session=True,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(40):
            if running():
                break
            time.sleep(0.5)
    webbrowser.open(URL)
