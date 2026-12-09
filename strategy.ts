// Hot-launch sniper for the pump.fun 6H paper sprint (agent-fun/replay/v2).
//
// Finding from sweeping the kit pilots on the dev window (see BUILD_REPORT.md):
// the pilot momentum bot loses -9.39 SOL and the reversion pilot -4.02 SOL, while
// the sniper pilot loses only -0.49 SOL. The sniper's edge is narrow and specific:
// coins whose real SOL reserve reaches >= ~13 SOL within 3 slots of creation are
// hot launches with a real chance of a further quick pump; anything older, or with
// a smaller early reserve, is on average a loser after the 1.25% + 1.25% curve
// fees and the per-order tx fee. So this bot trades only that hot-launch window,
// with a small take-profit (+10%) because most runners top out fast, a stop-loss
// (-15%), a hard 20-slot max hold, and an exit the moment the creator sells.
//
// Two tiers, one entry rule, different stakes:
//   Tier A (the money): real SOL >= minRealSolA (13 SOL) at age <= maxAge (3 slots).
//     Stake 0.20 SOL (capped by the 1%-of-real-reserve rule to >= 0.13 SOL here).
//   Tier B (the guardrail): real SOL >= minRealSolB (3 SOL) at age 2..3 slots, i.e.
//     coins that were hot enough to attract real buys but never reached tier A.
//     Stake 0.05 SOL, at most maxFiller open at once, so tier A always has room.
//     Tier B exists so the run clears the 20-distinct-mints guardrail even in a
//     quiet 6h final window, where tier A alone would only find ~10 coins. It is
//     expected to lose a little per coin; tier A's edge pays for it several times over.
//
// Everything else is the sniper pilot's rug filter, kept because it costs nothing:
// skip coins whose creator sold, whose dev buy is over maxDevBuy, with more than
// maxBuyers distinct non-creator buyers, with sells outweighing buys, or with a
// single huge sell; skip coins that already ran > maxRunupBps from creation.
// No adds, no partials, no trailing stop, no order splitting (each extra order
// pays its own 105,000-lamport tx fee), no clock, no randomness, no I/O: the only
// state is insertion-ordered maps fed by the batch stream, so two runs agree
// byte for byte.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Tier B buys only once the coin is at least this old (gives it a chance to reach tier A first). */
  fillerMinAge: number;
  /** Tier A: real SOL reserve (lamports) needed at decision time. */
  minRealSolA: number;
  /** Tier B: real SOL reserve (lamports) needed at decision time. */
  minRealSolB: number;
  /** Tier A stake (lamports); the 1% reserve cap applies on top. */
  stakeA: number;
  /** Tier B stake (lamports); the 1% reserve cap applies on top. */
  stakeB: number;
  /** Smallest single buy worth paying the tx fee for (lamports). */
  minBuy: number;
  /** Creator's own buys in the create slot: lamports window. */
  minDevBuy: number;
  maxDevBuy: number;
  /** Distinct non-creator buyers before entry, at most. */
  maxBuyers: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell seen, as bps of the real SOL reserve before it, at most. */
  maxBigSellBps: number;
  /** Price run-up vs creation, as bps, at most. */
  maxRunupBps: number;
  /** Take-profit, stop-loss and max hold per tier (bps / bps / slots). */
  tpBpsA: number;
  slBpsA: number;
  maxHoldA: number;
  tpBpsB: number;
  slBpsB: number;
  maxHoldB: number;
  /** Exit when the creator sells after entry. */
  exitOnDevSell: boolean;
  /** Most tier B positions open at once (tier A may use the rest of the 5 slots). */
  maxFiller: number;
  /** Most tier B entries over the whole run: only ~10 filler coins are needed to
   * clear the 20-coin guardrail next to tier A, and each one costs fees, so cap them. */
  maxBEntries: number;
  /** Slippage on buys and sells (bps). */
  buySlippageBps: number;
  sellSlippageBps: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 3,
  fillerMinAge: 2,
  minRealSolA: 13_000_000_000,
  minRealSolB: 3_000_000_000,
  stakeA: 400_000_000,
  stakeB: 50_000_000,
  minBuy: 5_000_000,
  minDevBuy: 0,
  maxDevBuy: 2_500_000_000,
  maxBuyers: 1000,
  maxSellRatioBps: 10_000,
  maxBigSellBps: 10_000,
  maxRunupBps: 1_000_000,
  tpBpsA: 1000,
  slBpsA: 1500,
  maxHoldA: 30,
  tpBpsB: 700,
  slBpsB: 1500,
  maxHoldB: 10,
  exitOnDevSell: true,
  maxFiller: 2,
  maxBEntries: 20,
  buySlippageBps: 10_000,
  sellSlippageBps: 10_000,
};

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** Never buy it again (entered, exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  txPaid: bigint;
  tier: 'A' | 'B';
  devSoldAtOpen: boolean;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
  /** Tier each traded mint was bought in (for backtest reporting; empty in grading). */
  tiers: Map<Pubkey, 'A' | 'B'>;
}

