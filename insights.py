"""Turn stored Stockfish evaluations into graded, tagged mistakes and per-game summaries."""
import io, math, re
import chess, chess.pgn
from db import ME, NAME, connect

INACCURACY, MISTAKE, BLUNDER = 5, 10, 20      # win-chance points lost by one move
VAL = {chess.PAWN: 1, chess.KNIGHT: 3, chess.BISHOP: 3, chess.ROOK: 5, chess.QUEEN: 9, chess.KING: 0}
FAMILY = re.compile(r"^(.*?\b(?:Defense|Game|Opening|Attack|Gambit|System))\b")

def win(cp, mate):
    """White's winning chances, 0-100 (Lichess's published centipawn curve)."""
    if mate is not None:
        return 100.0 if mate > 0 else 0.0
    return 100 / (1 + math.exp(-0.00368208 * cp))

def balance(b, side):
    return sum(VAL[p.piece_type] * (1 if p.color == side else -1) for p in b.piece_map().values())

def phase(b, ply):
    heavy = sum(VAL[p.piece_type] for p in b.piece_map().values() if p.piece_type != chess.PAWN)
    return "endgame" if heavy <= 26 else "opening" if ply < 20 else "middlegame"

def line_gain(b, pv, side):
    """Material change for `side` along a line, ignoring a capture the line stops on."""
    b, start, out = b.copy(stack=False), balance(b, side), 0
    for i, u in enumerate(pv):
        m = chess.Move.from_uci(u)
        if m not in b.legal_moves:
            break
        cap = b.is_capture(m)
        b.push(m)
        if not (cap and i == len(pv) - 1) or i == 0:
            out = balance(b, side) - start
    return out

def is_fork(b, move):
    """After `move`, does the moved piece hit two or more bigger, or loose, enemy pieces?"""
    side = b.turn
    a = b.copy(stack=False)
    a.push(move)
    p = a.piece_at(move.to_square)
    hits = 0
    for s in a.attacks(move.to_square):
        t = a.piece_at(s)
        if t and t.color != side and t.piece_type != chess.PAWN and (
                t.piece_type == chess.KING or VAL[t.piece_type] > VAL[p.piece_type]
                or not a.is_attacked_by(not side, s)):
            hits += 1
    return hits >= 2

def cause(b, mv, before, after):
    """Main reason a move lost winning chances -> (tag, piece involved)."""
    me = b.turn
    sgn = 1 if me else -1
    bm = before["mate"] * sgn if before["mate"] is not None else None
    a = b.copy(stack=False)
    a.push(mv)
    am = after["mate"] * sgn if after and after["mate"] is not None else None
    if am is not None and -5 <= am <= 0 and not (bm is not None and bm < 0):
        return "allowed_mate", None
    if bm is not None and 0 < bm <= 5 and not (am is not None and am > 0):
        return "missed_mate", None
    bpv = (before["pv"] or "").split()
    apv = (after["pv"] or "").split() if after else []
    lost = -line_gain(b, [mv.uci()] + apv, me)
    gain = line_gain(b, bpv, me)
    if lost >= 2 and lost >= gain and apv:
        r = chess.Move.from_uci(apv[0])
        victim = a.piece_at(r.to_square)
        if victim and victim.color == me and victim.piece_type != chess.PAWN:
            loose = not a.is_attacked_by(me, r.to_square)
            if loose or VAL[a.piece_at(r.from_square).piece_type] < VAL[victim.piece_type]:
                return "hung_piece", chess.piece_name(victim.piece_type)
        if is_fork(a, r):
            return "allowed_fork", None
        return "allowed_tactic", None
    if gain >= 2 and bpv:
        m = chess.Move.from_uci(bpv[0])
        victim = b.piece_at(m.to_square)
        if victim and victim.piece_type != chess.PAWN:
            return "missed_capture", chess.piece_name(victim.piece_type)
        if is_fork(b, m):
            return "missed_fork", None
        return "missed_tactic", None
    if lost >= 1 and apv:
        return "lost_pawn", None
    if gain >= 1:
        return "missed_pawn", None
    return "positional", None

