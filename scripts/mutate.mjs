// The mutation pass: breaks one rule at a time and checks that a test notices.
//
//   node scripts/mutate.mjs <list.mjs> [--workers 3]
//
// The list is a module whose default export is an array, one entry per rule:
//
//   export default [
//     { rule: "a gone step is left out", file: "src/core/task/circles.ts",
//       from: "past.filter((step) => step.gone !== true)", to: "past", tests: ["tests/task/scroll.test.ts"] },
//   ];
//
// Keep the list in the session's scratch folder. What goes in spec.md is the result: rules broken, caught, and what was
// done about the rest.
//
// The rules are broken in COPIES of the repo, in the temp folder, never in this one: a run stopped half-way once left a
// loosened rule in src (M45d). The copies hold what git would (no .env, so no key and no paid call) and share this
// repo's node_modules through a junction, which is unlinked first when they are deleted.
//
// Ends with 0 only when every rule was caught. A change that does not land, that stops a file from loading, or that hangs
// proves nothing, and is reported as such.
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { changeOnce, problemsIn, shareOut, verdictOf } from "./mutate-core.mjs";

const RUN_LIMIT_MS = 120_000;
// More than this and tests with short time limits start failing on a 6-core PC, which would read as "caught".
const MOST_WORKERS = 3;

const root = realpathSync.native(join(dirname(fileURLToPath(import.meta.url)), ".."));
const args = process.argv.slice(2);
const flag = args.indexOf("--workers");
const workers = flag === -1 ? MOST_WORKERS : Number(args[flag + 1]);
const listPath = args.find((arg, index) => !arg.startsWith("--") && (flag === -1 || index !== flag + 1));
if (listPath === undefined || !Number.isInteger(workers) || workers < 1 || workers > MOST_WORKERS) {
  console.error(`usage: node scripts/mutate.mjs <list.mjs> [--workers 1 to ${MOST_WORKERS}]`);
  process.exit(2);
}
const list = (await import(pathToFileURL(resolve(listPath)).href)).default;
const problems = problemsIn(list);
if (problems.length > 0) {
  console.error(`The list can't be run:\n  ${problems.join("\n  ")}`);
  process.exit(2);
}

const env = { ...process.env, NO_COLOR: "1" };
for (const name of Object.keys(env)) if (/^(ELECTRON_RUN_AS_NODE|REAL_MODEL.*)$/iu.test(name)) delete env[name];

const base = mkdtempSync(join(realpathSync.native(tmpdir()), "va-mutate-"));
const copies = [];
const running = new Set();

function makeCopy(number) {
  const copy = join(base, String(number));
  const files = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 });
  if (files.status !== 0) throw new Error("git could not list the repo's files");
  mkdirSync(copy);
  copies.push(copy);
  for (const file of files.stdout.split("\0").filter((name) => name.length > 0 && existsSync(join(root, name)))) {
    mkdirSync(dirname(join(copy, file)), { recursive: true });
    copyFileSync(join(root, file), join(copy, file));
  }
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"), "junction");
  return copy;
}

const stop = (child) => (process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]) : child.kill("SIGKILL"));

function runTests(copy, tests) {
  return new Promise((done) => {
    const child = spawn(process.execPath, ["scripts/vitest.mjs", "run", ...tests], { cwd: copy, env });
    running.add(child);
    let output = "";
    let timedOut = false;
    const limit = setTimeout(() => {
      timedOut = true;
      stop(child);
    }, RUN_LIMIT_MS);
    child.stdout.on("data", (data) => (output += data));
    child.stderr.on("data", (data) => (output += data));
    child.on("close", (code) => {
      clearTimeout(limit);
      running.delete(child);
      done({ code, output, timedOut });
    });
  });
}

function cleanUp() {
  for (const child of running) stop(child);
  for (const copy of copies) {
    const link = join(copy, "node_modules");
    // The junction goes first, and nothing is deleted while it is there: through it is this repo's node_modules.
    if (lstatSync(link, { throwIfNoEntry: false }) !== undefined) unlinkSync(link);
    if (lstatSync(link, { throwIfNoEntry: false }) !== undefined) {
      console.error(`Left in place, because its node_modules link would not go: ${copy}`);
      return;
    }
  }
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.on("SIGINT", () => {
  cleanUp();
  process.exit(130);
});

const results = [];
async function work(copy, share) {
  for (const { rule, file, from, to, tests } of share) {
    const path = join(copy, file);
    const before = existsSync(path) ? readFileSync(path, "utf8") : null;
    const change = before === null ? { ok: false, found: 0 } : changeOnce(before, from, to);
    let result;
    if (change.ok) {
      writeFileSync(path, change.text);
      result = verdictOf(await runTests(copy, tests));
      writeFileSync(path, before);
    } else {
      result = { verdict: "no-proof", why: `the change did not land: \`from\` is in ${file} ${change.found} times, not once` };
    }
    results.push({ rule, ...result });
    console.log(`${result.verdict.toUpperCase().padEnd(9)} ${rule} | ${result.why}`);
  }
}

let failed = true;
try {
  const shares = shareOut(list, workers);
  shares.forEach((_, number) => makeCopy(number));
  const tests = [...new Set(list.flatMap((entry) => entry.tests))];
  const baseline = verdictOf(await runTests(copies[0], tests));
  // Tests that fail with nothing broken would "catch" everything.
  if (baseline.verdict !== "survived") {
    console.error(`Nothing was broken, and the tests don't pass: ${baseline.why}`);
  } else {
    console.log(`With nothing broken: ${baseline.why}`);
    await Promise.all(shares.map((share, number) => work(copies[number], share)));
    const count = (verdict) => results.filter((result) => result.verdict === verdict).length;
    console.log(`\n${count("caught")} of ${list.length} caught, ${count("survived")} survived, ${count("no-proof")} proved nothing.`);
    failed = count("caught") !== list.length;
  }
} finally {
  cleanUp();
}
process.exitCode = failed ? 1 : 0;
