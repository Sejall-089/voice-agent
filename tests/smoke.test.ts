import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_FILES, runSmoke, type SettingsRead, type SmokeDeps } from "../src/main/smoke/runSmoke.ts";
import {
  VC_RUNTIME_MISSING,
  assessPolicies,
  exitCodeFor,
  formatReport,
  judgeBinary,
  parseSmokeArg,
  policyCheck,
  type SmokeCheck,
} from "../src/main/smoke/smokeReport.ts";

// M35 (B6). `--smoke-test`. Every shape here was MEASURED on this machine (2026-11-20) before the
// code was written — see src/main/smoke/smokeReport.ts's header — and the policy fixture is the
// probe's real output as a normal user, verbatim.

const REAL_PROBE =
  '{"languageMode":"FullLanguage","executionPolicy":[{"scope":"MachinePolicy","policy":"Undefined"},{"scope":"UserPolicy","policy":"Undefined"},{"scope":"Process","policy":"Bypass"},{"scope":"CurrentUser","policy":"RemoteSigned"},{"scope":"LocalMachine","policy":"Unrestricted"}],"appLocker":[],"appIdSvc":"Stopped","smartAppControl":0,"defender":{"realTime":true,"antivirus":true},"asr":[],"asrReadable":true,"addType":1}';

const probe = (overrides: Record<string, unknown>): string => JSON.stringify({ ...JSON.parse(REAL_PROBE), ...overrides });

describe("parseSmokeArg", () => {
  it("--smoke-test, with or without a result file; absent means a normal start", () => {
    expect(parseSmokeArg(["electron.exe", "."])).toBeNull();
    expect(parseSmokeArg(["Voice Agent.exe", "--smoke-test"])).toEqual({ resultPath: null });
    expect(parseSmokeArg(["x", "--smoke-test=C:\\out\\smoke.txt"])).toEqual({ resultPath: "C:\\out\\smoke.txt" });
    expect(parseSmokeArg(["x", '--smoke-test="C:\\a b\\smoke.txt"'])).toEqual({ resultPath: "C:\\a b\\smoke.txt" });
    expect(parseSmokeArg(["x", "--smoke-test="])).toEqual({ resultPath: null });
    expect(parseSmokeArg(["x", "--smoke-testing"])).toBeNull();
  });
});

describe("judgeBinary — what running `--help` said", () => {
  it("exit 0 (measured for whisper-cli and piper) starts", () => {
    expect(judgeBinary({ status: 0, errorCode: null, timedOut: false }).status).toBe("pass");
  });

  it("0xC0000135, as measured (3221225781) or as a signed int, is the missing Visual C++ runtime, said plainly", () => {
    for (const status of [3221225781, -1073741515]) {
      expect(judgeBinary({ status, errorCode: null, timedOut: false })).toEqual({ status: "fail", detail: VC_RUNTIME_MISSING });
    }
    expect(VC_RUNTIME_MISSING).toContain("Microsoft Visual C++ Redistributable (x64)");
  });

  it("a missing file (ENOENT, measured), a refusal, a hang, a damaged file, any other code", () => {
    expect(judgeBinary({ status: null, errorCode: "ENOENT", timedOut: false }).detail).toBe("the program file is not there.");
    expect(judgeBinary({ status: null, errorCode: "EACCES", timedOut: false }).detail).toMatch(/Windows refused to start it \(EACCES\).*Policies/);
    expect(judgeBinary({ status: null, errorCode: null, timedOut: true }).detail).toMatch(/did not answer within 15 seconds/);
    expect(judgeBinary({ status: 3221225595, errorCode: null, timedOut: false }).detail).toMatch(/0xC000007B/);
    expect(judgeBinary({ status: 1, errorCode: null, timedOut: false })).toEqual({ status: "fail", detail: "it exited with code 0x1." });
  });
});

