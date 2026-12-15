// M42 F5, against the real thing: a key saved by an OLDER version (Electron's synchronous safeStorage
// calls, every version up to beta.3) is read by THIS build, through the app's own start-up path (the
// smoke test reads the saved settings with the same box and the same SavedSecrets.load as the app), and
// nothing prints a safeStorage deprecation line. The other direction (a key THIS build saves is read by
// the old calls) is in scripts/ask-recon/settings-window.ts, which saves through the real Settings page.
//
//   npm run build
//   node scripts/safestorage-recon.mjs
//
// No window, no key press, no network, no model. Test values only, in a throwaway data folder (deleted
// at the end), so a running Voice Agent is left alone: the smoke test takes no single-instance lock.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electron = path.join(repo, "node_modules", "electron", "dist", "electron.exe");
if (!fs.existsSync(path.join(repo, "out", "main", "main.js"))) throw new Error("Run `npm run build` first.");

const TEST_VALUE = "sk-recon-NOT-A-REAL-KEY-f5-0123456789";
let failures = 0;
const check = (ok, what, detail = "") => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${detail === "" ? "" : `  (${detail})`}`);
};
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const run = (args) => {
  const result = spawnSync(electron, args, { cwd: repo, env, encoding: "utf8", timeout: 180_000, windowsHide: true });
  return { status: result.status, output: `${result.stdout ?? ""}\n${result.stderr ?? ""}` };
};
// What Electron prints for a deprecated call (its `deprecate` helper), and what Node prints for one.
const deprecation = (text) => text.split(/\r?\n/).filter((line) => /deprecat/i.test(line) && /safeStorage|encryptString|decryptString|EncryptionAvailable/i.test(line));

const folder = fs.mkdtempSync(path.join(os.tmpdir(), "va-safestorage-"));
try {
  // 1. Saved the old way.
  const writer = run([path.join(repo, "scripts", "safestorage-recon", "writer.cjs"), folder, TEST_VALUE]);
  check(writer.output.includes("WRITER saved 2 rows the old way"), "the writer saved a key with the old synchronous calls");
  // The control: the detector below finds the deprecation line where the old calls ran.
  const control = deprecation(writer.output);
  check(control.length > 0, "control: the old calls print a deprecation line, and this recon sees it", control[0]?.trim() ?? "none seen");

  // 2. Read by this build, the app's own way.
  const reportPath = path.join(folder, "smoke-report.txt");
  const smoke = run([".", `--smoke-test=${reportPath}`, `--data-dir=${folder}`, "--ignore-env"]);
  const report = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, "utf8") : "";
  const line = (name) => report.split(/\r?\n/).find((l) => l.includes(name)) ?? "";
  check(report !== "", "the smoke test wrote its report", `exit ${smoke.status}`);
  check(/pass/i.test(line("Key storage")), "Key storage passes through the async calls", line("Key storage").trim());
  const settings = line("Settings");
  check(settings.includes("the OpenAI key is set"), "the key saved the old way reads as set", settings.trim());
  check(settings.includes("1 key usable") && settings.includes("(LINEAR_API_KEY)"), "the row that is not a ciphertext is still named, and only it", settings.trim());
  const seen = deprecation(smoke.output);
  check(seen.length === 0, "this build prints no safeStorage deprecation line", seen[0]?.trim() ?? "");
  check(!report.includes(TEST_VALUE) && !smoke.output.includes(TEST_VALUE), "the test value is in neither the report nor the output");
} finally {
  fs.rmSync(folder, { recursive: true, force: true });
}
console.log(failures === 0 ? "ALL PASSED" : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
