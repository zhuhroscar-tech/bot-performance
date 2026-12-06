"""Read-only Kalshi snapshot. Run with the Kalshi bot's own Python (it imports kalshi_bot.kalshi
for request signing). Uses GET requests only; never places, changes or cancels orders.

Prints one JSON object on stdout with numbers only: no keys, IDs or tickers.
"""
from __future__ import annotations

import json
import os
import sys
import time
from collections import defaultdict
from datetime import datetime

BOT_DIR = os.environ.get("KALSHI_BOT_DIR", r"C:\Kalshi Trading")
sys.path.insert(0, BOT_DIR)

from kalshi_bot.config import PROD_URL, load_credentials, load_dotenv  # noqa: E402
from kalshi_bot.kalshi import KalshiClient  # noqa: E402


def ts(s: str) -> float:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def paged(k: KalshiClient, path: str, key: str, limit: int = 200) -> list[dict]:
    out, cursor = [], ""
    for _ in range(200):
        params = {"limit": limit}
        if cursor:
            params["cursor"] = cursor
        data = k._request("GET", path, params=params, auth=True)
        out += data.get(key) or []
        cursor = data.get("cursor") or ""
        if not cursor:
            break
    return out


def main() -> dict:
    load_dotenv(os.path.join(BOT_DIR, ".env"))
    cwd = os.getcwd()
    os.chdir(BOT_DIR)  # key path in .env may be relative to the bot folder
    try:
        cred = load_credentials("live")
    finally:
        os.chdir(cwd)
    k = KalshiClient(PROD_URL, cred.api_key_id, cred.private_key_path)

    bal = k._request("GET", "/portfolio/balance", auth=True)
    cash = float(bal["balance_dollars"]) if "balance_dollars" in bal else float(bal.get("balance", 0)) / 100

    # --- open positions marked at the current bid of the side held -----------------------------
    positions = paged(k, "/portfolio/positions", "market_positions", 100)
    open_pos = [(p["ticker"], float(p.get("position_fp") or 0)) for p in positions]
    open_pos = [(t, q) for t, q in open_pos if abs(q) > 1e-9]
    pos_value, mark_ok = 0.0, True
    for ticker, q in open_pos:
        try:
            m = k.get_market(ticker)
            bid = m.bid("yes" if q > 0 else "no")
            if m.result in ("yes", "no"):  # settled but not yet paid out
                bid = 1.0 if (m.result == "yes") == (q > 0) else 0.0
            if bid is None:
                bid = 0.0
            pos_value += abs(q) * bid
        except Exception:
            mark_ok = False
            break
    if not mark_ok:  # fall back to Kalshi's own mark of the portfolio
        pos_value = float(bal.get("portfolio_value_dollars") or 0)

    # --- history: deposits, withdrawals, fills, settlements -------------------------------------
    deposits = paged(k, "/portfolio/deposits", "deposits", 100)
    try:
        withdrawals = paged(k, "/portfolio/withdrawals", "withdrawals", 100)
    except Exception:
        withdrawals = []
    fills = paged(k, "/portfolio/fills", "fills", 200)
    settlements = paged(k, "/portfolio/settlements", "settlements", 200)

    bad = {"failed", "cancelled", "canceled", "rejected", "pending"}
    flows = []
    for d in deposits:
        if str(d.get("status", "")).lower() in bad:
            continue
        flows.append({"t": float(d.get("created_ts") or 0),
                      "amount": round((float(d.get("amount_cents") or 0) - float(d.get("fee_cents") or 0)) / 100, 4)})
    for w in withdrawals:
        if str(w.get("status", "")).lower() in {"failed", "cancelled", "canceled", "rejected"}:
            continue
        amt = float(w.get("amount_cents") or 0) / 100
        flows.append({"t": float(w.get("created_ts") or 0), "amount": -round(abs(amt), 4)})

    pnl_events = []
    for s in settlements:
        yc, nc = float(s.get("yes_count_fp") or 0), float(s.get("no_count_fp") or 0)
        pnl = (float(s.get("revenue_dollars") or 0) + min(yc, nc)
               - float(s.get("yes_total_cost_dollars") or 0) - float(s.get("no_total_cost_dollars") or 0)
               - float(s.get("fee_cost") or 0))
        pnl_events.append({"t": ts(s["settled_time"]), "pnl": round(pnl, 6)})

    # --- exact cash replay, to reconcile against the live balance --------------------------------
    ev = [(f["t"], 0, ("flow", f["amount"])) for f in flows]
    for f in fills:
        ev.append((ts(f["created_time"]), 1, ("fill", f)))
    for s in settlements:
        ev.append((ts(s["settled_time"]), 2, ("set", float(s.get("revenue_dollars") or 0))))
    ev.sort(key=lambda e: (e[0], e[1]))
    pos: dict[str, float] = defaultdict(float)
    sim, first_short = 0.0, None
    for t, _, (kind, x) in ev:
        if kind == "fill":
            n, py, fee = float(x["count_fp"]), float(x["yes_price_dollars"]), float(x.get("fee_cost") or 0)
            q = n if x.get("book_side") == "bid" else -n  # + = YES exposure
            sim -= (py * n if q > 0 else (1 - py) * n) + fee
            p0 = pos[x["ticker"]]
            if p0 * q < 0:  # opposite exposure nets into $1 pairs
                sim += min(abs(p0), abs(q))
            pos[x["ticker"]] = p0 + q
        else:
            sim += x
        if sim < -0.01 and first_short is None:
            first_short = t

    first_fill: dict[str, float] = {}
    for f in fills:  # one trade = one order, timed at its first fill
        oid = f.get("order_id") or f"{f['ticker']}{f['created_time']}"
        t = ts(f["created_time"])
        first_fill[oid] = min(t, first_fill.get(oid, t))
    trade_ts = sorted(round(t) for t in first_fill.values())
    return {
        "ok": True,
        "asof": time.time(),
        "cash": round(cash, 4),
        "positions_value": round(pos_value, 4),
        "equity": round(cash + pos_value, 4),
        "open_positions": len(open_pos),
        "flows": flows,
        "pnl_events": pnl_events,
        "trade_ts": trade_ts,
        "recon_residual": round(cash - sim, 4),
        "first_short_t": first_short,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except Exception as exc:  # report the failure type only; never echo request details
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}))
        sys.exit(1)