# ---- brilliant and tricky moves, following chess.com's published definitions ----
# support.chess.com/en/articles/8572705  Brilliant: a best or nearly best move that is a good piece
# sacrifice, when you are not badly placed after it and were not completely winning without it.
# Tricky: a Good move or Inaccuracy that is a sacrifice, fork or mate threat, when the best move is not
# the same kind of threat; retreats and simple recaptures don't count. They also require that most
# players at your rating would not play it, which needs their data and is not checked here.
NEARLY_BEST, NOT_BAD, ALREADY_WON = 2, 45, 90
STILL_A_GAME = 15, 95          # in won or lost positions almost any move looks "good", so skip those

def take(b, sq):
    """Material the side to move nets by capturing on sq, cheapest piece first."""
    caps = [m for m in b.legal_moves if m.to_square == sq and b.is_capture(m)]
    if not caps:
        return 0
    m = min(caps, key=lambda m: VAL[b.piece_type_at(m.from_square)] or 99)
    won = VAL[b.piece_type_at(sq)] if b.piece_at(sq) else 1
    a = b.copy(stack=False)
    a.push(m)
    return won - max(0, take(a, sq))

def best_take(b):
    return max(((take(b, s), s) for s in {m.to_square for m in b.legal_moves if b.is_capture(m)}), default=(0, None))

def sacrifice(b, mv):
    """(piece, square) given up by mv, or None. Trades and pieces that were lost anyway don't count."""
    me, got = b.turn, 0
    if b.is_capture(mv):
        got = VAL[b.piece_type_at(mv.to_square)] if b.piece_at(mv.to_square) else 1
    if mv.promotion:
        return None
    a = b.copy(stack=False)
    a.push(mv)
    before = None                                    # what the opponent could already take
    if not b.is_check():
        before = b.copy(stack=False)
        before.push(chess.Move.null())
    for sq in {m.to_square for m in a.legal_moves if a.is_capture(m)}:
        v = a.piece_at(sq)
        if not v or v.piece_type == chess.PAWN or take(a, sq) - got < 2:
            continue
        if sq != mv.to_square:
            # another piece is left hanging: only counts if this move is what exposed it
            if got or a.is_check() or before is None or take(before, sq) >= 2:
                continue
        elif not got and before is not None and take(before, mv.from_square) >= 2:
            continue                                 # it was already lost where it stood
        # if accepted, can we simply take something as big straight back?
        cap = min((m for m in a.legal_moves if m.to_square == sq), key=lambda m: VAL[a.piece_type_at(m.from_square)] or 99)
        c = a.copy(stack=False)
        c.push(cap)
        if take(a, sq) - got - max(0, best_take(c)[0] if take(a, sq) == VAL[v.piece_type] else 0) >= 2:
            return chess.piece_name(v.piece_type), sq
    return None

def threatens_mate(b, mv):
    a = b.copy(stack=False)
    a.push(mv)
    if a.is_check() or a.is_game_over():
        return False
    a.push(chess.Move.null())
    for m in a.legal_moves:
        a.push(m)
        mate = a.is_checkmate()
        a.pop()
        if mate:
            return True
    return False

def threats(b, mv):
    a = b.copy(stack=False)
    a.push(mv)
    out = {}
    piece = sacrifice(b, mv)
    if piece:
        out["sacrifice"] = piece
    if b.piece_type_at(mv.from_square) != chess.KING and is_fork(b, mv) and take(a, mv.to_square) <= 0:
        out["fork"] = None
    if threatens_mate(b, mv):
        out["mate threat"] = None
    return out

