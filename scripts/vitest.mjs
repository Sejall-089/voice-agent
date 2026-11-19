// Runs vitest from the repository's REAL spelling (M35). Arguments pass straight through:
//
//   node scripts/vitest.mjs run                       (what `npm test` runs)
//   node scripts/vitest.mjs run tests/mcpGithub.test.ts
//
// Why: VS Code's terminal on Windows starts in `c:\…` (lowercase drive), Node's real-path
// resolution says `C:\…`, and vitest started from the lowercase spelling occasionally loaded one
// module twice, so `instanceof` failed at random. vitest.config.ts explains, and refuses a
// mis-spelled working directory; this starts vitest in the right one. It changes nothing else.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), ".."));
const vitest = createRequire(join(root, "package.json")).resolve("vitest/vitest.mjs");
const run = spawnSync(process.execPath, [vitest, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
process.exit(run.status ?? 1);
