import { realpathSync } from "node:fs";
import { defineConfig } from "vitest/config";
import { caseOnlyMismatch } from "./tests/cwdGuard.ts";

// A GUARD, not a setting (M35). Everything is vitest's default.
//
// VS Code's terminal on Windows gives a working directory with a LOWERCASE drive letter
// (`c:\Users\…`), while Node's real-path resolution spells the same folder `C:\Users\…`. Run from
// there, vitest's module IDs came from both spellings and now and then one worker loaded the same
// file twice — `file:///C:/…/src/core/errors.ts` AND `file:///c:/…/src/core/errors.ts`, seen with a
// probe. Two copies of `ConnectorError` meant `instanceof` failed on a genuine one ("expected a
// ConnectorError, got ConnectorError"): 32 tests in tests/mcpGithub.test.ts, or the
// UnresolvedReferenceError checks in tests/sendMessage.test.ts, failed in one run and passed in the
// next. Measured: 2 failing runs in 71 from a lowercase directory, 0 in 80 from an uppercase one.
//
// It cannot be fixed from here: setting `root` alone left vitest ITSELF loading under two spellings
// in the jsdom files, and changing the working directory here is too late (the files are already
// collected). So `npm test` and `npm run eval` go through scripts/vitest.mjs, which starts vitest in
// the real spelling, and a working directory that differs from it BY LETTER CASE ALONE is refused
// with the reason. Any other difference — a symlink, a junction, a `subst` drive — is not this bug
// and is let through (tests/cwdGuard.ts, tests/cwdGuard.test.ts).
const cwd = process.cwd();
const real = realpathSync.native(cwd);
if (caseOnlyMismatch(cwd, real)) {
  throw new Error(
    `Tests must run from the folder's real spelling (${real}), not ${cwd}: a different letter case ` +
      `loads modules twice and makes instanceof checks fail at random. Use \`npm test\`, or ` +
      `\`node scripts/vitest.mjs run <file>\`.`,
  );
}

export default defineConfig({});
