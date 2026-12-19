// Runs vitest from the repository's REAL spelling (M35), on a Node that survives opening a connection.
// Arguments pass straight through:
//
//   node scripts/vitest.mjs run                       (what `npm test` runs)
//   node scripts/vitest.mjs run tests/mcpGithub.test.ts
//
// Why the spelling: VS Code's terminal on Windows starts in `c:\…` (lowercase drive), Node's real-path
// resolution says `C:\…`, and vitest started from the lowercase spelling occasionally loaded one
// module twice, so `instanceof` failed at random. vitest.config.ts explains, and refuses a
// mis-spelled working directory; this starts vitest in the right one.
//
// Why the Node: before 24.16.0, Node on Windows sometimes dies on an outgoing connection, and a test
// file's remaining tests go missing ("Worker exited unexpectedly"). On such a Node the tests run on
// the repo's own Electron instead, which is the Node the app itself runs on. tests/nodeChoice.mts has
// the cause and the versions. vitest starts its workers with the same program.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canDieOnConnect, chooseNode } from "../tests/nodeChoice.mts";

const root = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), ".."));
const require = createRequire(join(root, "package.json"));
const asNode = { ...process.env, ELECTRON_RUN_AS_NODE: "1" };

// Electron's program, if it is there. Read from its path.txt, never `require("electron")`, which
// downloads it when it is missing.
function electron() {
  try {
    const folder = dirname(require.resolve("electron/package.json"));
    const exe = join(folder, "dist", readFileSync(join(folder, "path.txt"), "utf8").trim());
    if (!existsSync(exe)) return null;
    const version = spawnSync(exe, ["-p", "process.versions.node"], { env: asNode, encoding: "utf8" }).stdout?.trim();
    return version ? { exe, version } : null;
  } catch {
    return null;
  }
}

const node = process.versions.node;
const other = canDieOnConnect(process.platform, node) ? electron() : null;
const choice = chooseNode(process.platform, node, other?.version ?? null);
if ("note" in choice) console.error(choice.note);
const useElectron = choice.run === "electron" && other !== null;

const vitest = require.resolve("vitest/vitest.mjs");
const run = spawnSync(useElectron ? other.exe : process.execPath, [vitest, ...process.argv.slice(2)], {
  cwd: root,
  stdio: "inherit",
  env: useElectron ? asNode : process.env,
});
process.exit(run.status ?? 1);
