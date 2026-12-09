// Hot-launch sniper for the pump.fun 6H paper sprint (agent-fun/replay/v2).
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the
// SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
// Strategy: buy only coins whose real SOL reserve reaches >= 13 SOL within 3
// slots of creation (tier A, 0.20 SOL), plus a small-stake tier B (>= 3 SOL,
// 0.05 SOL, max 2 open) so the run clears the 20-distinct-mints guardrail in a
// quiet 6h window. Exits: +10% take-profit, -15% stop-loss, 20-slot max hold,
// exit when the creator sells. Fully deterministic: no clock, no randomness,
// no I/O; see strategy.ts and BUILD_REPORT.md.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
