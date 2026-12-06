# Bot Performance

A static GitHub Pages site showing the unit value (price per share) of two automated
prediction-market trading bots, one on Kalshi and one on Polymarket US.

- `index.html`, `assets/`: the site (plain HTML/CSS/JS, TradingView Lightweight Charts from a CDN)
- `data/performance.json`: the only data the site reads: timestamps, unit values and trade counts.
  No dollar balances, account IDs, keys or addresses are published.
- `exporter/`: the read-only exporter that runs every 30 minutes on the trading machine, snapshots
  each account's equity (cash + open positions at current bid), converts it to a unit value and
  pushes `data/performance.json`. A secret scan runs before every push.
- `.github/workflows/pages.yml`: deploys the site with GitHub Actions on every push.

## Unit value

Unit value starts at 1.00. Deposits and withdrawals buy or redeem units at the current unit value,
so moving money in or out never shows up as profit or loss: `unit_value = equity / units`.

For informational purposes only. Not investment advice. Past performance does not guarantee future results.
