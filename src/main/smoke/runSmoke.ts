import { win32 } from "node:path";
import { SECRET_KEYS, type Config } from "../../core/config.ts";
import { parseConnectorsConfig } from "../../core/mcp/config.ts";
import { parsePriceTable } from "../../core/llm/usage.ts";
import { describeFailure } from "../runInstruction.ts";
import { assessPolicies, judgeBinary, policyCheck, type BinaryRun, type SmokeCheck } from "./smokeReport.ts";
const { join } = win32;

// `--smoke-test` (M35, B6): boot without any window and check what an install needs, in order.
// Every effect is injected (main.ts supplies electron, the real fs, the real PowerShell hosts), so
// the order and every decision are tested here (tests/smoke.test.ts). Nothing is typed, clicked,
// sent or saved: the helpers only start and say READY, the user's database is opened READ-ONLY,
// and no value of any key is read into the report — only how many are saved.

export interface SmokeDeps {
  appPath: string;
  // M45e: what "Add to your browser" puts in place (BrowserSetup.ts `comesWith`).
  forBrowsers: { extension: string; bridge: string };
  exists(path: string): boolean;
  size(path: string): number | null;
  readText(path: string): string | null;
  // A NEW database in a temporary folder: created, written, read back, closed, deleted.
  tryDatabase(): void;
  keyStorage(): Promise<{ available: boolean; roundTrip: boolean }>;
  // The configuration the app would run with: saved settings (database opened READ-ONLY) resolved
  // with .env from source. `saved` false: no database yet (a first run).
  readSettings(): Promise<SettingsRead>;
  runBinary(exe: string, args: string[], timeoutMs: number): BinaryRun;
  // Start the PowerShell helper, wait for it to answer, stop it. Resolves when it answered.
  startTypingHelper(): Promise<void>;
  startWindowReader(): Promise<void>;
  policyProbe(): Promise<string | null>;
}

// The files a build must carry (electron-vite's output and the two data files beside it).
export const APP_FILES: readonly string[] = [
  "out/main/main.js",
  "out/preload/preload.js",
  "out/preload/settings.js",
  "out/preload/pill.js",
  "out/renderer/index.html",
  "out/renderer/settings.html",
  "out/renderer/overlay.html",
  "out/renderer/pill.html",
  "connectors.json",
  "llm-prices.json",
];

const EXTENSION_FILES = ["manifest.json", "background.js", "agent.js"];

export interface SettingsRead {
  config: Config;
  unreadable: string[];
  saved: boolean;
}

const HELPER_TIMEOUT_MS = 15_000;
const present = (value: string | undefined): value is string => value !== undefined && value.trim() !== "";

async function step(name: string, run: () => Promise<SmokeCheck> | SmokeCheck): Promise<SmokeCheck> {
  try {
    return await run();
  } catch (error) {
    // The cause, never the message (an error can quote what it was given).
    return { name, status: "fail", detail: `the check itself failed (${describeFailure(error)}).` };
  }
}

function appFiles(deps: SmokeDeps): SmokeCheck {
  const missing = APP_FILES.filter((file) => !deps.exists(join(deps.appPath, ...file.split("/"))));
  if (missing.length > 0) return { name: "App files", status: "fail", detail: `missing: ${missing.join(", ")}. Reinstall.` };
  const { extension, bridge } = deps.forBrowsers;
  if (![bridge, ...EXTENSION_FILES.map((file) => join(extension, file))].every((file) => (deps.size(file) ?? 0) > 0)) {
    return { name: "App files", status: "fail", detail: "the files for your browsers are missing. Reinstall." };
  }
  const connectors = parseConnectorsConfig(deps.readText(join(deps.appPath, "connectors.json")));
  const prices = parsePriceTable(deps.readText(join(deps.appPath, "llm-prices.json")));
  const problems = [...connectors.notes.filter((note) => /not valid JSON|no "connectors"/.test(note)), ...prices.problems];
  if (problems.length > 0) return { name: "App files", status: "fail", detail: `${problems.join("; ")}. Reinstall.` };
  return { name: "App files", status: "pass", detail: `all ${APP_FILES.length} present; connectors.json and llm-prices.json read.` };
}

function database(deps: SmokeDeps): SmokeCheck {
  deps.tryDatabase();
  return { name: "Database", status: "pass", detail: "a new database was created, written, read back and removed." };
}

