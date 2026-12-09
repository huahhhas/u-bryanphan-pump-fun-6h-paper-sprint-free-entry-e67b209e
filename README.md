[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/huahhhas/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/huahhhas/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-free-entry-e67b209e)

# Pump.fun 6H Paper Sprint — Hot-Launch Sniper

Deterministic paper-trading bot for the make.fun **Pump.fun 6H Paper Sprint** bounty (`pumpfun-replay/v2`, template `pumpfun-forward-6h`, ranked by net PnL). Paper money only; no real funds traded.

## Strategy

Hot-launch sniper, two tiers. A coin is bought only in its first 3 slots after creation, once its real SOL reserve shows genuine early demand:

- **Tier A (the money):** real SOL reserve ≥ 13 SOL at age ≤ 3 slots. Stake 0.40 SOL (the 1%-of-real-reserve cap binds first). Exits: +10% take-profit, −15% stop-loss, 30-slot max hold, exit at once if the creator sells.
- **Tier B (the guardrail):** real SOL ≥ 3 SOL at age 2–3 slots, stake 0.05 SOL, at most 2 open at once, at most 20 entries per run — keeps the run above the 20-distinct-mints guardrail in a quiet 6h window.
- **Rug filter (both tiers):** skip if the creator sold, dev buy > 2.5 SOL, sells outweigh buys, a single huge sell, or the price already ran > 100x from creation.

No adds, no partials, no trailing stop, no order splitting. Fully deterministic: no clock, no randomness, no network, no I/O.

## Dev results (house `grade-local`, dev window)

| Bot | Net PnL | Fills | Coins | Max DD | Guardrails |
|---|---|---|---|---|---|
| **This entry (v3)** | **+0.520654 SOL** | 142 | 71 | 0.0259 | met |
| hold-cash baseline | 0.000000 SOL | 0 | 0 | 0.0000 | not met |
| equal-weight baseline | −0.019283 SOL | 5 | 5 | 0.0093 | not met |
| pilot sniper | −0.489269 SOL | 839 | 350 | 0.0533 | met |

At 2x fees the entry still nets +0.200 SOL. Two executions reproduce byte for byte.

## Files

- `main.ts` — entry point (the grader runs `node main.ts`)
- `strategy.ts` — the strategy
- `vendor/makefun-bot.ts` — the kit SDK, vendored byte for byte

## License

MIT — see `LICENSE`.
