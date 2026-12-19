// M45e: builds out/bridge/voice-agent-bridge.exe from bridge/Bridge.cs, with the C# compiler that comes with Windows.
// `npm run build` and `npm run dev` run it. Nothing is downloaded, and nothing is built when nothing changed.
//
// The exe carries the extension's id, worked out from the manifest's key, so the two can't drift apart.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "out", "bridge");
const exe = join(out, "voice-agent-bridge.exe");
const stamp = join(out, "built-from.txt");

// The id a browser gives an extension: the first 32 hex digits of SHA-256 of its key, written a to p.
export function extensionId(manifest = join(root, "extension", "manifest.json")) {
  const { key } = JSON.parse(readFileSync(manifest, "utf8"));
  const hex = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((digit) => String.fromCharCode(97 + parseInt(digit, 16))).join("");
}

export function buildBridge() {
  const source = readFileSync(join(root, "bridge", "Bridge.cs"), "utf8").replace("@EXTENSION_ID@", extensionId());
  const hash = createHash("sha256").update(source).digest("hex");
  if (existsSync(exe) && existsSync(stamp) && readFileSync(stamp, "utf8") === hash) return exe;
  const csc = join(process.env.SystemRoot ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  if (!existsSync(csc)) throw new Error("The C# compiler that comes with Windows (.NET Framework 4) isn't here.");
  mkdirSync(out, { recursive: true });
  const filled = join(out, "Bridge.cs");
  writeFileSync(filled, source);
  // A browser may be running the old one: a running exe can be renamed, not replaced.
  if (existsSync(exe)) {
    const old = join(out, "old.exe");
    rmSync(old, { force: true });
    renameSync(exe, old);
  }
  execFileSync(csc, ["/nologo", "/target:winexe", "/platform:x64", "/optimize+", "/warnaserror+", `/out:${exe}`, filled], { stdio: ["ignore", "inherit", "inherit"] });
  rmSync(filled);
  writeFileSync(stamp, hash);
  return exe;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(`Built ${buildBridge()}`);
