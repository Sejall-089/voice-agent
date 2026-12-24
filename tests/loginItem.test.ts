import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InMemorySettings } from "../src/core/settings.ts";
import { AT_LOGIN, LoginItem, NOT_CHANGED, OFF_IN_WINDOWS, ONLY_INSTALLED, restartArgs } from "../src/main/loginItem.ts";

// Starting with Windows (M47f). The fake keeps what Windows keeps: one entry per name, and Task Manager's own "disabled"
// beside it. As Electron does, it lists only the entries that start the exe it was asked about.

const EXE = "C:\\Users\\me\\AppData\\Local\\Programs\\voice-agent\\Voice Agent.exe";
const INSTALLED = { firstRun: false, wiped: false };

function world(over: { packaged?: boolean; deaf?: boolean; store?: InMemorySettings } = {}) {
  const run = new Map<string, { path: string; args: string[]; enabled: boolean }>();
  const store = over.store ?? new InMemorySettings();
  const lines: string[] = [];
  const item = new LoginItem({
    app: {
      getLoginItemSettings: ({ path }) => ({
        launchItems: [...run].filter(([, entry]) => entry.path === path).map(([name, entry]) => ({ name, enabled: entry.enabled })),
      }),
      setLoginItemSettings: ({ openAtLogin, enabled, name, path, args }) => {
        if (over.deaf === true) return;
        if (openAtLogin) run.set(name, { path, args, enabled });
        else run.delete(name);
      },
    },
    name: "voice-agent",
    exe: EXE,
    packaged: over.packaged ?? true,
    store,
    log: (line) => lines.push(line),
  });
  return { run, store, lines, item };
}

describe("on by default, once", () => {
  it("the first start with a key turns it on, to start with no window", () => {
    const w = world();
    w.item.onStart(INSTALLED);
    expect(w.run.get("voice-agent")).toEqual({ path: EXE, args: [AT_LOGIN], enabled: true });
    expect(w.item.view()).toEqual({ on: true, canChange: true, note: null });
    expect(w.lines).toEqual(["[main] start with Windows: turned on, as by default"]);
  });

  it("not before there is a key; then at the first start that has one", () => {
    const w = world();
    w.item.onStart({ firstRun: true, wiped: false });
    expect(w.run.size).toBe(0);
    w.item.onStart(INSTALLED);
    expect(w.run.size).toBe(1);
  });

  it("turned off by her, it stays off at every later start", () => {
    const w = world();
    w.item.onStart(INSTALLED);
    expect(w.item.set(false)).toEqual({ on: false, canChange: true, note: null });
    w.item.onStart(INSTALLED);
    w.item.onStart(INSTALLED);
    expect(w.run.size).toBe(0);
  });

  it("turned off in Task Manager: left so, and the page says where; ticking it turns it back on", () => {
    const w = world();
    w.item.onStart(INSTALLED);
    w.run.get("voice-agent")!.enabled = false;
    w.item.onStart(INSTALLED);
    expect(w.item.view()).toEqual({ on: false, canChange: true, note: OFF_IN_WINDOWS });
    expect(w.item.set(true)).toEqual({ on: true, canChange: true, note: null });
  });

  it("an entry already there is not touched, whatever its state", () => {
    const w = world();
    w.run.set("voice-agent", { path: EXE, args: [AT_LOGIN], enabled: false });
    w.item.onStart(INSTALLED);
    expect(w.run.get("voice-agent")!.enabled).toBe(false);
  });

  it("Delete all my data takes it away, and no start after brings it back, with a new key either", () => {
    const w = world();
    w.item.onStart(INSTALLED);
    w.item.remove();
    expect(w.run.size).toBe(0);
    // The wipe took the settings too.
    const after = world({ store: new InMemorySettings() });
    after.item.onStart({ firstRun: true, wiped: true });
    after.item.onStart(INSTALLED);
    expect(after.run.size).toBe(0);
  });

  it("run from its code, it never writes to Windows, and the switch says why it is grey", () => {
    const w = world({ packaged: false });
    w.item.onStart(INSTALLED);
    expect(w.run.size).toBe(0);
    expect(w.item.set(true)).toEqual({ on: false, canChange: false, note: ONLY_INSTALLED });
    w.run.set("voice-agent", { path: EXE, args: [AT_LOGIN], enabled: true });
    w.item.remove();
    expect(w.run.size).toBe(1);
  });

  it("Windows saving nothing is never shown as on", () => {
    const w = world({ deaf: true });
    expect(w.item.set(true)).toEqual({ on: false, canChange: true, note: NOT_CHANGED });
    w.item.onStart(INSTALLED);
    expect(w.lines.at(-1)).toBe("[main] start with Windows: could not be turned on");
  });
});

it("a restart from the window opens it again, though Windows started this copy", () => {
  expect(restartArgs(["C:\\x\\Voice Agent.exe", AT_LOGIN])).toEqual([]);
  expect(restartArgs(["electron.exe", ".", "--data-dir=C:\\t"])).toEqual([".", "--data-dir=C:\\t"]);
});

it("the uninstaller takes the same entry away, only this app's, and never during an update", () => {
  const nsh = readFileSync("build/installer.nsh", "utf8");
  const uninstall = nsh.slice(nsh.indexOf("!macro customUnInstall"), nsh.indexOf("!macroend"));
  const run = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
  const read = uninstall.indexOf(`ReadRegStr $R9 HKCU "${run}" "\${APP_PACKAGE_NAME}"`);
  const mine = uninstall.indexOf(`\${if} $R9 == '"$INSTDIR\\'`);
  const gone = uninstall.indexOf(`DeleteRegValue HKCU "${run}" "\${APP_PACKAGE_NAME}"`);
  expect(uninstall.indexOf("${ifNot} ${isUpdated}")).toBeLessThan(read);
  expect(read).toBeLessThan(mine);
  expect(mine).toBeLessThan(gone);
  expect(uninstall).toContain('DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run" "${APP_PACKAGE_NAME}"');
});