describe("assessPolicies — each risk by name", () => {
  it("this machine (the real probe output): no risk, one note about Defender", () => {
    expect(assessPolicies(REAL_PROBE)).toEqual([
      { name: "Microsoft Defender real-time protection", risk: false, detail: expect.stringContaining("On.") },
    ]);
    expect(policyCheck(assessPolicies(REAL_PROBE)).status).toBe("pass");
  });

  it("Constrained Language Mode (AppLocker / WDAC)", () => {
    const [finding] = assessPolicies(probe({ languageMode: "ConstrainedLanguage", addType: "FAILED: PSNotSupportedException" }));
    expect(finding).toMatchObject({ name: "PowerShell Constrained Language Mode", risk: true });
    expect(finding?.detail).toMatch(/ConstrainedLanguage.*Add-Type/);
  });

  it("Add-Type failing in full language mode is its own finding", () => {
    expect(assessPolicies(probe({ addType: "FAILED: UnauthorizedAccessException" }))[0]).toMatchObject({
      name: "PowerShell Add-Type",
      risk: true,
    });
  });

  it("Group Policy execution policy: only MachinePolicy/UserPolicy at Restricted or AllSigned is a risk", () => {
    const at = (scope: string, policy: string) =>
      assessPolicies(probe({ executionPolicy: [{ scope, policy }] })).filter((f) => f.name.startsWith("PowerShell execution policy"));
    expect(at("MachinePolicy", "AllSigned")).toHaveLength(1);
    expect(at("UserPolicy", "Restricted")[0]?.detail).toMatch(/UserPolicy.*Restricted.*-ExecutionPolicy Bypass/);
    expect(at("MachinePolicy", "RemoteSigned")).toHaveLength(0); // local unsigned scripts still run
    expect(at("CurrentUser", "Restricted")).toHaveLength(0); // the app's -ExecutionPolicy Bypass wins over it
    expect(at("LocalMachine", "AllSigned")).toHaveLength(0);
  });

  it("AppLocker: enforced collections named; audit-only is not a risk", () => {
    const findings = assessPolicies(
      probe({
        appLocker: [
          { collection: "Exe", enforcement: 1, rules: 3 },
          { collection: "Script", enforcement: 1, rules: 2 },
          { collection: "Dll", enforcement: 2, rules: 1 },
        ],
      }),
    );
    expect(findings[0]).toMatchObject({ name: "AppLocker", risk: true });
    expect(findings[0]?.detail).toMatch(/enforcing rules for: Exe, Script\./);
    expect(assessPolicies(probe({ appLocker: [{ collection: "Exe", enforcement: 2, rules: 3 }] })).some((f) => f.name === "AppLocker")).toBe(false);
  });

  it("PowerShell's ConvertTo-Json unwraps a one-item array into an object: still read", () => {
    expect(assessPolicies(probe({ appLocker: { collection: "Script", enforcement: 1, rules: 1 } }))[0]?.detail).toMatch(/for: Script\./);
    expect(assessPolicies(probe({ executionPolicy: { scope: "MachinePolicy", policy: "AllSigned" } }))[0]?.name).toBe(
      "PowerShell execution policy (Group Policy)",
    );
  });

  it("Smart App Control: on is a risk, evaluation is a note", () => {
    expect(assessPolicies(probe({ smartAppControl: 1 }))[0]).toMatchObject({ name: "Smart App Control", risk: true });
    expect(assessPolicies(probe({ smartAppControl: 2 }))[0]).toMatchObject({ name: "Smart App Control", risk: false });
  });

  it("Defender attack surface reduction: a relevant rule in block or warn mode, by its name; audit and others ignored", () => {
    const rule = (id: string, action: string) =>
      assessPolicies(probe({ asr: [{ id, action }] })).filter((f) => f.name.startsWith("Microsoft Defender attack surface reduction"));
    expect(rule("01443614-CD74-433A-B99E-2ECDC07BFC25", "1")[0]?.name).toBe(
      'Microsoft Defender attack surface reduction: "Block executable files from running unless they meet a prevalence, age, or trusted list criterion"',
    );
    expect(rule("5beb7efe-fd9a-4556-801d-275e5ffc04cc", "6")[0]?.detail).toMatch(/set to warn/);
    expect(rule("5beb7efe-fd9a-4556-801d-275e5ffc04cc", "2")).toHaveLength(0);
    expect(rule("d4f940ab-401b-4efc-aadc-ad5f3c50688a", "1")).toHaveLength(0);
  });

  it("a probe that did not run, or said nothing readable, is itself a risk", () => {
    expect(assessPolicies(null)[0]).toMatchObject({ name: "Policies", risk: true });
    expect(assessPolicies("not json")[0]).toMatchObject({ name: "Policies", risk: true });
  });
});