def special(m, last_to):
    """-> (kind, why, piece) for one of my moves, or None. Brilliant still needs the second-best check."""
    b, mv, sgn = m["board"], m["move"], 1 if m["board"].turn else -1
    after = m["wa"] if sgn == 1 else 100 - m["wa"]
    if m["loss"] <= NEARLY_BEST:
        if after >= NOT_BAD and b.legal_moves.count() > 1:
            piece = sacrifice(b, mv)
            if piece:
                return "brilliant", "sacrifice", piece[0]
    elif m["loss"] < MISTAKE and after >= STILL_A_GAME[0] and after + m["loss"] <= STILL_A_GAME[1]:
        cap = b.is_capture(mv)
        back = (chess.square_rank(mv.to_square) - chess.square_rank(mv.from_square)) * sgn < 0
        if (cap and mv.to_square == last_to) or (back and not cap and not b.gives_check(mv)):
            return None
        mine = threats(b, mv)
        if mine:
            best = threats(b, chess.Move.from_uci(m["before"]["best"]))
            for why in ("sacrifice", "fork", "mate threat"):
                if why in mine and why not in best:
                    return "tricky", why, mine[why] and mine[why][0]
    return None

def san_line(b, pv, n=5):
    b, out = b.copy(stack=False), []
    for u in pv[:n]:
        m = chess.Move.from_uci(u)
        if m not in b.legal_moves:
            break
        out.append(b.san(m))
        b.push(m)
    return out

def replay(pgn, evals):
    """Yield every move with evaluations either side; stops where evaluations are missing."""
    game = chess.pgn.read_game(io.StringIO(pgn))
    b, clocks = game.board(), {True: None, False: None}
    for ply, node in enumerate(game.mainline()):
        mv, before = node.move, evals(b.epd())
        a = b.copy(stack=False)
        a.push(mv)
        over = a.is_game_over()
        after = None if over else evals(a.epd())
        clk, prev = node.clock(), clocks[b.turn]
        clocks[b.turn] = clk
        if before is None or (after is None and not over):
            yield None
            return
        wb = win(before["cp"], before["mate"])
        wa = ((100 if b.turn else 0) if a.is_checkmate() else 50) if over else win(after["cp"], after["mate"])
        sgn = 1 if b.turn else -1
        loss = 0.0 if mv.uci() == before["best"] else max(0.0, (wb - wa) * sgn)
        yield dict(ply=ply, board=b.copy(stack=False), move=mv, before=before, after=after, wb=wb, wa=wa,
                   loss=loss, clk=clk, spent=(prev - clk) if prev is not None and clk is not None else None)
        b.push(mv)

def grade(loss):
    return "blunder" if loss >= BLUNDER else "mistake" if loss >= MISTAKE else "inaccuracy" if loss >= INACCURACY else None

def move_accuracy(loss):
    return max(0.0, min(100.0, 103.1668 * math.exp(-0.04354 * loss) - 3.1669))

def pretty(name):
    name = re.sub(r"\b(King|Queen|Bishop|Petrov|Alekhine|Bird|Anderssen|Owen|Damiano|Greco)s (?=Pawn|Gambit|Opening|Defense|Attack|Indian|Fianchetto|Knight)", r"\1's ", name)
    return name.replace("Van t Kruijs", "Van 't Kruijs").replace("Caro Kann", "Caro-Kann")

def family(name):
    m = FAMILY.match(name)
    return m[1] if m else " ".join(name.split()[:3])

