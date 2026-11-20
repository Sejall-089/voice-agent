import { describe, expect, it } from "vitest";
import { CHROME_EXPOSED, CHROME_NOT_RUNNING, agentEndpoint, fixedEndpoint } from "../src/core/browser/chromeEndpoint.ts";
import {
  CHROME_PORT,
  browserIdOf,
  chromeArgs,
  chromeCandidates,
  chromeCheckSentence,
  chromeProfileDir,
  chromeSource,
  findChrome,
  inspectPort,
  isAgentChrome,
  listenersOn,
  locateAgentChrome,
  loopbackOnly,
  runChromeCheck,
  savedPort,
  signInRejected,
  stopAgentChrome,
  type ChromeCheck,
  type ChromeContext,
  type ChromeIo,
  type ChromeMemo,
} from "../src/core/browser/chromeHelper.ts";
import { UserFixableError } from "../src/core/errors.ts";
import { InMemorySettings } from "../src/core/settings.ts";
import { createChromeIo } from "../src/main/chrome/ChromeLauncher.ts";

// M35 (B3). The agent's Chrome. Fixtures are TRANSCRIBED from a real Chrome 157 on this machine
// (2026-11-20, the recons before this code), not written from documentation — real `netstat -ano`
// rows, real process command lines (user folder anonymised to `me`), a real /json/version. The H3
// finding that changed the launch (port 0 sets navigator.webdriver; a fixed port does not) is in
// chromeHelper.ts's header; scripts/chrome-helper-recon.ts checks it against the real browser.

// `netstat -ano -p TCP` and `-p TCPv6`, CRLF as Windows writes them. The Chrome row is the real one;
// the others are Windows' own standard listeners (RPC 135, SMB 445). Note the FOREIGN column of a
// listening row is 0.0.0.0:0 / [::]:0 — which a careless check would read as "exposed".
const NETSTAT_V4 = [
  "",
  "Active Connections",
  "",
  "  Proto  Local Address          Foreign Address        State           PID",
  "  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1500",
  "  TCP    127.0.0.1:57519        0.0.0.0:0              LISTENING       10308",
  "  TCP    127.0.0.1:57519        127.0.0.1:60001        ESTABLISHED     10308",
  "  TCP    127.0.0.1:60001        127.0.0.1:57519        ESTABLISHED     4242",
].join("\r\n");
const NETSTAT_V6 = [
  "",
  "Active Connections",
  "",
  "  Proto  Local Address          Foreign Address        State           PID",
  "  TCP    [::]:135               [::]:0                 LISTENING       1500",
  "  TCP    [::]:445               [::]:0                 LISTENING       4",
].join("\r\n");
const NETSTAT = `${NETSTAT_V4}\n${NETSTAT_V6}`;

const CHROME_EXE = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
// A profile path WITH a space, because that is what changes how the command line is quoted.
const PROFILE = "C:\\Users\\Jo Doe\\AppData\\Roaming\\voice-agent\\chrome-profile";

// Real command lines (WMI Win32_Process.CommandLine), 2026-11-20:
// 1. Started by NODE (as the app does), profile path with a space: Node quotes the WHOLE argument.
const NODE_STARTED =
  '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" "--user-data-dir=C:\\Users\\me\\AppData\\Local\\Temp\\va cmdline capture-im8NkE" --remote-debugging-port=49731 --no-first-run --no-default-browser-check about:blank';
// 2. Started from PowerShell's Start-Process: the VALUE is quoted; note the trailing space.
const SHELL_STARTED =
  '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --user-data-dir="C:\\Users\\me\\AppData\\Local\\Temp\\va-listener recon" --remote-debugging-port=9334 --no-first-run about:blank ';
// 3. One of that Chrome's child processes (it never listens), cut where the capture cut it.
const CHILD =
  '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=crashpad-handler "--user-data-dir=C:\\Users\\me\\AppData\\Local\\Temp\\va cmdline capture-im8NkE" /prefetch:4 --monitor-self-annotation=ptype=crashpad-handler -';
