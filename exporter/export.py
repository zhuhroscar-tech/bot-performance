"""Snapshot both bots' equity, turn it into a unit value (price per share), write
data/performance.json, commit and push. Standard library only.

Read-only with respect to the bots: it runs two collectors (each with its own bot's Python) that make
GET requests only, and it never writes inside the bots' folders (the Polymarket collector books its
request slot in the bots' shared rate-limit queue, the same way the bots' own status page does).

Local, never published (local/ is gitignored):
  local/state.json      equity snapshots + cached exchange history
  local/cashflows.json  deposits/withdrawals the exchanges don't list (edit by hand)
  local/logs/exporter.log
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from logging.handlers import RotatingFileHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCAL = ROOT / "local"
STATE = LOCAL / "state.json"
CASHFLOWS = LOCAL / "cashflows.json"
LOCK = LOCAL / "export.lock"
OUT = ROOT / "data" / "performance.json"
DEPLOY_KEY = LOCAL / "deploy_key"
NO_WINDOW = 0x08000000 if os.name == "nt" else 0

BOTS = [
    {
        "id": "kalshi",
        "name": "Kalshi bot",
        "python": r"C:\Kalshi Trading\.venv\Scripts\python.exe",
        "script": ROOT / "exporter" / "collect_kalshi.py",
        # Kalshi history is replayed fill by fill and matches the balance to the cent, so an
        # unexplained cash change can only be money moved in or out the API doesn't list.
        "auto_reconcile": True,
        # Public record starts when the account was re-funded on Dec 5 and the current strategy went
        # live; the Dec 4 trading (earlier settings and manual trades) is excluded. Set to None to
        # publish the full history.
        "track_from": "2026-12-05T18:29:21Z",
    },
    {
        "id": "polymarket",
        "name": "Polymarket bot",
        "python": r"C:\polymarket\.venv\Scripts\python.exe",
        "script": ROOT / "exporter" / "collect_polymarket.py",
        "auto_reconcile": False,  # warn only
        "track_from": None,
    },
]
RECONCILE_MIN_USD = 1.0
STALE_AFTER_S = 2 * 3600

log = logging.getLogger("exporter")


def setup_logging() -> None:
    (LOCAL / "logs").mkdir(parents=True, exist_ok=True)
    h = RotatingFileHandler(LOCAL / "logs" / "exporter.log", maxBytes=1_000_000, backupCount=5, encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    log.addHandler(h)
    if sys.stdout and sys.stdout.isatty():
        log.addHandler(logging.StreamHandler(sys.stdout))
    log.setLevel(logging.INFO)


def iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def save_json(path: Path, data, indent=1) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=indent), encoding="utf-8")
    os.replace(tmp, path)


# ---------------------------------------------------------------------------------------------
def run_collector(bot: dict) -> dict:
    try:
        p = subprocess.run([bot["python"], str(bot["script"])], capture_output=True, text=True,
                           timeout=600, creationflags=NO_WINDOW, cwd=str(ROOT))
    except Exception as exc:
        return {"ok": False, "error": f"could not start collector: {type(exc).__name__}: {exc}"}
    line = (p.stdout or "").strip().splitlines()[-1:] or [""]
    try:
        res = json.loads(line[0])
    except ValueError:
        res = {"ok": False, "error": f"bad collector output (exit {p.returncode}): {(p.stderr or '')[-300:]}"}
    return res


def load_cashflows() -> dict:
    cf = load_json(CASHFLOWS, None)
    if cf is None:
        cf = {
            "_help": ("Deposits (+) and withdrawals (-) that the exchange APIs do not list. Amounts in USD, "
                      "dates in UTC (ISO 8601). Deposits the APIs DO list are picked up automatically; don't "
                      "repeat them here. Unit values are recomputed from scratch on every run, so edits "
                      "apply retroactively."),
            "kalshi": [],
            "polymarket": [],
        }
        save_json(CASHFLOWS, cf, indent=2)
    return cf


def manual_flows(cf: dict, bot_id: str) -> list[dict]:
    out = []
    for e in cf.get(bot_id, []):
        try:
            out.append({"t": parse_iso(e["date"]), "amount": float(e["amount"])})
        except (KeyError, ValueError, TypeError):
            log.warning("%s: ignoring malformed cashflows.json entry %r", bot_id, e)
    return out


def reconcile(bot: dict, res: dict, st: dict, cf: dict) -> None:
    """Record cash the exchange shows but its history can't explain (e.g. an unlisted deposit)."""
    unexplained = res["recon_residual"] - sum(f["amount"] for f in manual_flows(cf, bot["id"]))
    if abs(unexplained) < RECONCILE_MIN_USD:
        st.pop("pending_residual", None)
        return
    first_run = not st.get("snapshots")
    if not bot["auto_reconcile"] and not first_run:
        log.warning("%s: $%.2f of cash is not explained by trades or listed deposits. If you moved money "
                    "in or out, add it to local/cashflows.json.", bot["id"], unexplained)
        return
    if not first_run:
        # require the same gap on two runs in a row, so a balance that lags a fill isn't booked
        prev = st.get("pending_residual")
        if prev is None or abs(prev - unexplained) > 0.05:
            st["pending_residual"] = unexplained
            log.info("%s: unexplained cash $%.2f, waiting one more run before recording it", bot["id"], unexplained)
            return
        when = time.time() - 60
    else:
        flows = sorted(res["flows"], key=lambda f: f["t"])
        if unexplained > 0 and res.get("first_short_t"):
            when = res["first_short_t"] - 1  # it must have arrived before cash would have gone negative
        elif unexplained > 0 and flows:
            when = flows[0]["t"]
        else:
            when = time.time() - 60
    st.pop("pending_residual", None)
    cf.setdefault(bot["id"], []).append({
        "date": iso(when), "amount": round(unexplained, 2),
        "note": "added automatically: balance differs from trade history by this amount (unlisted deposit/withdrawal or bonus)",
    })
    save_json(CASHFLOWS, cf, indent=2)
    log.warning("%s: recorded unexplained cash of $%.2f at %s in cashflows.json", bot["id"], unexplained, iso(when))