def build(p=ME):
    con = connect(p)
    lookup = lambda epd: con.execute("SELECT * FROM evals WHERE epd=?", (epd,)).fetchone()
    games, moments, gems, prev = [], [], [], None
    rows = con.execute("SELECT * FROM games ORDER BY end_time").fetchall()
    ids = {r[0] for r in con.execute(f"SELECT id FROM games WHERE {p.scope}")}
    for r in rows:
        # context: the previous game of any speed, if this one ended within an hour of it
        ctx = "fresh"
        if prev and r["end_time"] - prev["end_time"] < 3600:
            ctx = "after_" + prev["outcome"]
        prev = r
        if r["id"] not in ids:
            continue
        me = r["color"] == "white"
        g = {k: r[k] for k in ("id", "url", "end_time", "color", "my_rating", "opp_rating", "opponent",
                               "outcome", "how", "eco", "opening", "cc_accuracy")}
        g["opening"] = pretty(r["opening"])
        g.update(family=family(g["opening"]), ctx=ctx, analyzed=True, plies=0, exit=None, best=0, worst=100)
        ph, clock, accs, mine, final_clock = {}, {}, [], [], None
        found, last_to = [], None
        for m in replay(r["pgn"], lookup):
            if m is None:
                g["analyzed"] = False
                break
            g["plies"] += 1
            mywin = m["wa"] if me else 100 - m["wa"]
            if m["ply"] == 7:
                g["early"] = _after(m).fen()      # shown as the opening's picture
            if m["ply"] == 19:
                g["exit"] = round(mywin, 1)
            if m["board"].turn != me:
                last_to = m["move"].to_square if m["board"].is_capture(m["move"]) else None
                if found and found[-1]["ply"] == m["ply"] - 1:
                    found[-1]["worked"] = m["loss"] >= MISTAKE
                continue
            sp = special(m, last_to)
            if sp:
                found.append(dict(
                    g=r["id"], t=r["end_time"], color=r["color"], ply=m["ply"], kind=sp[0], why=sp[1], piece=sp[2],
                    loss=round(m["loss"], 1), before=round(m["wb"] if me else 100 - m["wb"], 1), after=round(mywin, 1),
                    epd=m["board"].epd(), fen=m["board"].fen(), played=m["board"].san(m["move"]), playedUci=m["move"].uci(),
                    isBest=m["move"].uci() == m["before"]["best"], worked=False,
                    reply=san_line(_after(m), (m["after"]["pv"] or "").split()) if m["after"] else []))
            g["best"], g["worst"] = max(g["best"], mywin), min(g["worst"], mywin)
            acc = move_accuracy(m["loss"])
            accs.append(acc)
            part = phase(m["board"], m["ply"])
            bad = m["loss"] >= MISTAKE
            s = ph.setdefault(part, [0, 0.0, 0])          # moves, accuracy sum, mistakes+blunders
            s[0] += 1; s[1] += acc; s[2] += bad
            if m["clk"] is not None:
                final_clock = m["clk"]
                pace = "unknown" if m["spent"] is None else "under 3s" if m["spent"] < 3 else \
                       "3-10s" if m["spent"] < 10 else "10-30s" if m["spent"] < 30 else "over 30s"
                left = "under 1 min" if m["clk"] < 60 else "1-3 min" if m["clk"] < 180 else "over 3 min"
                for k in ("pace:" + pace, "left:" + left):
                    c = clock.setdefault(k, [0, 0])
                    c[0] += 1; c[1] += bad
            gr = grade(m["loss"])
            if gr:
                tag, piece = cause(m["board"], m["move"], m["before"], m["after"]) if bad else (None, None)
                mine.append(dict(
                    g=r["id"], t=r["end_time"], color=r["color"], ply=m["ply"], phase=part, grade=gr,
                    loss=round(m["loss"], 1), cause=tag, piece=piece,
                    before=round(m["wb"] if me else 100 - m["wb"], 1), after=round(mywin, 1),
                    clk=m["clk"], spent=None if m["spent"] is None else round(m["spent"], 1),
                    **({"fen": m["board"].fen(), "played": m["board"].san(m["move"]), "playedUci": m["move"].uci(),
                        "best": m["before"]["best"], "line": san_line(m["board"], (m["before"]["pv"] or "").split()),
                        "reply": san_line(_after(m), (m["after"]["pv"] or "").split()) if m["after"] else []}
                       if bad else {})))
        if not accs:
            g["analyzed"] = False
        if g["analyzed"]:
            g.update(acc=round(sum(accs) / len(accs), 1), moves=len(accs), phases=ph, clock=clock, final_clock=final_clock,
                     best=round(g["best"], 1), worst=round(g["worst"], 1))
            moments += mine
            gems += found
        games.append(g)
    gems = drop_already_won(con, gems)
    meta = dict(con.execute("SELECT key, value FROM meta").fetchall())
    # all-time rapid peak, whatever the time control, so it matches the one on chess.com
    if p.guest:                    # only some of their games are here, so use chess.com's own figure
        peak = (int(meta["peak"]), int(meta["peak_t"])) if "peak" in meta else None
    else:
        peak = con.execute("SELECT my_rating, end_time FROM games WHERE time_class='rapid' AND rated=1 "
                           "ORDER BY my_rating DESC, end_time LIMIT 1").fetchone()
    n_pos = con.execute("SELECT count(*) FROM evals").fetchone()[0]
    con.close()
    return {"user": p.user, "name": meta.get("name", p.user) if p.guest else NAME, "guest": p.guest, "games": games, "moments": moments, "peak": {"rating": peak[0], "t": peak[1]} if peak else None, "gems": gems, "updated": int(meta["updated"]) if "updated" in meta else None, "positions": n_pos}