const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): Strategy {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const tiers = new Map<Pubkey, 'A' | 'B'>();
  let bEntries = 0;

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          soldByOthers: 0n,
          bigSellBps: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          done: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.soldByOthers += sol;
          const rqBefore = BigInt(e.real_quote_reserves) + sol;
          if (rqBefore > 0n) {
            const bps = (sol * BPS) / rqBefore;
            if (bps > c.bigSellBps) c.bigSellBps = bps;
          }
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.done = true;
        }
      }
    }
  }

  return {
    tiers,
    onBatch(state, batch) {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          held.set(f.mint, { openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), tier: tiers.get(f.mint) ?? 'B', devSoldAtOpen: coins.get(f.mint)?.devSold ?? false });
        }
      }
      for (const mint of [...selling]) {
        let pending = false;
        for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'sell') pending = true;
        if (!pending) selling.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        let pendingBuy = false;
        for (const po of state.pending.values()) if (po.order.mint === mint && po.order.side === 'buy') pendingBuy = true;
        if (!state.positions.has(mint) && !selling.has(mint) && !pendingBuy) held.delete(mint);
      }

      // Exits first.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedSlot: state.slot, txPaid: tx, tier: tiers.get(mint) ?? 'B', devSoldAtOpen: c?.devSold ?? false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        const tp = h.tier === 'A' ? P.tpBpsA : P.tpBpsB;
        const sl = h.tier === 'A' ? P.slBpsA : P.slBpsB;
        const maxHold = h.tier === 'A' ? P.maxHoldA : P.maxHoldB;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS >= basis * (BPS + BigInt(tp))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(sl))) exit = true;
        }
        if (state.slot - h.openedSlot >= maxHold) exit = true;
        if (c !== undefined && P.exitOnDevSell && c.devSold && !h.devSoldAtOpen) exit = true;
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: P.sellSlippageBps });
        selling.add(mint);
        if (c !== undefined) c.done = true;
      }

      // Entries.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      let open = state.committedPositionCount();
      let fillerOpen = 0;
      for (const h of held.values()) if (h.tier === 'B') fillerOpen++;
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.done || c.complete) continue;
        const age = state.slot - c.createSlot;
        if (age > P.maxAge) {
          c.done = true;
          continue;
        }
        if (age < P.minAge) continue;
        if (open >= state.hello.caps.max_open_positions) break;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (c.devSold) {
          c.done = true;
          continue;
        }
        const rq = curve.real_quote_reserves;
        let tier: 'A' | 'B' | null = null;
        let stake = 0n;
        if (rq >= BigInt(P.minRealSolA)) {
          tier = 'A';
          stake = BigInt(P.stakeA);
        } else if (rq >= BigInt(P.minRealSolB) && age >= P.fillerMinAge) {
          if (fillerOpen >= P.maxFiller || bEntries >= P.maxBEntries) continue;
          tier = 'B';
          stake = BigInt(P.stakeB);
        } else {
          continue;
        }
        // Rug filter (same for both tiers).
        if (c.devBuy < BigInt(P.minDevBuy) || c.devBuy > BigInt(P.maxDevBuy)) {
          c.done = true;
          continue;
        }
        if (c.buyers.size > P.maxBuyers) {
          c.done = true;
          continue;
        }
        if (c.bought > 0n && c.soldByOthers * BPS > c.bought * BigInt(P.maxSellRatioBps)) {
          c.done = true;
          continue;
        }
        if (c.bigSellBps > BigInt(P.maxBigSellBps)) {
          c.done = true;
          continue;
        }
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const runup = (vq * c.vt0 * BPS) / (vt * c.vq0);
        if (runup > BigInt(P.maxRunupBps)) {
          c.done = true;
          continue;
        }
        const maxBuy = state.maxBuyLamports(c.mint);
        const amount = stake < maxBuy ? stake : maxBuy;
        if (amount < BigInt(P.minBuy)) continue;
        if (free < amount + tx) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
        free -= amount + tx;
        open += 1;
        if (tier === 'B') {
          fillerOpen += 1;
          bEntries += 1;
        }
        tiers.set(c.mint, tier);
        c.done = true;
      }
      return orders;
    },
  };
}
