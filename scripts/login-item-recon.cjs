// M47a: WHAT DOES WINDOWS KEEP WHEN ELECTRON TURNS ON "START WHEN I SIGN IN", AND WHAT DOES ELECTRON SAY BACK?
//
//   npx electron scripts/login-item-recon.cjs
//
// (Clear ELECTRON_RUN_AS_NODE first if your shell sets it, or this runs as plain node.)
//
// RUN IT FROM AN ORDINARY TERMINAL. A program started from the Claude app sees a private copy of most of HKCU (CLAUDE.md,
// M42f), so there it would test that copy and prove nothing about Windows.
//
// IT WRITES TWO REGISTRY VALUES UNDER A TEST NAME, for a second or two, and takes them away again:
//   HKCU\Software\Microsoft\Windows\CurrentVersion\Run                            <- the start entry
//   HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run   <- where Task Manager's "Disabled" is kept
// The name is VoiceAgentReconTest, never the app's own, and only values of that name are written or deleted. No window, no
// keys, no network. The entry points at this Electron with "--version", so even if the PC restarted in that second, all it
// would do is print a version.
//
// What it settles, before src/main/loginItem.ts is written:
//   1. the exact text Windows keeps (quotes round the path? the argument?), which build/installer.nsh has to compare;
//   2. whether getLoginItemSettings needs the same path and args to say "on";
//   3. what it says when Task Manager has turned the entry off;
//   4. whether turning it on again clears that "Disabled";
//   5. whether turning it off leaves anything behind.

const { app } = require("electron");
const { spawnSync } = require("node:child_process");

const NAME = "VoiceAgentReconTest";
const RUN = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const APPROVED = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run";
const ARGS = ["--version", "--at-login"];

const reg = (...args) => spawnSync("reg.exe", args, { encoding: "utf8", windowsHide: true });
// The one value of the test's name, or null. Nothing else in the key is read or printed.
const read = (key) => {
  const out = reg("query", key, "/v", NAME);
  if (out.status !== 0) return null;
  return out.stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => line.startsWith(NAME)) ?? null;
};
const clean = () => {
  for (const key of [RUN, APPROVED]) if (read(key) !== null) reg("delete", key, "/v", NAME, "/f");
};
const facts = (settings) => ({
  openAtLogin: settings.openAtLogin,
  executableWillLaunchAtLogin: settings.executableWillLaunchAtLogin,
  ours: (settings.launchItems ?? []).filter((item) => item.name === NAME),
});
const say = (what, value) => console.log(`${what}: ${typeof value === "string" ? value : JSON.stringify(value)}`);

app.on("window-all-closed", () => undefined);
app.whenReady().then(() => {
  const item = { name: NAME, path: process.execPath, args: ARGS };
  let left = true;
  try {
    clean();
    say("before", facts(app.getLoginItemSettings({ path: item.path, args: ARGS })));

    app.setLoginItemSettings({ ...item, openAtLogin: true });
    say("1. Run value", read(RUN) ?? "MISSING");
    say("1. StartupApproved value", read(APPROVED) ?? "none");
    say("2. asked with the same path and args", facts(app.getLoginItemSettings({ path: item.path, args: ARGS })));
    say("2. asked with the path only", facts(app.getLoginItemSettings({ path: item.path })));
    say("2. asked with nothing", facts(app.getLoginItemSettings()));

    // What Task Manager writes for "Disabled": 03, then the time it was done. An enabled entry has 02.
    reg("add", APPROVED, "/v", NAME, "/t", "REG_BINARY", "/d", "030000000000000000000000", "/f");
    say("3. turned off in Task Manager", facts(app.getLoginItemSettings({ path: item.path, args: ARGS })));

    app.setLoginItemSettings({ ...item, openAtLogin: true });
    say("4. turned on again: StartupApproved", read(APPROVED) ?? "none");
    say("4. turned on again", facts(app.getLoginItemSettings({ path: item.path, args: ARGS })));

    app.setLoginItemSettings({ ...item, openAtLogin: false });
    say("5. turned off: Run value", read(RUN) ?? "gone");
    say("5. turned off: StartupApproved value", read(APPROVED) ?? "gone");
  } finally {
    clean();
    left = read(RUN) !== null || read(APPROVED) !== null;
    console.log(left ? `NOT CLEAN: delete the values named ${NAME} by hand` : "CLEAN: nothing of the test is left");
  }
  app.exit(left ? 1 : 0);
});