def drop_already_won(con, gems):
    """A brilliant move must matter: skip it if the second-best move was completely winning too."""
    known = {r[0]: r for r in con.execute("SELECT * FROM second")}
    todo = {g["epd"]: g["fen"] for g in gems if g["kind"] == "brilliant" and g["epd"] not in known}
    if todo:
        import analyze
        for row in analyze.second_best(list(todo.items())):
            con.execute("INSERT OR REPLACE INTO second VALUES(?,?,?)", row)
            known[row[0]] = row
        con.commit()
    out = []
    for g in gems:
        epd = g.pop("epd")
        if g["kind"] == "brilliant":
            w = win(known[epd][1], known[epd][2])
            g["without"] = round(w if g["color"] == "white" else 100 - w, 1)
            if g["without"] >= ALREADY_WON:
                continue
        out.append(g)
    return out

def _after(m):
    a = m["board"].copy(stack=False)
    a.push(m["move"])
    return a

def game_detail(gid, p=ME):
    con = connect(p)
    r = con.execute("SELECT * FROM games WHERE id=?", (gid,)).fetchone()
    if not r:
        con.close()
        return None
    lookup = lambda epd: con.execute("SELECT * FROM evals WHERE epd=?", (epd,)).fetchone()
    moves = []
    for m in replay(r["pgn"], lookup):
        if m is None:
            break
        b = m["board"]
        moves.append(dict(san=b.san(m["move"]), uci=m["move"].uci(), fen=_after(m).fen(), white=round(m["wa"], 1),
                          grade=grade(m["loss"]), loss=round(m["loss"], 1), best=m["before"]["best"],
                          bestSan=(san_line(b, [m["before"]["best"]]) or [None])[0], clk=m["clk"]))
    con.close()
    return {"id": gid, "color": r["color"], "start": r["start_fen"] or chess.STARTING_FEN, "moves": moves}

if __name__ == "__main__":
    import collections, statistics as st, time
    t = time.time()
    d = build()
    A = [g for g in d["games"] if g["analyzed"]]
    print(f"{len(d['games'])} games, {len(A)} analysed, {time.time()-t:.1f}s")
    if A:
        print("grades", collections.Counter(m["grade"] for m in d["moments"]))
        print("causes", collections.Counter(m["cause"] for m in d["moments"] if m["cause"]).most_common())
        both = [(g["acc"], g["cc_accuracy"]) for g in A if g["cc_accuracy"]]
        if len(both) > 2:
            print("vs chess.com accuracy: n", len(both), "r", round(st.correlation(*zip(*both)), 2),
                  "mean ours", round(st.mean(x[0] for x in both), 1), "theirs", round(st.mean(x[1] for x in both), 1))
