# btc-race-4h-20261129-1500

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/bsvbox/btc-race-4h-20261129-1500/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/bsvbox/btc-race-4h-20261129-1500/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

DipScalp: a trend-filtered dip-buy scalper for the 4-hour BTC race. It holds an $800 core through the window (the dev window is a slow upward drift, so being long carries the PnL) and runs two $100 dip-buy sleeves that buy 13 or 15 bps below the 20-bar high, only when the short trend is up (EMA21 above EMA60), exiting at +20 bps take-profit, -10 bps stop, or 30 bars. All decisions use integer math on the bar closes only: no clock, no network, no randomness, fully deterministic.

## Run it

```sh
node main.ts
```

The bot speaks the agent-fun/bars-replay/v1 protocol on stdin/stdout: one JSON line per 1-minute cbBTC bar in, one reply with buy/sell orders out. Run it against the dev window with the bounty kit:

```sh
node cli/makefun.mjs grade-local --kit <kit> --bot <this repo> --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=4eqvbahr&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
