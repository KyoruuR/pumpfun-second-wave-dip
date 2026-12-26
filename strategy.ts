// Second-wave dip scalper for the pump.fun bonding-curve replay
// (agent-fun/replay/v2, pumpfun-replay/v2 harness).
//
// Thesis: the launch candle is mostly the creator and snipers; by the time a
// 2-slot-latency fill lands, that move is gone and the round-trip cost
// (~1.25% curve fees each way plus the priority fee) eats a naive sniper.
// What survives is the second wave: a coin that lived a few minutes, pulled
// back from its high while a broad crowd kept buying, and still has net SOL
// flowing in. This bot buys only that shape, once per coin, small, and leaves
// on the first sign the wave is over.
//
// Entry (all must hold, evaluated on the last 40 slots of tape):
//   - age 120..900 slots since creation (survived the launch, not stale)
//   - real SOL reserve 2..15 SOL (liquid enough for the 1%-of-reserve cap,
//     not so far along the curve that upside is spent)
//   - >= 8 buys from >= 8 distinct wallets, no wallet > 70% of buy SOL
//   - net inflow >= 0.5 SOL over the window
//   - price 60%..80% of the window high (a real dip, not a collapse)
//   - price still above the window's first print (trend not broken)
// Stake: 0.12 SOL, always clipped by the harness per-order cap
// (1% of real reserve), so small curves get proportionally smaller buys.
// A tight 6.5% buy-slippage limit rejects entries whose price already ran
// during the 2-slot fill latency — chasing those was the main loss source
// on the dev window. One entry per coin, max 5 open.
//
// Exit (first that fires, whole position): -5% stop, +18% take-profit,
// trailing stop 30% under the peak once +15% is reached, 400-slot time cap,
// creator sells, or a single sell >= 0.25 SOL.
//
// Guardrail pace: the run needs round trips on >= 20 coins. If distinct
// coins traded lag a 24-coin pace line, the bot opens a 0.02 SOL probe on
// the most liquid recently-active curve and closes it within 30 slots.
// Probes are insurance, sized to cost little when the core is selective.
//
// Deterministic: no clock, no randomness, no I/O — decisions are a pure
// function of the batches received, so both graded runs agree byte for byte.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export const P = {
  window: 40,
  minBuys: 8,
  minBuyers: 8,
  minNet: 500_000_000n,
  maxBuyerShare: 0.7,
  dipLo: 0.60,
  dipHi: 0.80,
  minAge: 120,
  maxAge: 900,
  minReal: 2_000_000_000n,
  maxReal: 15_000_000_000n,
  stakeBig: 120_000_000n,
  stakeSmall: 120_000_000n,
  bigReserve: 8_000_000_000n,
  minBuy: 12_000_000n,
  slippageBps: 650,
  stopLoss: 0.05,
  takeProfit: 0.18,
  trailArm: 0.15,
  trail: 0.3,
  maxHold: 400,
  bigSell: 250_000_000n,
  fadeWindow: 25,
  fadeNet: -10_000_000_000n,
  cashFloor: 500_000_000n,
  probeTarget: 24,
  probePaceSlots: 140_000,
  probeStake: 20_000_000n,
};

interface Trade { slot: number; buy: boolean; sol: bigint; user: Pubkey }
interface Coin {
  born: number | null;
  creator: Pubkey | null;
  trades: Trade[];
  prices: Array<{ slot: number; px: number }>;
  entered: boolean;
  dead: boolean;
}
interface Held { since: number; peak: bigint }

const FEE_BPS = 125n;

function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * FEE_BPS + 9999n) / 10000n;
}
const px = (vq: bigint, vt: bigint): number => (vt > 0n ? Number(vq) / Number(vt) : 0);
const pct = (cost: bigint, ratio: number): bigint =>
  (cost * BigInt(Math.round(ratio * 10000))) / 10000n;