describe("the report and the exit code", () => {
  const checks: SmokeCheck[] = [
    { name: "App files", status: "pass", detail: "all present." },
    { name: "Speech recognition (whisper)", status: "warn", detail: "not installed." },
    {
      name: "Policies",
      status: "warn",
      detail: "1 that can stop the app: AppLocker.",
      findings: [{ name: "AppLocker", risk: true, detail: "AppLocker is enforcing rules for: Exe." }],
    },
  ];

  it("0 with only warnings, 1 with any failure", () => {
    expect(exitCodeFor(checks)).toBe(0);
    expect(exitCodeFor([...checks, { name: "Database", status: "fail", detail: "x" }])).toBe(1);
  });

  it("reads as a verdict, one line per check, the findings under Policies, and the exit code", () => {
    const text = formatReport(checks, { App: "Voice Agent 1.0.0-beta.1", Windows: "10.0.26300" });
    const lines = text.split("\r\n");
    expect(lines[0]).toBe("Voice Agent smoke test: PASSED (2 warnings)");
    expect(lines).toContain("PASS  App files: all present.");
    expect(lines).toContain("WARN  Speech recognition (whisper): not installed.");
    expect(lines).toContain("        RISK  AppLocker: AppLocker is enforcing rules for: Exe.");
    expect(lines.at(-2)).toBe("Exit code: 0");
    expect(formatReport([{ name: "Database", status: "fail", detail: "x" }], {}).split("\r\n")[0]).toBe("Voice Agent smoke test: FAILED (1 failed)");
  });

  it("can be attached to a bug report as it is: no user folder, email or key", () => {
    const text = formatReport(
      [{ name: "Speech recognition (whisper)", status: "fail", detail: "C:\\Users\\Jo Doe\\whisper jo@example.com sk-proj-AbCdEfGhIjKlMnOpQrSt" }],
      {},
    );
    expect(text).not.toContain("Jo Doe");
    expect(text).not.toContain("jo@example.com");
    expect(text).not.toContain("sk-proj-AbCdEfGhIjKlMnOpQrSt");
  });
});

// The orchestrator, with every effect faked. The fakes fail the way the real effects were MEASURED
// to (or, for the native module, the way Node reports a binary built for the wrong runtime).
const BROWSER_FILES = ["extension\\manifest.json", "extension\\background.js", "extension\\agent.js", "voice-agent-bridge.exe"].map((file) => `C:\\res\\browser\\${file}`);
function deps(overrides: Partial<SmokeDeps> = {}, settings: Partial<SettingsRead> = {}) {
  const ran: string[] = [];
  const config: Record<string, string> = {
    OPENAI_API_KEY: "sk-proj-SMOKE-SENTINEL-never-printed",
    WHISPER_EXE_PATH: "C:\\voice\\whisper-cli.exe",
    WHISPER_MODEL_PATH: "C:\\voice\\ggml-base.en.bin",
    PIPER_EXE_PATH: "C:\\voice\\piper.exe",
    PIPER_MODEL_PATH: "C:\\voice\\en_US-ljspeech-medium.onnx",
  };
  const files = new Set([
    ...APP_FILES.map((file) => `C:\\app\\${file.replace(/\//g, "\\")}`),
    ...Object.values(config).filter((value) => value.startsWith("C:\\")),
    "C:\\voice\\en_US-ljspeech-medium.onnx.json",
    ...BROWSER_FILES,
  ]);
  const base: SmokeDeps = {
    appPath: "C:\\app",
    forBrowsers: { extension: "C:\\res\\browser\\extension", bridge: "C:\\res\\browser\\voice-agent-bridge.exe" },
    exists: (path) => files.has(path),
    size: (path) => (files.has(path) ? 1000 : null),
    readText: (path) => (path.endsWith("connectors.json") ? '{"connectors":{}}' : path.endsWith("llm-prices.json") ? '{"models":{}}' : null),
    tryDatabase: () => void ran.push("database"),
    // M42 F5: async, as the real ones are (Electron 45's safeStorage).
    keyStorage: () => new Promise((resolve) => setTimeout(() => resolve({ available: true, roundTrip: true }), 1)),
    readSettings: () => new Promise((resolve) => setTimeout(() => resolve({ config, unreadable: [], saved: true, ...settings }), 1)),
    runBinary: (exe) => {
      ran.push(`run ${exe.split("\\").pop()}`);
      return { status: 0, errorCode: null, timedOut: false };
    },
    startTypingHelper: () => {
      ran.push("typing helper");
      return new Promise((resolve) => setTimeout(resolve, 5));
    },
    startWindowReader: () => {
      ran.push("window reader");
      return new Promise((resolve) => setTimeout(resolve, 5));
    },
    policyProbe: () => {
      ran.push("policies");
      return Promise.resolve(REAL_PROBE);
    },
  };
  return { deps: { ...base, ...overrides }, ran, config, files };
}