def unit_values(snapshots: list, flows: list[dict], pnl_events: list[dict], start: float | None = None) -> list[list]:
    """Price-per-share series. Before the first live snapshot the equity curve is rebuilt from
    history (flows + realised P&L); after it, live snapshots are used. With `start`, the series
    begins there at 1.00, with the equity at that moment as the starting capital."""
    if start is not None:
        base = sum(f["amount"] for f in flows if f["t"] <= start) + sum(e["pnl"] for e in pnl_events if e["t"] <= start)
        flows = [{"t": start, "amount": base}] + [f for f in flows if f["t"] > start]
        pnl_events = [e for e in pnl_events if e["t"] > start]
        snapshots = [s for s in snapshots if s[0] > start]
    first_live = snapshots[0][0] if snapshots else float("inf")
    ev = []  # (t, order, kind, value)
    for f in flows:
        ev.append((f["t"], 0, "flow", f["amount"]))
    if snapshots:
        eq = 0.0
        hist = sorted([(f["t"], f["amount"]) for f in flows] + [(e["t"], e["pnl"]) for e in pnl_events])
        for t, d in hist:
            eq += d
            if t < first_live:
                ev.append((t, 1, "equity", eq))
        for t, e in snapshots:
            ev.append((t, 1, "equity", e))
    ev.sort(key=lambda x: (x[0], x[1]))
    units, uv, out = 0.0, 1.0, []
    for t, _, kind, v in ev:
        if kind == "flow":
            units = max(0.0, units + v / uv)
        elif units > 1e-9 and v > 0:
            uv = v / units
            if out and out[-1][0] == int(t):
                out[-1][1] = round(uv, 6)
            else:
                out.append([int(t), round(uv, 6)])
    return out