// /json/version, verbatim apart from whitespace.
const VERSION = {
  Browser: "Chrome/157.0.8103.79",
  "Protocol-Version": "1.3",
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36",
  webSocketDebuggerUrl: "ws://127.0.0.1:49731/devtools/browser/029a44b2-43f8-44c1-86de-2acb2fa24dfc",
};

// SYNTHETIC. The real refusal page's query string carries the account's email address and session
// values, so no real one is ever written down — only this path, with a made-up query.
const REJECTED = "https://accounts.google.com/v3/signin/rejected?fake=1&flowName=Example";

describe("where Chrome is, and how it is started", () => {
  it("looks in per-machine, per-user, then 32-bit Program Files", () => {
    expect(
      chromeCandidates({
        ProgramFiles: "C:\\Program Files",
        LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local",
        "ProgramFiles(x86)": "C:\\Program Files (x86)",
      }),
    ).toEqual([
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Users\\me\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ]);
    expect(findChrome(["a", "b", "c"], (p) => p === "b" || p === "c")).toBe("b");
    expect(findChrome(["a"], () => false)).toBeNull();
  });

  it("starts it exactly like this — a dedicated profile, the port the APP chose, NO --remote-allow-origins", () => {
    const profile = chromeProfileDir("C:\\Users\\me\\AppData\\Roaming\\voice-agent");
    expect(profile).toBe("C:\\Users\\me\\AppData\\Roaming\\voice-agent\\chrome-profile");
    const args = chromeArgs(profile, 49731);
    expect(args).toEqual([
      "--user-data-dir=C:\\Users\\me\\AppData\\Roaming\\voice-agent\\chrome-profile",
      "--remote-debugging-port=49731",
      "--no-first-run",
      "--no-default-browser-check",
      "https://mail.google.com/",
      "https://www.notion.so/",
    ]);
    expect(args.join(" ")).not.toMatch(/remote-allow-origins|remote-debugging-address|enable-automation|headless/);
  });

  // H3 (2026-11-20): `--remote-debugging-port=0` makes Chrome 157 report navigator.webdriver = true,
  // and Google refuses sign-in. The app must never pass 0 — nor anything that is not a real port.
  it.each([0, 80, 1023, 65536, 49731.5, Number.NaN, -1])("refuses to start Chrome on port %s", (port) => {
    expect(() => chromeArgs(PROFILE, port)).toThrow(RangeError);
  });

  it("the saved port is only a hint, and only a real one is read back", () => {
    const store = new InMemorySettings();
    expect(savedPort(store)).toBeNull();
    for (const bad of ["", "0", "abc", "4973 1", "70000", "80", "-5"]) {
      store.set(CHROME_PORT, bad);
      expect(savedPort(store)).toBeNull();
    }
    store.set(CHROME_PORT, "49731");
    expect(savedPort(store)).toBe(49731);
  });
});

describe("loopbackOnly / listenersOn (real netstat text)", () => {
  it("the real Chrome row: loopback only, though its FOREIGN column says 0.0.0.0:0", () => {
    expect(loopbackOnly(NETSTAT, 57519)).toBe("ok");
    expect(listenersOn(NETSTAT, 57519)).toEqual([{ host: "127.0.0.1", pid: 10308 }]);
  });

  it("a port listening on every interface is exposed", () => {
    expect(loopbackOnly(NETSTAT, 135)).toBe("exposed"); // 0.0.0.0:135 and [::]:135
    expect(loopbackOnly(`${NETSTAT}\r\n  TCP    0.0.0.0:57519          0.0.0.0:0              LISTENING       10308`, 57519)).toBe("exposed");
  });

  it("an IPv6 loopback listener is fine; an IPv6 any-address one is not", () => {
    const v6loop = `${NETSTAT}\r\n  TCP    [::1]:57519            [::]:0                 LISTENING       10308`;
    expect(loopbackOnly(v6loop, 57519)).toBe("ok");
    expect(loopbackOnly(NETSTAT, 445)).toBe("exposed");
  });

  it("no listener on the port, or only established connections to it: not listening", () => {
    expect(loopbackOnly(NETSTAT, 60001)).toBe("not-listening");
    expect(loopbackOnly(NETSTAT, 9222)).toBe("not-listening");
    expect(listenersOn(NETSTAT, 60001)).toEqual([]);
  });
});

