"""Evaluate every position with local Stockfish. Resumable: finished positions are kept.
usage: analyze.py [--limit GAMES]   (which games: SCOPE in db.py)"""
import argparse, io, os, shutil, sqlite3, threading, time
from concurrent.futures import ThreadPoolExecutor, as_completed
import chess, chess.engine, chess.pgn
from db import ME, connect

NODES = 60_000             # fixed budget: repeatable; within ~1 win% of a 200k search on average
WORKERS = max(1, (os.cpu_count() or 2) - 2)
_local, _engines = threading.local(), []

def _init():
    e = chess.engine.SimpleEngine.popen_uci(
        ["nice", "-n", "10", shutil.which("stockfish") or "/opt/homebrew/bin/stockfish"])
    e.configure({"Threads": 1, "Hash": 32})
    _local.engine = e
    _engines.append(e)

def _run(gid, fens):
    out = []
    for epd, fen in fens:
        b = chess.Board(fen)
        i = _local.engine.analyse(b, chess.engine.Limit(nodes=NODES), game=gid)
        s = i["score"].white()
        pv = i.get("pv", [])[:8]
        out.append((epd, s.score(), s.mate(), pv[0].uci() if pv else None,
                    " ".join(m.uci() for m in pv), i.get("depth")))
    return out

def _quit():
    while _engines:
        _engines.pop().quit()

def known():
    """Scores already worked out for your own games. Read-only: guests never write to your data."""
    if not ME.db.exists():
        return {}
    con = sqlite3.connect(f"{ME.db.as_uri()}?mode=ro", uri=True, timeout=60)
    try:
        return {r[0]: r for r in con.execute("SELECT * FROM evals")}
    finally:
        con.close()

def second_best(fens):
    """[(epd, fen)] -> [(epd, cp, mate)] for the second-best move, from White's side."""
    def one(item):
        lines = _local.engine.analyse(chess.Board(item[1]), chess.engine.Limit(nodes=2 * NODES), multipv=2, game=item[0])
        s = lines[-1]["score"].white()
        return item[0], s.score(), s.mate()
    try:
        with ThreadPoolExecutor(WORKERS, initializer=_init) as ex:
            return list(ex.map(one, fens))
    finally:
        _quit()

def analyze(limit=None, progress=None, p=ME):
    con = connect(p)
    shared = known() if p.guest else {}
    seen = {r[0] for r in con.execute("SELECT epd FROM evals")}
    tasks, n = [], 0
    for g in con.execute(f"SELECT id,pgn FROM games WHERE {p.scope} ORDER BY end_time DESC").fetchall():
        if limit and n >= limit:
            break
        n += 1
        game = chess.pgn.read_game(io.StringIO(g["pgn"]))
        if game is None:
            continue
        b, todo = game.board(), []
        for mv in [None, *game.mainline_moves()]:
            if mv:
                b.push(mv)
            epd = b.epd()
            if epd not in seen and not b.is_game_over():
                seen.add(epd)
                if epd in shared:
                    con.execute("INSERT OR REPLACE INTO evals VALUES(?,?,?,?,?,?)", shared[epd])
                    continue
                todo.append((epd, b.fen()))
        if todo:
            tasks.append((g["id"], todo))
    con.commit()
    total, done, t0 = sum(len(t[1]) for t in tasks), 0, time.time()
    print(f"{n} games, {total} new positions, {WORKERS} workers", flush=True)
    if progress: progress(0, total)
    if tasks:
        try:
            with ThreadPoolExecutor(WORKERS, initializer=_init) as ex:
                for k, f in enumerate(as_completed([ex.submit(_run, *t) for t in tasks])):
                    rows = f.result()
                    con.executemany("INSERT OR REPLACE INTO evals VALUES(?,?,?,?,?,?)", rows)
                    con.commit()
                    done += len(rows)
                    if progress: progress(done, total)
                    if k % 50 == 0:
                        el = time.time() - t0
                        print(f"{done}/{total} {el:.0f}s eta {el/done*(total-done)/60:.1f}min", flush=True)
        finally:
            _quit()
    con.close()
    print(f"done {done} in {time.time()-t0:.0f}s", flush=True)

if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--limit", type=int)
    analyze(p.parse_args().limit)
