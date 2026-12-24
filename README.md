# Chess Dashboard

A private dashboard for your chess.com games. It downloads your 10-minute rapid games from the last
6 months, grades every move with Stockfish, and shows where you win and lose points. Everything runs
on your own computer: there is no account, server or API key.

- **Overview:** results, rating, accuracy and trends
- **Openings, mistakes, time and habits:** what goes wrong most often, and when
- **Brilliant and tricky moves:** found using chess.com's published definitions
- **Game viewer:** step through any game with Stockfish's evaluation
- **Look up a player:** analyse someone else's last 50 games and compare them with yours

## Start

You need macOS, Python 3.10 or newer, and [Stockfish](https://stockfishchess.org):

    brew install stockfish
    git clone https://github.com/thukralansh/chess-dashboard.git
    cd chess-dashboard
    ./chess

The first run installs two Python packages in a local `.venv`, asks for your chess.com username and
analyses your games. Hundreds of games can take 20 minutes or more; it is safe to stop and restart.
After that, only new games are analysed.

    ./chess           # start it and open http://localhost:8765
    ./chess update    # get new games first, then open it
    ./chess publish   # update your read-only copy, if you share one
    ./chess stop      # stop it

To run `chess` from anywhere, link it into a folder on your PATH:

    mkdir -p ~/.local/bin && ln -sf "$PWD/chess" ~/.local/bin/chess

You can also update with "Get new games" on the page, or by double-clicking
`Update Chess Dashboard.command` in Finder.

## Looking up other players

Type a chess.com username (or paste a profile link) in the search box. It analyses their last 50
10-minute rapid games from the past year, which takes a minute or two. The Compare tab puts your
last 50 games next to theirs, and "My stats" takes you back.

Each player gets their own files in `guests/`, never in your database. They are deleted after 24
hours, or straight away with "Delete report".

## Sharing a read-only copy

`./chess publish` builds a copy of your finished report in `live/` that runs on
[Streamlit Community Cloud](https://streamlit.io/cloud). Visitors can browse it, but they can't look
up players or fetch games: that only happens on your computer. **Everything in your report, including
opponents' usernames, is visible to anyone who can open the app.**

To set it up once, with the [GitHub CLI](https://cli.github.com):

    .venv/bin/python publish.py --build
    cd live && git init -b main && git add -A && git commit -m "Dashboard"
    gh repo create chess-dashboard-live --private --source=. --push

Then deploy that repository on Streamlit with `streamlit_app.py` as the main file. After that,
`./chess update` followed by `./chess publish` refreshes the app.

## How it works

    chess.com public API -> sync.py -> chess.db (SQLite) -> analyze.py (Stockfish)
                                          -> insights.py -> data.json -> server.py -> index.html + app.js

- `chess` sets up, starts, updates and stops everything
- `configure.py` asks for your username on the first run
- `db.py` holds the database schema, `SCOPE` (which games are covered) and the lookup limits
- `sync.py` downloads games, fetching only months that changed
- `analyze.py` runs Stockfish on every position, using several CPU cores
- `insights.py` grades moves and tags the cause of each mistake
- `server.py` serves the page to this computer only, using Python's standard library
- `index.html` and `app.js` are the page: plain JavaScript and SVG, no build step
- `update.py` is the script behind `./chess update`
- `publish.py` and `streamlit/` build the read-only copy

Grades are by winning chances lost in one move: inaccuracy 5+, mistake 10+, blunder 20+ points.
Accuracy uses Lichess's published formulas, so it reads higher than chess.com's score.

## Your data

To link your own website at the bottom of the page, add `"website": "https://..."` to
`config.json`.

Your username (`config.json`), games, reports and lookups stay on your computer and are listed in
`.gitignore`, unless you choose to share a read-only copy. To switch to another username, delete `config.json`, `chess.db` and `data.json`, then
run `./chess` again.

## Credits

[python-chess](https://github.com/niklasf/python-chess), which includes the piece drawings by
Colin M.L. Burnett, and [Stockfish](https://stockfishchess.org). Not affiliated with chess.com.

## Author and licence

Created and owned by [thukralansh](https://github.com/thukralansh).

Copyright (C) 2026 thukralansh. Free software under the [GNU General Public License v3.0](LICENSE):
you may use, change and share it, but anything you distribute that is based on it must stay under
the same licence, with its source code available. It comes with no warranty.
