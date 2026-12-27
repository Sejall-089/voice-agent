// `npm run release` (M35, B7): the ONE way the installer is built.
//
//   1. typecheck            4. out/THIRD_PARTY_LICENSES.txt, from the exact production packages
//   2. npm test             5. electron-builder --win nsis  →  dist/Voice-Agent-Setup-<v>.exe
//   3. npm run build        6. dist/Voice-Agent-Setup-<v>.exe.sha256, and dist/RELEASE_NOTES.md
//   (and before 5, build/privacy.txt from PRIVACY.md: the installer's Privacy page)
//   Before them all: docs/releases/<v>.md, what is new, must be there, and a Google project given to the build must be a real one.
//
// GitHub runs it for a version tag (M42f, .github/workflows/release.yml) and leaves a draft. It never
// publishes anything itself.
//
// `--skip-tests` drops step 2 for a quick rebuild while iterating; a release is never made with it.
// SQLite needs no step of its own (M42a): better-sqlite3 13 ships one binary that both Node and
// Electron load.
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

const newsFile = join(root, "docs", "releases", `${version}.md`);
if (!existsSync(newsFile)) {
  console.error(`\ndocs/releases/${version}.md is missing: what is new in this version. Nothing was released.`);
  process.exit(1);
}
const news = readFileSync(newsFile, "utf8").replaceAll("\r\n", "\n").trim();

step("the app's own Google project", "node scripts/google-project-check.mjs");
step("typecheck", "npm run typecheck");
if (!skipTests) step("tests", "npm test");
step("build", "npm run build");
step("third-party licences", "node scripts/third-party-licenses.mjs");
// M42 (for SignPath): the installer's Privacy page shows the policy being shipped.
step("installer privacy page", "node scripts/installer-privacy.mjs");
step("installer", "npx electron-builder --win nsis --publish never");

const name = `Voice-Agent-Setup-${version}.exe`;
const installer = join(root, "dist", name);
if (!existsSync(installer)) {
  console.error(`\n${name} was not produced. Nothing was released.`);
  process.exit(1);
}
const bytes = readFileSync(installer);
// latest.yml is what an installed copy reads: it must be about THIS file, or every update is refused.
const feed = existsSync(join(root, "dist", "latest.yml")) ? readFileSync(join(root, "dist", "latest.yml"), "utf8") : "";
const sha512 = createHash("sha512").update(bytes).digest("base64");
if (!feed.includes(`version: ${version}\n`) || !feed.includes(`url: ${name}\n`) || !feed.includes(sha512)) {
  console.error("\ndist/latest.yml isn't about this installer. Nothing was released.");
  process.exit(1);
}
const sha = createHash("sha256").update(bytes).digest("hex");
// The format sha256sum and `Get-FileHash` users can both compare against: "<hash> *<file>".
writeFileSync(`${installer}.sha256`, `${sha} *${name}\n`);
writeFileSync(
  join(root, "dist", "RELEASE_NOTES.md"),
  `Voice Agent ${version}, for Windows 10 and 11 (64-bit).

**Already have it?** It updates by itself. Press **Restart to update** when it offers, or quit it from its Status page.

**New here?** Download \`${name}\` below and run it. The app isn't signed yet, so Windows may say "Windows protected your PC": choose **More info**, then **Run anyway**. On a PC with Smart App Control on, Windows blocks it completely.

${news}

SHA-256: \`${sha}\`

[Code signing policy](https://github.com/Sejall-089/voice-agent/blob/master/docs/SIGNING.md) · [Privacy](https://github.com/Sejall-089/voice-agent/blob/master/PRIVACY.md): the installer shows the privacy policy, and lets you turn crash reports off.
`,
);
console.log(`\nReleased ${name}${skipTests ? " (TESTS SKIPPED — not for publishing)" : ""}`);
console.log(`SHA-256: ${sha}`);
console.log(`Check it:  (Get-FileHash ".\\${name}" -Algorithm SHA256).Hash -eq "${sha.toUpperCase()}"`);