async function keys(deps: SmokeDeps): Promise<SmokeCheck> {
  const { available, roundTrip } = await deps.keyStorage();
  if (!available) {
    return { name: "Key storage", status: "fail", detail: "Windows' protected storage isn't available to this app, so it will not save any key." };
  }
  if (!roundTrip) return { name: "Key storage", status: "fail", detail: "a test value did not come back the same after encrypting it." };
  return { name: "Key storage", status: "pass", detail: "encrypting and decrypting a test value works." };
}

function settings(read: SettingsRead): SmokeCheck {
  if (!read.saved) return { name: "Settings", status: "pass", detail: "no settings saved yet (a first run)." };
  const saved = SECRET_KEYS.filter((key) => present(read.config[key])).length;
  const openai = present(read.config["OPENAI_API_KEY"]) ? "the OpenAI key is set" : "no OpenAI key yet: Settings will ask for one";
  if (read.unreadable.length > 0) {
    return {
      name: "Settings",
      status: "warn",
      detail: `loaded; ${saved} key${saved === 1 ? "" : "s"} usable, ${read.unreadable.length} saved on another PC or user that can't be read here (${read.unreadable.join(", ")}): enter them again. ${openai}.`,
    };
  }
  return { name: "Settings", status: "pass", detail: `loaded; ${saved} key${saved === 1 ? "" : "s"} saved; ${openai}.` };
}

// whisper-cli / Piper: configured? there? starts? its model there? Not configured is a WARNING, not
// a failure — typing works without it, and B7's first-run download fills it in.
function helperBinary(
  deps: SmokeDeps,
  name: string,
  offMeans: string,
  exe: string | undefined,
  model: string | undefined,
  modelFiles: (model: string) => string[],
): SmokeCheck {
  if (!present(exe) || !present(model)) return { name, status: "warn", detail: `not installed: ${offMeans}.` };
  if (!deps.exists(exe)) return { name, status: "fail", detail: "the program file it is set to is not there." };
  const missing = modelFiles(model).filter((file) => (deps.size(file) ?? 0) === 0);
  if (missing.length > 0) {
    return { name, status: "fail", detail: `its model file${missing.length === 1 ? " is" : "s are"} missing or empty: ${missing.map((file) => win32.basename(file)).join(", ")}.` };
  }
  const judged = judgeBinary(deps.runBinary(exe, ["--help"], HELPER_TIMEOUT_MS));
  return { name, status: judged.status, detail: judged.status === "pass" ? "the program starts and its model is there." : judged.detail };
}

async function helper(name: string, start: () => Promise<void>): Promise<SmokeCheck> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { code: "TIMEOUT" })), HELPER_TIMEOUT_MS);
  });
  try {
    await Promise.race([start(), late]);
    return { name, status: "pass", detail: "PowerShell started it and it answered." };
  } catch (error) {
    return {
      name,
      status: "fail",
      detail: `PowerShell could not start it (${describeFailure(error)}). See Policies below for what may be blocking it.`,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export async function runSmoke(deps: SmokeDeps): Promise<SmokeCheck[]> {
  const checks: SmokeCheck[] = [];
  checks.push(await step("App files", () => appFiles(deps)));
  checks.push(await step("Database", () => database(deps)));
  checks.push(await step("Key storage", () => keys(deps)));
  let read: SettingsRead | null = null;
  checks.push(
    await step("Settings", async () => {
      read = await deps.readSettings();
      return settings(read);
    }),
  );
  const config: Config = (read as SettingsRead | null)?.config ?? {};
  checks.push(
    await step("Speech recognition (whisper)", () =>
      helperBinary(deps, "Speech recognition (whisper)", "voice input and dictation are off; typing works", config["WHISPER_EXE_PATH"], config["WHISPER_MODEL_PATH"], (m) => [m]),
    ),
  );
  checks.push(
    await step("Spoken replies (Piper)", () =>
      helperBinary(deps, "Spoken replies (Piper)", "replies are shown, not spoken", config["PIPER_EXE_PATH"], config["PIPER_MODEL_PATH"], (m) => [m, `${m}.json`]),
    ),
  );
  checks.push(await helper("PowerShell typing helper", () => deps.startTypingHelper()));
  checks.push(await helper("PowerShell window reader", () => deps.startWindowReader()));
  checks.push(await step("Policies", async () => policyCheck(assessPolicies(await deps.policyProbe()))));
  return checks;
}