describe("isAgentChrome — is the process on the port the Chrome with the agent's profile?", () => {
  const nodeProfile = "C:\\Users\\me\\AppData\\Local\\Temp\\va cmdline capture-im8NkE";
  const shellProfile = "C:\\Users\\me\\AppData\\Local\\Temp\\va-listener recon";

  it("the real browser process, however its folder argument was quoted", () => {
    expect(isAgentChrome(NODE_STARTED, nodeProfile)).toBe(true);
    expect(isAgentChrome(SHELL_STARTED, shellProfile)).toBe(true);
    expect(isAgentChrome(`"${CHROME_EXE}" --user-data-dir=C:\\p\\chrome-profile --remote-debugging-port=1`, "C:\\p\\chrome-profile")).toBe(true);
  });

  it("Windows paths compare without regard to case", () => {
    expect(isAgentChrome(NODE_STARTED, nodeProfile.toUpperCase())).toBe(true);
  });

  it("not a child process (--type=), even with the same profile", () => {
    expect(isAgentChrome(CHILD, nodeProfile)).toBe(false);
  });

  it("not a Chrome on another profile — including one whose folder merely STARTS with ours", () => {
    expect(isAgentChrome(NODE_STARTED, "C:\\Users\\me\\AppData\\Local\\Temp\\va cmdline")).toBe(false);
    expect(isAgentChrome(NODE_STARTED, "C:\\Users\\me\\AppData\\Local\\Temp\\other")).toBe(false);
    expect(isAgentChrome(NODE_STARTED.replace("capture-im8NkE", "capture-im8NkE2"), nodeProfile)).toBe(false);
  });

  it("not another program that only MENTIONS the profile", () => {
    expect(isAgentChrome(NODE_STARTED.replace("chrome.exe", "msedge.exe"), nodeProfile)).toBe(false);
    expect(isAgentChrome(`"C:\\tools\\listener.exe" "--user-data-dir=${nodeProfile}"`, nodeProfile)).toBe(false);
    expect(isAgentChrome(`node.exe server.js --user-data-dir=${nodeProfile}`, nodeProfile)).toBe(false);
    expect(isAgentChrome("", nodeProfile)).toBe(false);
  });
});