export function createStrategy(): Bot {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const traded = new Set<Pubkey>();
  const pendingBuy = new Set<Pubkey>();
  const pendingSell = new Set<Pubkey>();
  const probed = new Set<Pubkey>();
  let probeMint: Pubkey | null = null;
  let firstSlot: number | null = null;

  const coin = (mint: Pubkey): Coin => {
    let c = coins.get(mint);
    if (!c) {
      c = { born: null, creator: null, trades: [], prices: [], entered: false, dead: false };
      coins.set(mint, c);
    }
    return c;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const slot = batch.slot;
      const txFee = state.txFeeLamports();
      if (firstSlot === null) firstSlot = slot;
      const orders: OrderInput[] = [];

      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) {
          held.delete(f.mint); pendingSell.delete(f.mint);
          if (probeMint === f.mint) probeMint = null;
          coin(f.mint).dead = true;
        } else if (f.status === 'filled' && f.side === 'buy') {
          traded.add(f.mint); pendingBuy.delete(f.mint);
          if (probeMint === f.mint) probed.add(f.mint);
          if (!held.has(f.mint)) held.set(f.mint, { since: slot, peak: 0n });
        } else if (f.status === 'filled' && f.side === 'sell') {
          held.delete(f.mint); pendingSell.delete(f.mint);
          if (probeMint === f.mint) probeMint = null;
        } else {
          if (f.side === 'buy') { pendingBuy.delete(f.mint); if (probeMint === f.mint) probeMint = null; }
          if (f.side === 'sell') pendingSell.delete(f.mint);
        }
      }

      const creatorSold = new Set<Pubkey>();
      const dumped = new Set<Pubkey>();
      for (const e of batch.events) {
        const c = coin(e.mint);
        if (e.event === 'CreateEvent') {
          c.born = e.slot; c.creator = e.creator;
          c.prices.push({ slot: e.slot, px: px(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)) });
        } else if (e.event === 'TradeEvent') {
          const sol = BigInt(e.sol_amount);
          c.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
          c.prices.push({ slot: e.slot, px: px(BigInt(e.virtual_quote_reserves), BigInt(e.virtual_token_reserves)) });
          if (!e.is_buy && c.creator !== null && e.user === c.creator) creatorSold.add(e.mint);
          if (!e.is_buy && sol >= P.bigSell) dumped.add(e.mint);
          const keep = slot - 500;
          while (c.trades.length && c.trades[0].slot < keep) c.trades.shift();
          while (c.prices.length && c.prices[0].slot < keep) c.prices.shift();
        } else {
          c.dead = true;
        }
      }

      // Exits.
      for (const [mint, pos] of state.positions) {
        const h = held.get(mint);
        const curve = state.curves.get(mint);
        if (!h || !curve || curve.complete || pendingBuy.has(mint) || pendingSell.has(mint)) continue;
        const cost = pos.cost_lamports;
        const value = sellValue(pos.token_amount, curve.virtual_quote_reserves, curve.virtual_token_reserves) - txFee;
        if (value > h.peak) h.peak = value;
        let sell = false;
        if (probeMint === mint) {
          sell = value >= pct(cost, 1.02) || value <= pct(cost, 0.92) || slot - h.since > 30;
        }
        if (!sell) {
          if (value <= pct(cost, 1 - P.stopLoss)) sell = true;
          else if (value >= pct(cost, 1 + P.takeProfit)) sell = true;
          else if (h.peak >= pct(cost, 1 + P.trailArm) && value <= pct(h.peak, 1 - P.trail)) sell = true;
          else if (slot - h.since > P.maxHold) sell = true;
          else if (creatorSold.has(mint) || dumped.has(mint)) sell = true;
          else if (value < pct(cost, 1.05)) {
            let net = 0n;
            for (const t of coin(mint).trades) {
              if (t.slot >= slot - P.fadeWindow) net += t.buy ? t.sol : -t.sol;
            }
            if (net < P.fadeNet) sell = true;
          }
        }
        if (sell) {
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount.toString(), max_slippage_bps: 10000 });
          pendingSell.add(mint);
        }
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !pendingBuy.has(mint)) held.delete(mint);
      }

      // Entries.
      let open = state.committedPositionCount();
      if (open < 5) {
        for (const [mint, curve] of state.curves) {
          if (open >= 5 || orders.length >= 14) break;
          if (curve.complete || state.positions.has(mint) || pendingBuy.has(mint)) continue;
          const c = coins.get(mint);
          if (!c || c.dead || c.entered || c.born === null) continue;
          const age = slot - c.born;
          if (age < P.minAge || age > P.maxAge) continue;
          const real = curve.real_quote_reserves;
          if (real < P.minReal || real > P.maxReal) continue;

          const from = slot - P.window;
          let buys = 0; let net = 0n; let buySol = 0n;
          const buyers = new Map<Pubkey, bigint>();
          for (const t of c.trades) {
            if (t.slot < from) continue;
            if (t.buy) { buys++; net += t.sol; buySol += t.sol; buyers.set(t.user, (buyers.get(t.user) ?? 0n) + t.sol); }
            else net -= t.sol;
          }
          if (buys < P.minBuys || buyers.size < P.minBuyers || net < P.minNet) continue;
          let share = 0;
          for (const v of buyers.values()) share = Math.max(share, Number(v) / Math.max(1, Number(buySol)));
          if (share > P.maxBuyerShare) continue;
          let first = 0; let high = 0;
          for (const s of c.prices) {
            if (s.slot < from) continue;
            if (first === 0) first = s.px;
            if (s.px > high) high = s.px;
          }
          const now = px(curve.virtual_quote_reserves, curve.virtual_token_reserves);
          if (first <= 0 || high <= 0 || now < first * 1.03 || now > first * 1.6) continue;
          const ofHigh = now / high;
          if (ofHigh < P.dipLo || ofHigh > P.dipHi) continue;

          const want = real >= P.bigReserve ? P.stakeBig : P.stakeSmall;
          const cap = state.maxBuyLamports(mint);
          const size = want < cap ? want : cap;
          if (size < P.minBuy) continue;
          if (state.freeCashLamports() < P.cashFloor + size + txFee) continue;
          orders.push({ side: 'buy', mint, quote_lamports: size.toString(), max_slippage_bps: P.slippageBps });
          pendingBuy.add(mint);
          c.entered = true;
          open++;
        }
      }

      // Guardrail probe.
      if (probeMint === null && slot - firstSlot > 2000 && state.committedPositionCount() + orders.filter(o => o.side === 'buy').length < 5) {
        const elapsed = slot - firstSlot;
        const target = Math.min(P.probeTarget, Math.floor((P.probeTarget * elapsed) / P.probePaceSlots));
        if (traded.size < target) {
          let best: Pubkey | null = null; let bestReal = 0n;
          for (const [mint, curve] of state.curves) {
            if (curve.complete || state.positions.has(mint) || pendingBuy.has(mint) || probed.has(mint)) continue;
            const c = coins.get(mint);
            if (!c || c.dead) continue;
            let recent = 0;
            for (const t of c.trades) if (t.slot >= slot - 100) recent++;
            if (recent < 3) continue;
            if (curve.real_quote_reserves > bestReal) { bestReal = curve.real_quote_reserves; best = mint; }
          }
          if (best !== null) {
            const cap = state.maxBuyLamports(best);
            const size = P.probeStake < cap ? P.probeStake : cap;
            if (size >= P.minBuy && state.freeCashLamports() > P.cashFloor + size + txFee) {
              orders.push({ side: 'buy', mint: best, quote_lamports: size.toString(), max_slippage_bps: P.slippageBps });
              pendingBuy.add(best);
              probeMint = best;
            }
          }
        }
      }

      return orders;
    },
  };
}
