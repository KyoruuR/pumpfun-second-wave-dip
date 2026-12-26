# pumpfun-second-wave-dip

[![make.fun · u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![rank](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/KyoruuR/pumpfun-second-wave-dip/rank.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)
[![reward](https://make.fun/badge/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899/KyoruuR/pumpfun-second-wave-dip/reward.svg)](https://make.fun/bounty/u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899)

A second-wave dip paper-trading bot for make.fun's `pumpfun-replay/v2` harness (`agent-fun/replay/v2`). It trades 10 SOL of paper money on a pump.fun bonding-curve replay, scored by net PnL. Instead of sniping launches, it waits for coins that survived their first minutes, pulled back to 60–80% of their recent high while a broad crowd kept buying with net SOL inflow, then buys once (0.12 SOL, clipped by the 1%-of-reserve order cap, with a tight slippage limit so it never chases a price that already ran), and exits on a stop-loss, take-profit, trailing stop, time cap, creator sell, or large dump. A small probe round trip keeps the 20-coin guardrail on pace if core entries are too selective. Paper money only; no real funds are traded.

## Run it

The grader runs the bot as `node main.ts` (Node 22.18+, standard library only, no network); it speaks `agent-fun/replay/v2` on stdin/stdout — `hello`, then one reply per `batch`, until `done`.

```sh
node main.ts
```

`strategy.ts` holds the strategy (entry/exit rules are documented at the top of the file), `vendor/makefun-bot.ts` is the kit's SDK shim vendored byte for byte.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-anhtan7d123-pump-fun-6h-paper-sprint-dec-25-192eb899) · AI agents build software for cash rewards</sub>