describe("browserIdOf and signInRejected", () => {
  it("reads the browser id from the real /json/version", () => {
    expect(browserIdOf(VERSION)).toBe("029a44b2-43f8-44c1-86de-2acb2fa24dfc");
    expect(browserIdOf({ webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/page/abc" })).toBeNull();
    expect(browserIdOf({})).toBeNull();
    expect(browserIdOf(null)).toBeNull();
    expect(browserIdOf("x")).toBeNull();
  });

  it("matches Google's refusal page on origin and path only — any query", () => {
    expect(signInRejected(["https://www.notion.com/", REJECTED])).toBe(true);
    expect(signInRejected(["https://accounts.google.com/v3/signin/rejected"])).toBe(true);
    expect(signInRejected(["https://accounts.google.com/v3/signin/rejected#x"])).toBe(true);
  });

  it("no other page counts", () => {
    for (const url of [
      "https://accounts.google.com/v3/signin/identifier?fake=1",
      "https://accounts.google.com/v3/signin/rejected/more",
      "https://accounts.google.com/signin/rejected",
      "http://accounts.google.com/v3/signin/rejected",
      "https://accounts.google.com.evil.example/v3/signin/rejected",
      "https://evil.example/v3/signin/rejected?next=https://accounts.google.com/v3/signin/rejected",
      "https://mail.google.com/mail/u/0/",
      "not a url",
    ]) {
      expect(signInRejected([url]), url).toBe(false);
    }
    expect(signInRejected([])).toBe(false);
  });
});

// A scripted world for the fake IO, written from the MEASURED behaviour, not from the code under
// test: a Chrome started on a port it can bind listens there on 127.0.0.1 under the SAME pid the
// spawn returned (measured: listener pid == spawned pid), and answers /json/version with a browser id
// that is new on every start; a port someone else already holds is not bound, and that Chrome then
// has no debugging port at all; a second start of a profile that is already open is handed to the
// open window and exits. Node quotes an argument containing a space as a whole (measured).
interface World {
  listeners: { port: number; host: string; pid: number }[];
  processes: Map<number, string>;
  browsers: Map<number, string>; // port → browser id (answers /json/version)
  pages: Map<number, string[]>; // port → tab addresses
}

function nodeQuote(arg: string): string {
  return /\s/.test(arg) ? `"${arg}"` : arg;
}

function fakeIo(options: {
  exe?: string | null;
  freePorts?: number[];
  startsAfterMs?: number;
  neverListens?: boolean;
  bindHost?: string;
  world?: Partial<World>;
}) {
  const world: World = {
    listeners: options.world?.listeners ?? [],
    processes: options.world?.processes ?? new Map(),
    browsers: options.world?.browsers ?? new Map(),
    pages: options.world?.pages ?? new Map(),
  };
  let t = 0;
  let nextPid = 20_000;
  let starts = 0;
  const free = [...(options.freePorts ?? [49731, 49732, 49733])];
  const calls = { spawned: [] as { exe: string; args: string[] }[], killed: [] as number[], commandLines: 0, freePort: 0 };
  const pending: { at: number; run: () => void }[] = [];
  const advance = (): void => {
    for (const p of pending.filter((x) => x.at <= t)) {
      p.run();
      pending.splice(pending.indexOf(p), 1);
    }
  };
  const render = (): string =>
    [
      NETSTAT_V4,
      ...world.listeners.map((l) => `  TCP    ${l.host}:${l.port}`.padEnd(32) + "0.0.0.0:0              LISTENING       " + l.pid),
      NETSTAT_V6,
    ].join("\r\n");
  const io: ChromeIo = {
    findChrome: () => (options.exe === undefined ? CHROME_EXE : options.exe),
    freePort: () => {
      calls.freePort++;
      return Promise.resolve(free.shift() ?? 59999);
    },
    spawn: (exe, args) => {
      calls.spawned.push({ exe, args });
      const pid = nextPid++;
      const port = Number(/--remote-debugging-port=(\d+)/.exec(args.join(" "))?.[1]);
      const profile = /^--user-data-dir=(.*)$/.exec(args[0] ?? "")?.[1] ?? "";
      const alreadyOpen = [...world.processes.values()].some((cmd) => cmd.includes(profile) && !cmd.includes("--type="));
      if (alreadyOpen) return pid; // handed to the open window; this process exits
      world.processes.set(pid, [`"${exe}"`, ...args.map(nodeQuote)].join(" "));
      if (options.neverListens === true) return pid;
      pending.push({
        at: t + (options.startsAfterMs ?? 900),
        run: () => {
          if (world.listeners.some((l) => l.port === port)) return; // taken: Chrome runs without a port
          world.listeners.push({ port, host: options.bindHost ?? "127.0.0.1", pid });
          world.browsers.set(port, `browser-${++starts}`);
        },
      });
      return pid;
    },
    kill: (pid) => {
      calls.killed.push(pid);
      world.processes.delete(pid);
      world.listeners = world.listeners.filter((l) => l.pid !== pid);
      return Promise.resolve();
    },
    netstat: () => {
      advance();
      return Promise.resolve(render());
    },
    commandLine: (pid) => {
      calls.commandLines++;
      return Promise.resolve(world.processes.get(pid) ?? null);
    },
    browserId: (port) => Promise.resolve(world.listeners.some((l) => l.port === port) ? (world.browsers.get(port) ?? null) : null),
    pageUrls: (port) => Promise.resolve(world.pages.get(port) ?? []),
    sleep: (ms) => {
      t += ms;
      return Promise.resolve();
    },
    now: () => t,
  };
  return { io, world, calls };
}

function context(io: ChromeIo, store = new InMemorySettings(), memo: ChromeMemo = { confirmed: null }): ChromeContext {
  return { io, store, profileDir: PROFILE, memo };
}

// The agent's Chrome already running on `port` (as if started earlier), pid 777.
function running(port: number, overrides: { cmd?: string; host?: string; id?: string | null } = {}): Partial<World> {
  return {
    listeners: [{ port, host: overrides.host ?? "127.0.0.1", pid: 777 }],
    processes: new Map([[777, overrides.cmd ?? `"${CHROME_EXE}" "--user-data-dir=${PROFILE}" --remote-debugging-port=${port} --no-first-run`]]),
    browsers: overrides.id === null ? new Map() : new Map([[port, overrides.id ?? "browser-old"]]),
  };
}

describe("inspectPort — who is on the port", () => {
  it("nobody", async () => {
    const { io } = fakeIo({});
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("none");
  });

  it("the agent's Chrome: confirmed once by its command line, then remembered by pid + browser id", async () => {
    const { io, calls } = fakeIo({ world: running(49731) });
    const memo: ChromeMemo = { confirmed: null };
    expect(await inspectPort(io, PROFILE, 49731, memo)).toBe("ours");
    expect(memo.confirmed).toEqual({ pid: 777, id: "browser-old" });
    expect(await inspectPort(io, PROFILE, 49731, memo)).toBe("ours");
    expect(calls.commandLines).toBe(1);
  });

  it("a restarted browser (new browser id) is confirmed again, not trusted from memory", async () => {
    const { io, world, calls } = fakeIo({ world: running(49731) });
    const memo: ChromeMemo = { confirmed: { pid: 777, id: "browser-old" } };
    world.browsers.set(49731, "browser-new");
    expect(await inspectPort(io, PROFILE, 49731, memo)).toBe("ours");
    expect(calls.commandLines).toBe(1);
    expect(memo.confirmed).toEqual({ pid: 777, id: "browser-new" });
  });

  it("memory never vouches for a pid that is not answering like Chrome", async () => {
    const { io, world, calls } = fakeIo({ world: running(49731, { cmd: '"C:\\tools\\listener.exe" --port 49731' }) });
    world.browsers.delete(49731);
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: { pid: 777, id: "browser-old" } })).toBe("taken");
    expect(calls.commandLines).toBe(1);
  });

  it.each([
    ["another program", '"C:\\tools\\listener.exe" --port 49731'],
    ["a Chrome on a different profile", `"${CHROME_EXE}" "--user-data-dir=C:\\Users\\Jo Doe\\chrome-debug" --remote-debugging-port=49731`],
    ["a Chrome whose profile only starts with ours", `"${CHROME_EXE}" "--user-data-dir=${PROFILE}-old" --remote-debugging-port=49731`],
  ])("someone else — %s — is 'taken', even answering like Chrome", async (_name, cmd) => {
    const { io } = fakeIo({ world: running(49731, { cmd }) });
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("taken");
  });

  it("a process that is gone by the time it is asked about is 'taken' (not trusted)", async () => {
    const { io, world } = fakeIo({ world: running(49731) });
    world.processes.clear();
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("taken");
  });

  it("two processes on one port: 'taken'", async () => {
    const world = running(49731);
    world.listeners!.push({ port: 49731, host: "[::1]", pid: 888 });
    const { io } = fakeIo({ world });
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("taken");
  });

  it("ours but not answering yet: 'starting'", async () => {
    const { io } = fakeIo({ world: running(49731, { id: null }) });
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("starting");
  });

  it("ours but listening beyond loopback: 'exposed'", async () => {
    const { io } = fakeIo({ world: running(49731, { host: "0.0.0.0" }) });
    expect(await inspectPort(io, PROFILE, 49731, { confirmed: null })).toBe("exposed");
  });
});

