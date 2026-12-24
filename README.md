# Chess Dashboard

**[See it live: ansh-chess.streamlit.app](https://ansh-chess.streamlit.app)**

A dashboard for your chess.com games. It downloads your 10-minute rapid games from the last 6 months,
grades every move with Stockfish, and shows where you win and lose points. It runs on your own
computer, with no account or API key.

- **Overview:** results, rating, accuracy and trends
- **Openings, mistakes, phases, time and habits:** what goes wrong most often, and when
- **Brilliant and tricky moves:** found using chess.com's published definitions
- **Games:** step through any game with Stockfish's evaluation
- **Player lookup:** analyse someone else's last 50 games and compare them with yours

## Getting started

You need macOS, Python 3.10 or newer, and [Stockfish](https://stockfishchess.org).

```bash
brew install stockfish
git clone https://github.com/thukralansh/chess-dashboard.git
cd chess-dashboard
./chess
```

The first run asks for your chess.com username, then analyses your games. Hundreds of games can take
20 minutes or more, and it is safe to stop and restart. After that, only new games are analysed.

| Command | What it does |
|---|---|
| `./chess` | Start the dashboard and open http://localhost:8765 |
| `./chess update` | Get new games, then open it |
| `./chess publish` | Update your read-only copy, if you share one |
| `./chess stop` | Stop it |

"Get new games" on the page and double-clicking `Update Chess Dashboard.command` also update it.
To run `chess` from any folder:

```bash
mkdir -p ~/.local/bin && ln -sf "$PWD/chess" ~/.local/bin/chess
```

## Looking up other players

Type a username or paste a profile link in the search box. It analyses their last 50 10-minute rapid
games from the past year, which takes a minute or two. The Compare tab puts your last 50 games next
to theirs.

Lookups are kept apart from your own games and deleted after 24 hours, or straight away with
"Delete report".

## Sharing a read-only copy

You can put a copy of your report on [Streamlit Community Cloud](https://streamlit.io/cloud), like the
live one above. Visitors can browse it, but can't look up players or fetch games. **Anyone who can
open the app can see everything in your report, including your opponents' usernames.**

Set it up once with the [GitHub CLI](https://cli.github.com), then deploy the new repository on
Streamlit with `streamlit_app.py` as the main file:

```bash
.venv/bin/python publish.py --build
cd live && git init -b main && git add -A && git commit -m "Dashboard"
gh repo create chess-dashboard-live --private --source=. --push
```

After that, run `./chess update` and then `./chess publish` to refresh it.

## How it works

```
chess.com API → sync.py → chess.db → analyze.py (Stockfish) → insights.py → data.json → server.py → page
```

| File | Role |
|---|---|
| `chess` | Sets up, starts, updates and stops everything |
| `configure.py` | Asks for your username on the first run |
| `db.py` | Database schema, which games are covered, and lookup limits |
| `sync.py` | Downloads games, fetching only months that changed |
| `analyze.py` | Runs Stockfish on every position, using several CPU cores |
| `insights.py` | Grades moves and finds the cause of each mistake |
| `server.py` | Serves the page to this computer only |
| `index.html`, `app.js` | The page: plain JavaScript and SVG, no build step |
| `update.py` | Runs behind `./chess update` |
| `publish.py`, `streamlit/` | Build the read-only copy |

Moves are graded by the winning chances they lose: inaccuracy 5+, mistake 10+, blunder 20+ points.
Accuracy uses Lichess's published formulas, so it reads higher than chess.com's score.

## Your data

Your username, games, reports and lookups stay on your computer unless you share a read-only copy.
Git ignores them all. To switch to another username, delete `config.json`, `chess.db` and
`data.json`, then run `./chess` again.

## Credits and licence

Created and owned by [thukralansh](https://github.com/thukralansh). Copyright (C) 2026 thukralansh,
under the [GNU General Public License v3.0](LICENSE).

Built with [python-chess](https://github.com/niklasf/python-chess), including its piece drawings by
Colin M.L. Burnett, and [Stockfish](https://stockfishchess.org). Not affiliated with chess.com.