const byName = (checks: SmokeCheck[]): Record<string, SmokeCheck> => Object.fromEntries(checks.map((c) => [c.name, c]));

afterEach(() => vi.useRealTimers());

describe("runSmoke", () => {
  it("everything there: nine checks, in order, all pass, exit 0", async () => {
    const { deps: d, ran } = deps();
    const checks = await runSmoke(d);
    expect(checks.map((c) => `${c.status} ${c.name}`)).toEqual([
      "pass App files",
      "pass Database",
      "pass Key storage",
      "pass Settings",
      "pass Speech recognition (whisper)",
      "pass Spoken replies (Piper)",
      "pass PowerShell typing helper",
      "pass PowerShell window reader",
      "pass Policies",
    ]);
    expect(ran).toEqual(["database", "run whisper-cli.exe", "run piper.exe", "typing helper", "window reader", "policies"]);
    expect(exitCodeFor(checks)).toBe(0);
  });

  it.each(BROWSER_FILES)("an install without %s fails (M45e)", async (file) => {
    const { deps: d, files } = deps();
    files.delete(file);
    expect(byName(await runSmoke(d))["App files"]).toMatchObject({ status: "fail", detail: "the files for your browsers are missing. Reinstall." });
  });

  it("never puts a key's value in the report — only how many are saved", async () => {
    const { deps: d, config } = deps();
    const checks = await runSmoke(d);
    const text = formatReport(checks, {});
    expect(text).not.toContain(config["OPENAI_API_KEY"]);
    expect(byName(checks)["Settings"]?.detail).toBe("loaded; 1 key saved; the OpenAI key is set.");
  });

  it("a first run (no database): settings pass; voice not configured is a WARNING, not a failure", async () => {
    const { deps: d, ran } = deps({ readSettings: () => Promise.resolve({ config: {}, unreadable: [], saved: false }) });
    const checks = byName(await runSmoke(d));
    expect(checks["Settings"]).toMatchObject({ status: "pass", detail: "no settings saved yet (a first run)." });
    expect(checks["Speech recognition (whisper)"]).toMatchObject({ status: "warn", detail: "not installed: voice input and dictation are off; typing works." });
    expect(checks["Spoken replies (Piper)"]).toMatchObject({ status: "warn" });
    expect(ran.filter((step) => step.startsWith("run "))).toEqual([]);
  });

  it("keys saved on another PC or user: a warning naming them", async () => {
    const { deps: d } = deps({}, { unreadable: ["SLACK_BOT_TOKEN"] });
    expect(byName(await runSmoke(d))["Settings"]).toMatchObject({ status: "warn", detail: expect.stringContaining("(SLACK_BOT_TOKEN)") });
  });

  it("configured but broken: a missing program, a missing model, Piper's missing .onnx.json", async () => {
    const one = deps();
    one.files.delete("C:\\voice\\whisper-cli.exe");
    one.files.delete("C:\\voice\\en_US-ljspeech-medium.onnx.json");
    const checks = byName(await runSmoke(one.deps));
    expect(checks["Speech recognition (whisper)"]).toMatchObject({ status: "fail", detail: "the program file it is set to is not there." });
    expect(checks["Spoken replies (Piper)"]).toMatchObject({ status: "fail", detail: "its model file is missing or empty: en_US-ljspeech-medium.onnx.json." });
  });

  it("the missing Visual C++ runtime (the measured exit code), on the binary that has it", async () => {
    const { deps: d } = deps({
      runBinary: (exe) => ({ status: exe.endsWith("whisper-cli.exe") ? 3221225781 : 0, errorCode: null, timedOut: false }),
    });
    const checks = await runSmoke(d);
    expect(byName(checks)["Speech recognition (whisper)"]).toEqual({ name: "Speech recognition (whisper)", status: "fail", detail: VC_RUNTIME_MISSING });
    expect(byName(checks)["Spoken replies (Piper)"]?.status).toBe("pass");
    expect(exitCodeFor(checks)).toBe(1);
  });

  it("a native module built for the wrong runtime fails the Database check by its cause — and the rest still run", async () => {
    const { deps: d, ran } = deps({
      tryDatabase: () => {
        throw Object.assign(
          new Error("The module '...better_sqlite3.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 127."),
          { code: "ERR_DLOPEN_FAILED" },
        );
      },
    });
    const checks = byName(await runSmoke(d));
    expect(checks["Database"]?.status).toBe("fail");
    expect(checks["Database"]?.detail).toMatch(/^the check itself failed \(Error \(code ERR_DLOPEN_FAILED\)/);
    expect(checks["Database"]?.detail).not.toContain("NODE_MODULE_VERSION");
    expect(ran).toContain("policies");
  });

  it("key storage unavailable fails (the installed app saves keys nowhere else)", async () => {
    const { deps: d } = deps({ keyStorage: () => Promise.resolve({ available: false, roundTrip: false }) });
    expect(byName(await runSmoke(d))["Key storage"]?.status).toBe("fail");
  });

  it("a missing app file or an unreadable data file fails App files, naming it", async () => {
    const one = deps();
    one.files.delete("C:\\app\\out\\renderer\\settings.html");
    expect(byName(await runSmoke(one.deps))["App files"]?.detail).toBe("missing: out/renderer/settings.html. Reinstall.");
    const two = deps({ readText: (path) => (path.endsWith("connectors.json") ? "{broken" : '{"models":{}}') });
    expect(byName(await runSmoke(two.deps))["App files"]?.detail).toMatch(/connectors.json is not valid JSON/);
  });

  it("a PowerShell helper that fails names the cause and points at Policies; one that hangs fails after 15 s", async () => {
    vi.useFakeTimers();
    const { deps: d } = deps({
      startTypingHelper: () =>
        Promise.reject(Object.assign(new Error("spawn powershell.exe EACCES with C:\\Users\\Jo\\x"), { code: "EACCES" })),
      startWindowReader: () => new Promise(() => undefined),
    });
    const running = runSmoke(d);
    // M42 F5: key storage and settings are async now (1 ms each in the fake), so let them finish
    // before the helpers start; then the 15 s is measured from the helpers' own start.
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(15_001);
    const checks = byName(await running);
    expect(checks["PowerShell typing helper"]?.detail).toMatch(/^PowerShell could not start it \(Error \(code EACCES\).*See Policies below/);
    expect(checks["PowerShell typing helper"]?.detail).not.toContain("Jo");
    expect(checks["PowerShell window reader"]?.detail).toMatch(/code TIMEOUT/);
  });

  it("a policy risk is a warning on its own — the helpers' own checks decide pass or fail", async () => {
    const { deps: d } = deps({ policyProbe: () => Promise.resolve(probe({ smartAppControl: 1 })) });
    const checks = await runSmoke(d);
    expect(byName(checks)["Policies"]).toMatchObject({ status: "warn", detail: "1 that can stop the app: Smart App Control." });
    expect(exitCodeFor(checks)).toBe(0);
  });
});
