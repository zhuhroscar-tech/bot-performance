"""Read-only Polymarket US snapshot. Run with the Polymarket bot's own Python (polymarket-us SDK).
Uses GET requests only. Every request first waits its turn in the bots' shared gateway queue
(wxbot/us/pace.py) so this script never pushes the bots into a rate limit.

Prints one JSON object on stdout with numbers only: no keys, IDs or market names.
"""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime

BOT_DIR = os.environ.get("POLYMARKET_BOT_DIR", r"C:\polymarket")
sys.path.insert(0, BOT_DIR)

from dotenv import dotenv_values  # noqa: E402
from polymarket_us import PolymarketUS  # noqa: E402
from wxbot.us import pace  # noqa: E402


def ts(s: str | None) -> float:
    if not s:
        return 0.0
    s = s.replace("Z", "")
    if "." in s:  # nanoseconds -> microseconds
        head, frac = s.split(".", 1)
        s = f"{head}.{frac[:6]}"
    return datetime.fromisoformat(s + "+00:00").timestamp()


def amt(a) -> float:
    if isinstance(a, dict):
        return float(a.get("value") or 0)
    return float(a or 0)


def call(fn, *args):
    pace.wait(kind="perf_export")
    return fn(*args)


def main() -> dict:
    env = dotenv_values(os.path.join(BOT_DIR, ".env"))
    c = PolymarketUS(key_id=env["POLYMARKET_KEY_ID"], secret_key=env["POLYMARKET_SECRET_KEY"])

    b = (call(c.account.balances).get("balances") or [{}])[0]
    cash = float(b.get("currentBalance") or 0)

    # --- open positions, marked at the best bid of the side held ---------------------------------
    positions, cursor = [], None
    for _ in range(50):
        params = {"limit": 100}
        if cursor:
            params["cursor"] = cursor
        r = call(c.portfolio.positions, params)
        positions += list((r.get("positions") or {}).values())
        cursor = r.get("nextCursor")
        if r.get("eof", True) or not cursor:
            break
    pos_value, open_cost, n_open = 0.0, 0.0, 0
    for p in positions:
        q = float(p.get("netPositionDecimal") or p.get("netPosition") or 0)
        if abs(q) < 1e-9:
            continue
        n_open += 1
        open_cost += amt(p.get("cost"))
        slug = (p.get("marketMetadata") or {}).get("slug")
        value = None
        try:
            md = call(c.markets.book, slug)["marketData"]
            if q > 0:
                bids = [amt(l["px"]) for l in md.get("bids") or []]
                value = q * (max(bids) if bids else 0.0)
            else:
                offers = [amt(l["px"]) for l in md.get("offers") or []]
                value = abs(q) * ((1 - min(offers)) if offers else 0.0)
        except Exception:
            value = None
        if value is None:
            value = amt(p.get("cashValue")) if p.get("cashValue") else amt(p.get("cost"))
        pos_value += value

    # --- activity history ----------------------------------------------------------------------
    acts, cursor = [], None
    for _ in range(200):
        params = {"limit": 100, "sortOrder": "SORT_ORDER_ASCENDING"}
        if cursor:
            params["cursor"] = cursor
        r = call(c.portfolio.activities, params)
        acts += r.get("activities") or []
        cursor = r.get("nextCursor")
        if r.get("eof", True) or not cursor:
            break

    bad = ("FAILED", "CANCEL", "REJECT", "RETURNED", "REVERSED")
    flows, seen, pnl_events, trade_ts = [], set(), [], []
    for a in acts:
        t = a.get("type", "")
        if t == "ACTIVITY_TYPE_TRADE":
            ex = (a.get("trade") or {}).get("aggressorExecution") or {}
            trade_ts.append(round(ts(ex.get("transactTime") or (ex.get("order") or {}).get("createTime"))))
        elif t == "ACTIVITY_TYPE_POSITION_RESOLUTION":
            r = a.get("positionResolution") or {}
            bp = r.get("beforePosition") or {}
            pnl = amt(bp.get("cashValue")) - amt(bp.get("cost"))
            pnl_events.append({"t": ts(r.get("updateTime")), "pnl": round(pnl, 6)})
        elif t in ("ACTIVITY_TYPE_ACCOUNT_DEPOSIT", "ACTIVITY_TYPE_ACCOUNT_ADVANCED_DEPOSIT",
                   "ACTIVITY_TYPE_ACCOUNT_WITHDRAWAL", "ACTIVITY_TYPE_REFERRAL_BONUS",
                   "ACTIVITY_TYPE_TRANSFER"):
            ch = a.get("accountBalanceChange") or {}
            if any(x in str(ch.get("status", "")) for x in bad):
                continue
            v = amt(ch.get("amount"))
            if t == "ACTIVITY_TYPE_ACCOUNT_WITHDRAWAL":
                v = -abs(v)
            when = ts(ch.get("createTime") or ch.get("updateTime"))
            key = (round(when), round(v, 4))
            if key in seen:  # an advanced deposit and its settlement can both appear
                continue
            seen.add(key)
            flows.append({"t": when, "amount": round(v, 4)})

    # cash = flows + realised P&L - cash tied up in open positions (cost includes fees)
    sim = sum(f["amount"] for f in flows) + sum(e["pnl"] for e in pnl_events) - open_cost
    return {
        "ok": True,
        "asof": time.time(),
        "cash": round(cash, 4),
        "positions_value": round(pos_value, 4),
        "equity": round(cash + pos_value, 4),
        "open_positions": n_open,
        "flows": flows,
        "pnl_events": pnl_events,
        "trade_ts": sorted(trade_ts),
        "recon_residual": round(cash - sim, 4),
        "first_short_t": None,
    }


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"{type(exc).__name__}: {str(exc)[:200]}"}))
        sys.exit(1)
