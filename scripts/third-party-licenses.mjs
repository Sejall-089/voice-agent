// THIRD_PARTY_LICENSES.txt (M35, B7) — what NOTICE promises: every npm package the installed app
// carries, from the EXACT tree being packaged (`npm ls --omit=dev --all`), with its version, its
// declared licence and its licence file's text. Written to out/THIRD_PARTY_LICENSES.txt, which the
// installer places beside the exe (electron-builder.yml `extraFiles`). Run by scripts/release.mjs.
//
//   node scripts/third-party-licenses.mjs        (exits 1 if a package has no licence at all)
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const paths = execSync("npm ls --omit=dev --all --parseable", { cwd: root, encoding: "utf8" })
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line !== "" && line !== root);

const seen = new Map();
for (const path of paths) {
  const pkg = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const key = `${pkg.name}@${pkg.version}`;
  if (seen.has(key)) continue;
  const licence = typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? (Array.isArray(pkg.licenses) ? pkg.licenses.map((l) => l.type).join(" OR ") : null));
  const file = readdirSync(path).find((name) => /^(licen[cs]e|copying)(\.|$)/i.test(name));
  const text = file !== undefined ? readFileSync(join(path, file), "utf8").trim() : null;
  seen.set(key, { name: pkg.name, version: pkg.version, licence, text });
}

const missing = [...seen.values()].filter((entry) => entry.licence === null && entry.text === null);
const entries = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const out = [
  "Voice Agent: third-party software in this installation",
  `${entries.length} npm packages, generated from the exact packages in this build. See also NOTICE.`,
  "",
  ...entries.flatMap((entry) => [
    "=".repeat(78),
    `${entry.name} ${entry.version}: ${entry.licence ?? "(no licence field)"}`,
    "=".repeat(78),
    entry.text ?? `(no licence file in the package; its package.json declares: ${entry.licence})`,
    "",
  ]),
];
const target = join(root, "out", "THIRD_PARTY_LICENSES.txt");
if (!existsSync(join(root, "out"))) {
  console.error("out/ does not exist: run npm run build first.");
  process.exit(1);
}
writeFileSync(target, `${out.join("\r\n")}\r\n`);
console.log(`[licences] ${entries.length} packages -> out/THIRD_PARTY_LICENSES.txt`);
const counts = {};
for (const entry of entries) counts[entry.licence ?? "none"] = (counts[entry.licence ?? "none"] ?? 0) + 1;
console.log(`[licences] ${Object.entries(counts).map(([name, n]) => `${name} ${n}`).join(", ")}`);
if (missing.length > 0) {
  console.error(`[licences] NO licence at all: ${missing.map((entry) => `${entry.name}@${entry.version}`).join(", ")}`);
  process.exit(1);
}