# ---------------------------------------------------------------------------------------------
def git(*args, check=True) -> subprocess.CompletedProcess:
    exe = shutil.which("git") or r"C:\Program Files\Git\cmd\git.exe"
    env = dict(os.environ)
    if DEPLOY_KEY.exists():
        kh = (LOCAL / "known_hosts").as_posix()
        env["GIT_SSH_COMMAND"] = (f'ssh -i "{DEPLOY_KEY.as_posix()}" -o IdentitiesOnly=yes '
                                  f'-o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="{kh}"')
    return subprocess.run([exe, *args], cwd=ROOT, capture_output=True, text=True, env=env,
                          creationflags=NO_WINDOW, check=check, timeout=180)


def publish() -> None:
    git("add", "data/performance.json")
    if git("diff", "--cached", "--quiet", check=False).returncode == 0:
        log.info("no change to publish")
        return
    scan = subprocess.run([sys.executable, str(ROOT / "exporter" / "scan_secrets.py")], cwd=ROOT,
                          capture_output=True, text=True, creationflags=NO_WINDOW)
    if scan.returncode != 0:
        log.error("secret scan failed, NOT pushing:\n%s", scan.stdout)
        git("reset", "-q", "data/performance.json", check=False)
        return
    git("commit", "-q", "-m", f"Update performance data {iso(time.time())}")
    for attempt in range(2):
        p = git("push", "-q", "origin", "HEAD:main", check=False)
        if p.returncode == 0:
            log.info("pushed")
            return
        log.warning("push failed (%s); rebasing and retrying", p.stderr.strip()[-300:])
        git("pull", "-q", "--rebase", "origin", "main", check=False)
    log.error("push failed; the commit stays local and goes out with the next run")


def main() -> int:
    setup_logging()
    LOCAL.mkdir(exist_ok=True)
    if LOCK.exists() and time.time() - LOCK.stat().st_mtime < 25 * 60:
        log.warning("another export is still running; skipping")
        return 0
    LOCK.write_text(str(os.getpid()))
    try:
        state = load_json(STATE, {"bots": {}})
        cf = load_cashflows()
        out_bots = []
        for bot in BOTS:
            st = state["bots"].setdefault(bot["id"], {"snapshots": []})
            res = run_collector(bot)
            if res.get("ok"):
                reconcile(bot, res, st, cf)
                st["snapshots"].append([int(res["asof"]), res["equity"]])
                st["cache"] = {k: res[k] for k in ("flows", "pnl_events", "trade_ts", "open_positions")}
                st["last_ok"] = res["asof"]
                st.pop("last_error", None)
                log.info("%s: ok, %d open positions, %d trades", bot["id"], res["open_positions"], len(res["trade_ts"]))
            else:
                st["last_error"] = res.get("error", "unknown")
                log.error("%s: snapshot failed, keeping last good data: %s", bot["id"], st["last_error"])
            cache = st.get("cache")
            if not cache:
                continue
            flows = cache["flows"] + manual_flows(cf, bot["id"])
            start = parse_iso(bot["track_from"]) if bot.get("track_from") else None
            hist = unit_values(st["snapshots"], flows, cache["pnl_events"], start)
            if not hist:
                continue
            last_ok = st.get("last_ok", 0)
            out_bots.append({
                "id": bot["id"],
                "name": bot["name"],
                "status": "ok" if res.get("ok") and time.time() - last_ok < STALE_AFTER_S else "stale",
                "last_updated": iso(last_ok),
                "inception": iso(hist[0][0]),
                "trades": sum(1 for t in cache.get("trade_ts", []) if start is None or t > start),
                "history": hist,
            })
        save_json(STATE, state)
        if out_bots:
            OUT.parent.mkdir(exist_ok=True)
            save_json(OUT, {"generated_at": iso(time.time()), "bots": out_bots}, indent=None)
            if "--no-push" not in sys.argv:
                publish()
        return 0
    except Exception:
        log.exception("export failed")
        return 1
    finally:
        try:
            LOCK.unlink()
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main())
