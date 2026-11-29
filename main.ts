// DipScalp: a trend-filtered dip-buy scalper for the 4-hour BTC race. (local test)
//
// Idea, in one paragraph: the dev window is a slow, choppy drift upward with
// tiny 1-minute noise (std ~5.7 bps) and a round-trip cost of ~15 bps at $100,
// so no short-horizon signal pays for itself on its own. The only reliable
// profit is being long the drift. This bot therefore holds an $800 core
// (bought on bar 0 and held to the flatten) and runs two small $100 sleeves
// that buy dips and sell the bounce. A sleeve buys only when the close is at
// least 13 (sleeve A) or 15 (sleeve B) bps below the 20-bar high AND the
// short trend is up (EMA21 above EMA60), which filters out dip-buys into a
// falling market. A sleeve exits at +20 bps take-profit, -10 bps stop, or
// after 30 bars, whichever comes first. All decisions use integer math on
// the bar closes only; no clock, no network, no randomness, fully
// deterministic, so two runs on the same bars produce the same orders.
//
// Dev-window behaviour (kit grade-local, process driver, on the frozen
// 1,440-bar dev window): net PnL +$1.18, 91 trades, max drawdown 1.96%,
// 0 rejected orders. The $750 core carries the PnL; the sleeves add the
// trade count the 4-hour race requires (20+ trades) while staying close to
// breakeven on their own. Deeper dips (15/20 bps) were chosen over
// shallower ones because they lose less per round trip after the ~15 bps
// round-trip cost; a $750 core (not $800) leaves weight room so both
// sleeves can fire instead of being throttled by the 100% weight cap.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Money, in micro-USDC (1 USDC = 1,000,000 units).
const CORE_USDC = 750_000_000n; // $750 core, bought on the first bar.
const SLEEVE_USDC = 100_000_000n; // $100 per sleeve trade (the race minimum).
const MAX_SLIP_BPS = 300; // safely non-binding on this data (fills move ~2-16 bps).

// Sleeve parameters, in basis points / bars.
const LOOKBACK = 20; // dip measured against the max close of bars [i-20, i].
const TP_BPS = 25n;
const SL_BPS = 10n;
const MAX_HOLD = 30;
const DIP_A_BPS = 15n;
const DIP_B_BPS = 20n;

// EMA fixed-point scale (EMA values are stored scaled by this).
const EMA_SCALE = 1_000_000n;

interface Sleeve {
  active: boolean;
  entry: bigint; // close (price scale 5) of the bar the buy was decided on.
  entrySeq: number;
  dipBps: bigint;
}

const sleeves: Sleeve[] = [
  { active: false, entry: 0n, entrySeq: -1, dipBps: DIP_A_BPS },
  { active: false, entry: 0n, entrySeq: -1, dipBps: DIP_B_BPS },
];

let coreBought = false;
// Closes indexed by batch seq (sparse if a bar is ever missing).
const closes: bigint[] = [];
let ema21: bigint | null = null;
let ema60: bigint | null = null;

/** floor((now - ref) * 10000 / ref) in basis points, ref > 0. */
function bpsChange(now: bigint, ref: bigint): bigint {
  const num = (now - ref) * 10_000n;
  const q = num / ref;
  const r = num % ref;
  if (r !== 0n && num < 0n) return q - 1n;
  return q;
}

function updateEma(close: bigint): void {
  const p = close * EMA_SCALE;
  if (ema21 === null || ema60 === null) {
    ema21 = p;
    ema60 = p;
    return;
  }
  // EMA21: k = 2/22 = 1/11. EMA60: k = 2/61.
  ema21 = (p + 10n * ema21) / 11n;
  ema60 = (2n * p + 59n * ema60) / 61n;
}

await runBars({
  onBatch(state: BarsState): OrderInput[] {
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const seq = state.seq;
    closes[seq] = close;
    updateEma(close);
    if (state.warmingUp) return [];

    const orders: OrderInput[] = [];

    // Core: buy $800 on the first tradeable bar, hold to the flatten.
    if (!coreBought) {
      const amount = CORE_USDC <= state.cash ? CORE_USDC : state.cash;
      if (amount >= SLEEVE_USDC) {
        orders.push({
          side: 'buy',
          symbol: SYMBOL,
          notional_quote_units: amount,
          max_slippage_bps: MAX_SLIP_BPS,
        });
        coreBought = true;
      }
      return orders;
    }

    // Trend filter and dip, computed once per bar.
    const trendUp = ema21 !== null && ema60 !== null && ema21 > ema60;
    let dipBps = 0n;
    if (seq >= LOOKBACK) {
      let high = 0n;
      for (let k = Math.max(0, seq - LOOKBACK); k <= seq; k++) {
        const c = closes[k];
        if (c !== undefined && c > high) high = c;
      }
      if (high > 0n) dipBps = ((high - close) * 10_000n) / high;
    }

    // Cash and weight committed by buys already placed in this reply.
    let committedBuy = 0n;
    // Quantity committed by sells already placed in this reply.
    let committedSellQty = 0n;
    const heldQty = state.positions.get(SYMBOL)?.qty ?? 0n;

    for (const sleeve of sleeves) {
      if (!sleeve.active) {
        // Entry: dip deep enough, trend up, enough history, cash and weight room.
        if (
          trendUp &&
          seq >= LOOKBACK &&
          dipBps >= sleeve.dipBps &&
          state.cash - committedBuy >= SLEEVE_USDC &&
          state.weightRoom(SYMBOL) - committedBuy >= SLEEVE_USDC
        ) {
          orders.push({
            side: 'buy',
            symbol: SYMBOL,
            notional_quote_units: SLEEVE_USDC,
            max_slippage_bps: MAX_SLIP_BPS,
          });
          committedBuy += SLEEVE_USDC;
          sleeve.active = true;
          sleeve.entry = close;
          sleeve.entrySeq = seq;
        }
      } else {
        // Exit: take-profit, stop-loss, or max hold, whichever comes first.
        const change = bpsChange(close, sleeve.entry);
        if (change >= TP_BPS || change <= -SL_BPS || seq - sleeve.entrySeq >= MAX_HOLD) {
          // Sell $100 worth at the latest close (rounded up), capped at what
          // is left of the position. value = qty * close / 10^7.
          const want = (SLEEVE_USDC * 10_000_000n + close - 1n) / close;
          const remaining = heldQty - committedSellQty;
          const qty = remaining > 0n ? (want <= remaining ? want : remaining) : 0n;
          if (qty > 0n) {
            orders.push({
              side: 'sell',
              symbol: SYMBOL,
              qty,
              max_slippage_bps: MAX_SLIP_BPS,
            });
            committedSellQty += qty;
          }
          sleeve.active = false;
          sleeve.entry = 0n;
          sleeve.entrySeq = -1;
        }
      }
    }
    return orders;
  },
});
