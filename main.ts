// Second-wave dip scalper for make.fun's pumpfun-replay/v2 harness.
// The grader runs `node main.ts`; strategy.ts holds the logic and
// vendor/makefun-bot.ts is the kit SDK shim, vendored byte for byte.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
