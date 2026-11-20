// `npm run release` (M35, B7): the ONE way the installer is built.
//
//   1. typecheck            4. better-sqlite3 on the Electron build (scripts/predev.mjs, with its
//   2. npm test                stamp — electron-builder's own rebuild is off)
//   3. npm run build        5. electron-builder --win nsis  →  dist/Voice-Agent-Setup-<v>.exe
//                           6. dist/Voice-Agent-Setup-<v>.exe.sha256, and the line for the notes
// (between 4 and 5: out/THIRD_PARTY_LICENSES.txt from the exact production packages)
//
// `--skip-tests` drops step 2 for a quick rebuild while iterating; a release is never made with it.
// Leaves node_modules on the Electron build of SQLite; the next `npm test` switches it back.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const skipTests = process.argv.includes("--skip-tests");
// The sandbox this repo is often worked in sets it, and electron then runs as plain Node.
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

function step(label, command) {
  console.log(`\n=== ${label}: ${command}`);
  const result = spawnSync(command, { cwd: root, env, stdio: "inherit", shell: true });
  if (result.status !== 0) {
    console.error(`\n${label} failed (exit ${result.status}). Nothing was released.`);
    process.exit(1);
  }
}

step("typecheck", "npm run typecheck");
if (!skipTests) step("tests", "npm test");
step("build", "npm run build");
// predev rebuilds for Electron unless its stamp already says Electron (after `npm test` it always
// says Node, so a real release always rebuilds); it refuses, with the reason, when the binary is the
// Node build AND locked by a running copy of the app.
step("native SQLite for Electron", "node scripts/predev.mjs");
step("third-party licences", "node scripts/third-party-licenses.mjs");
step("installer", "npx electron-builder --win nsis --publish never");

const name = `Voice-Agent-Setup-${version}.exe`;
const installer = join(root, "dist", name);
if (!existsSync(installer)) {
  console.error(`\n${name} was not produced. Nothing was released.`);
  process.exit(1);
}
const sha = createHash("sha256").update(readFileSync(installer)).digest("hex");
// The format sha256sum and `Get-FileHash` users can both compare against: "<hash> *<file>".
writeFileSync(`${installer}.sha256`, `${sha} *${name}\n`);
console.log(`\nReleased ${name}${skipTests ? " (TESTS SKIPPED — not for publishing)" : ""}`);
console.log(`SHA-256: ${sha}`);
console.log(`Check it:  (Get-FileHash ".\\${name}" -Algorithm SHA256).Hash -eq "${sha.toUpperCase()}"`);