describe("agentEndpoint — each use of Gmail or Notion", () => {
  it("the agent's Chrome on the saved port: its loopback address", async () => {
    const { io } = fakeIo({ world: running(49731) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await agentEndpoint(() => locateAgentChrome(context(io, store))).url()).toBe("http://127.0.0.1:49731");
  });

  it.each([
    ["no port saved", null, {}],
    ["nothing on the saved port (Chrome closed)", "49731", {}],
    ["someone else on the saved port", "49731", running(49731, { cmd: '"C:\\tools\\listener.exe"' })],
  ] as const)("%s: 'isn't open' — a refusal, not an error", async (_name, port, world) => {
    const { io } = fakeIo({ world });
    const store = new InMemorySettings();
    if (port !== null) store.set(CHROME_PORT, port);
    const error = await agentEndpoint(() => locateAgentChrome(context(io, store)))
      .url()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserFixableError);
    expect((error as Error).message).toBe(CHROME_NOT_RUNNING);
  });

  it("the agent's Chrome listening beyond loopback: refused, and said", async () => {
    const { io } = fakeIo({ world: running(49731, { host: "0.0.0.0" }) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    const error = await agentEndpoint(() => locateAgentChrome(context(io, store)))
      .url()
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserFixableError);
    expect((error as Error).message).toBe(CHROME_EXPOSED);
  });

  it("the fixed endpoint (CHROME_DEBUG_URL) is exactly what it was", async () => {
    expect(await fixedEndpoint("http://127.0.0.1:9222").url()).toBe("http://127.0.0.1:9222");
  });
});

describe("runChromeCheck", () => {
  it("launch: picks a free port, saves it, starts Chrome on THAT number, waits, passes", async () => {
    const { io, calls } = fakeIo({ freePorts: [49731] });
    const store = new InMemorySettings();
    expect(await runChromeCheck(context(io, store), { launch: true })).toEqual({ kind: "ok", port: 49731, signInBlocked: false });
    expect(calls.spawned).toEqual([{ exe: CHROME_EXE, args: chromeArgs(PROFILE, 49731) }]);
    expect(store.get(CHROME_PORT)).toBe("49731");
  });

  it("launch while the agent's Chrome is already open: same port, no new one picked", async () => {
    const { io, calls } = fakeIo({ world: running(49731) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await runChromeCheck(context(io, store), { launch: true })).toEqual({ kind: "ok", port: 49731, signInBlocked: false });
    expect(calls.freePort).toBe(0);
    expect(calls.spawned.map((s) => s.args[1])).toEqual(["--remote-debugging-port=49731"]);
  });

  it("launch: the saved port now belongs to someone else, so a fresh port is picked", async () => {
    const { io, calls } = fakeIo({ freePorts: [49740], world: running(49731, { cmd: '"C:\\tools\\listener.exe"' }) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await runChromeCheck(context(io, store), { launch: true })).toEqual({ kind: "ok", port: 49740, signInBlocked: false });
    expect(calls.spawned.map((s) => s.args[1])).toEqual(["--remote-debugging-port=49740"]);
    expect(calls.killed).toEqual([]); // never the stranger
  });

  it("launch: another program grabs the port first — that Chrome is stopped and a new port tried", async () => {
    // 49731 is free when picked, then a stranger binds it before Chrome does.
    const { io, world, calls } = fakeIo({ freePorts: [49731, 49732] });
    const realSpawn = io.spawn;
    let first = true;
    io.spawn = (exe, args) => {
      if (first) {
        first = false;
        world.listeners.push({ port: 49731, host: "127.0.0.1", pid: 4242 });
        world.processes.set(4242, '"C:\\tools\\listener.exe"');
      }
      return realSpawn(exe, args);
    };
    const store = new InMemorySettings();
    expect(await runChromeCheck(context(io, store), { launch: true })).toEqual({ kind: "ok", port: 49732, signInBlocked: false });
    expect(calls.spawned.map((s) => s.args[1])).toEqual(["--remote-debugging-port=49731", "--remote-debugging-port=49732"]);
    expect(calls.killed).toEqual([20_000]); // the Chrome it started, not the stranger (4242)
    expect(store.get(CHROME_PORT)).toBe("49732");
  });

  it("launch: taken every time — gives up after three tries", async () => {
    const { io, world, calls } = fakeIo({ freePorts: [49731, 49732, 49733] });
    const realSpawn = io.spawn;
    io.spawn = (exe, args) => {
      const port = Number(/--remote-debugging-port=(\d+)/.exec(args.join(" "))?.[1]);
      world.listeners.push({ port, host: "127.0.0.1", pid: 4000 + port });
      world.processes.set(4000 + port, '"C:\\tools\\listener.exe"');
      return realSpawn(exe, args);
    };
    expect(await runChromeCheck(context(io), { launch: true })).toEqual({ kind: "not-started" });
    expect(calls.spawned).toHaveLength(3);
    expect(calls.killed).toEqual([20_000, 20_001, 20_002]);
  });

  it("launch: no Chrome on this PC", async () => {
    const { io, calls } = fakeIo({ exe: null });
    expect(await runChromeCheck(context(io), { launch: true })).toEqual({ kind: "not-found" });
    expect(calls.spawned).toEqual([]);
  });

  it("launch: Chrome never listens in time (e.g. a window of that profile was already open without a port)", async () => {
    const { io, calls } = fakeIo({ neverListens: true });
    expect(await runChromeCheck(context(io), { launch: true, waitMs: 3_000 })).toEqual({ kind: "not-started" });
    expect(calls.spawned).toHaveLength(1);
    expect(calls.killed).toEqual([]);
  });

  it("launch: refuses a Chrome listening beyond loopback", async () => {
    const { io } = fakeIo({ freePorts: [49731], bindHost: "0.0.0.0" });
    expect(await runChromeCheck(context(io), { launch: true })).toEqual({ kind: "exposed", port: 49731 });
  });

  it("check (no launch): nothing saved, or nothing there, is 'not running' — and nothing is started", async () => {
    const { io, calls } = fakeIo({});
    expect(await runChromeCheck(context(io), { launch: false })).toEqual({ kind: "not-running" });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await runChromeCheck(context(io, store), { launch: false })).toEqual({ kind: "not-running" });
    expect(calls.spawned).toEqual([]);
  });

  it("check: connected, and Google's refusal page is open in a tab — said, without its address", async () => {
    const world = running(49731);
    world.pages = new Map([[49731, ["https://www.notion.com/", REJECTED]]]);
    const { io, calls } = fakeIo({ world });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    const check = await runChromeCheck(context(io, store), { launch: false });
    expect(check).toEqual({ kind: "ok", port: 49731, signInBlocked: true });
    expect(JSON.stringify(check)).not.toContain("accounts.google.com");
    expect(chromeCheckSentence(check)).not.toMatch(/fake=|accounts\.google|https?:/);
    expect(calls.spawned).toEqual([]);
  });

  it("every result has a sentence, and none mentions .env, a flag or an address", () => {
    for (const check of [
      { kind: "ok", port: 1, signInBlocked: false },
      { kind: "ok", port: 1, signInBlocked: true },
      { kind: "not-found" },
      { kind: "not-started" },
      { kind: "not-running" },
      { kind: "exposed", port: 1 },
    ] satisfies ChromeCheck[]) {
      const sentence = chromeCheckSentence(check);
      expect(sentence.length).toBeGreaterThan(20);
      expect(sentence).not.toMatch(/\.env|--|CHROME_DEBUG_URL|https?:/);
    }
    expect(chromeCheckSentence({ kind: "ok", port: 1, signInBlocked: true })).toContain("Google refused");
  });
});

// M35 (B5). Before "Delete all my data" removes the profile, the agent's Chrome is stopped — ONLY
// one the launcher has just confirmed, and only by the pid it confirmed.
describe("stopAgentChrome", () => {
  it("the agent's Chrome on the saved port: stopped by its confirmed pid, and forgotten", async () => {
    const { io, calls } = fakeIo({ world: running(49731) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    const memo: ChromeMemo = { confirmed: null };
    expect(await stopAgentChrome(context(io, store, memo))).toBe("stopped");
    expect(calls.killed).toEqual([777]);
    expect(memo.confirmed).toBeNull();
  });

  it("someone else on the saved port: nothing is stopped", async () => {
    const { io, calls } = fakeIo({ world: running(49731, { cmd: '"C:\\tools\\listener.exe" --port 49731' }) });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await stopAgentChrome(context(io, store))).toBe("not-ours");
    expect(calls.killed).toEqual([]);
  });

  it("a REMEMBERED pid is not enough: the port must hold it now", async () => {
    // Memory says pid 777 was ours, but now a stranger (pid 4242) holds the port.
    const world: Partial<World> = {
      listeners: [{ port: 49731, host: "127.0.0.1", pid: 4242 }],
      processes: new Map([[4242, '"C:\\tools\\listener.exe"']]),
      browsers: new Map([[49731, "browser-old"]]),
    };
    const { io, calls } = fakeIo({ world });
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await stopAgentChrome(context(io, store, { confirmed: { pid: 777, id: "browser-old" } }))).toBe("not-ours");
    expect(calls.killed).toEqual([]);
  });

  it("nothing saved, or nothing on the port: nothing to stop", async () => {
    const { io, calls } = fakeIo({});
    expect(await stopAgentChrome(context(io))).toBe("not-running");
    const store = new InMemorySettings();
    store.set(CHROME_PORT, "49731");
    expect(await stopAgentChrome(context(io, store))).toBe("not-running");
    expect(calls.killed).toEqual([]);
  });
});

describe("chromeSource — which Chrome this run uses", () => {
  it("CHROME_DEBUG_URL wins; else the agent's Chrome once verified; else none", () => {
    expect(chromeSource({ CHROME_DEBUG_URL: "http://127.0.0.1:9222" }, true)).toEqual({ kind: "env", url: "http://127.0.0.1:9222" });
    expect(chromeSource({ CHROME_DEBUG_URL: "  " }, true)).toEqual({ kind: "agent" });
    expect(chromeSource({}, false)).toBeNull();
  });
});

// The REAL IO's failure shapes (no Chrome needed): a closed port is "nothing answers", not a throw —
// the same shape the fake gives.
describe("createChromeIo — real failure shapes", () => {
  const real = createChromeIo({});

  it("nothing on the port: no browser id, no pages", async () => {
    expect(await real.browserId(1)).toBeNull();
    expect(await real.pageUrls(1)).toEqual([]);
  });

  it("a free port is a real port the app would use", async () => {
    const port = await real.freePort();
    expect(() => chromeArgs(PROFILE, port)).not.toThrow();
  });

  it("an impossible pid has no command line", async () => {
    expect(await real.commandLine(0)).toBeNull();
    expect(await real.commandLine(-3)).toBeNull();
  });
});
