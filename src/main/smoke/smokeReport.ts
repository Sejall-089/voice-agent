import { exportLine } from "../../core/logRedact.ts";

// `--smoke-test` (M35, B6): the decisions — what each measured outcome means, how the report reads,
// and the exit code. Pure, so tests/smoke.test.ts covers every branch with the SHAPES MEASURED on
// this machine (2026-11-20), not with guesses:
//   * `whisper-cli --help` exits 0 (help on stderr, ~120 ms); `piper --help` exits 0 (~900 ms);
//   * a copy of whisper-cli.exe with none of its DLLs beside it exits 3221225781 = 0xC0000135
//     (STATUS_DLL_NOT_FOUND) with no output — the same failure a missing Visual C++ runtime causes;
//   * a missing exe gives no exit code and `error.code` ENOENT;
//   * the policy probe below, as a normal user, prints one JSON object in ~2 s.

export type SmokeStatus = "pass" | "warn" | "fail";

export interface SmokeCheck {
  name: string;
  status: SmokeStatus;
  detail: string;
  // Policy findings, each named (only on the Policies check).
  findings?: PolicyFinding[];
}

export interface PolicyFinding {
  name: string;
  // true: this can stop the app working; false: worth knowing.
  risk: boolean;
  detail: string;
}

// `--smoke-test` (report to the default file) or `--smoke-test=<file>`. Unlike --data-dir this
// works in the installed app too: it is how an install is checked.
export function parseSmokeArg(argv: readonly string[]): { resultPath: string | null } | null {
  for (const arg of argv) {
    if (arg === "--smoke-test") return { resultPath: null };
    if (arg.startsWith("--smoke-test=")) {
      const path = arg.slice("--smoke-test=".length).replace(/^"|"$/g, "").trim();
      return { resultPath: path === "" ? null : path };
    }
  }
  return null;
}

// What running a helper binary with `--help` produced.
export interface BinaryRun {
  status: number | null;
  errorCode: string | null;
  timedOut: boolean;
}

const STATUS_DLL_NOT_FOUND = 0xc0000135; // measured: 3221225781
const STATUS_INVALID_IMAGE_FORMAT = 0xc000007b;

export const VC_RUNTIME_MISSING =
  "it can't start because a DLL it needs is missing. Most often that is the Microsoft Visual C++ Redistributable (x64): install it from Microsoft, then run this check again.";

export function judgeBinary(run: BinaryRun): { status: SmokeStatus; detail: string } {
  if (run.timedOut) return { status: "fail", detail: "it started but did not answer within 15 seconds." };
  if (run.errorCode === "ENOENT") return { status: "fail", detail: "the program file is not there." };
  if (run.errorCode !== null) {
    return {
      status: "fail",
      detail: `Windows refused to start it (${run.errorCode}). Antivirus or an application-control policy may be blocking it; see Policies below.`,
    };
  }
  if (run.status === 0) return { status: "pass", detail: "starts." };
  const code = run.status === null ? null : run.status >>> 0;
  if (code === STATUS_DLL_NOT_FOUND) return { status: "fail", detail: VC_RUNTIME_MISSING };
  if (code === STATUS_INVALID_IMAGE_FORMAT) {
    return { status: "fail", detail: "Windows says it is not a valid program for this PC (0xC000007B): a file is damaged or of the wrong kind. Reinstall." };
  }
  return { status: "fail", detail: `it exited with code ${code === null ? "unknown" : `0x${code.toString(16).toUpperCase()}`}.` };
}

// The read-only policy probe. One JSON object; nothing is changed, nothing needs administrator.
export const POLICY_PROBE = String.raw`
$ErrorActionPreference = 'SilentlyContinue'
$out = [ordered]@{}
$out.languageMode = "$($ExecutionContext.SessionState.LanguageMode)"
$out.executionPolicy = @(Get-ExecutionPolicy -List | ForEach-Object { [ordered]@{ scope = "$($_.Scope)"; policy = "$($_.ExecutionPolicy)" } })
$srp = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\SrpV2'
$out.appLocker = @(foreach ($c in 'Exe','Script','Dll','Msi','Appx') { $k = Join-Path $srp $c; if (Test-Path $k) { [ordered]@{ collection = $c; enforcement = (Get-ItemProperty $k).EnforcementMode; rules = @(Get-ChildItem $k).Count } } })
$sac = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\CI\Policy'
$out.smartAppControl = $sac.VerifiedAndReputablePolicyState
$mp = Get-MpComputerStatus
$out.defender = if ($mp) { [ordered]@{ realTime = $mp.RealTimeProtectionEnabled; antivirus = $mp.AntivirusEnabled } } else { $null }
$pref = Get-MpPreference
$out.asr = @()
if ($pref -and $pref.AttackSurfaceReductionRules_Ids) { for ($i = 0; $i -lt $pref.AttackSurfaceReductionRules_Ids.Count; $i++) { $out.asr += [ordered]@{ id = "$($pref.AttackSurfaceReductionRules_Ids[$i])"; action = "$($pref.AttackSurfaceReductionRules_Actions[$i])" } } }
$out.asrReadable = [bool]$pref
$out.addType = try { Add-Type -TypeDefinition 'public static class VaSmokeProbe { public static int One() { return 1; } }' -ErrorAction Stop; [VaSmokeProbe]::One() } catch { "FAILED: $($_.Exception.GetType().Name)" }
$out | ConvertTo-Json -Depth 4 -Compress
`;

// Attack Surface Reduction rules that can stop THIS app: its unsigned helpers, or its scripts.
const ASR_RULES: Readonly<Record<string, string>> = {
  "01443614-cd74-433a-b99e-2ecdc07bfc25":
    "Block executable files from running unless they meet a prevalence, age, or trusted list criterion",
  "5beb7efe-fd9a-4556-801d-275e5ffc04cc": "Block execution of potentially obfuscated scripts",
  "d3e037e1-3eb8-44c8-a917-57927947596d": "Block JavaScript or VBScript from launching downloaded executable content",
};
const ASR_ACTION: Readonly<Record<string, string>> = { "1": "block", "2": "audit", "6": "warn" };

const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);
const rec = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {});

// Each policy that can stop the app, BY NAME. `text` is the probe's stdout; null when it did not run.
export function assessPolicies(text: string | null): PolicyFinding[] {
  if (text === null || text.trim() === "") {
    return [{ name: "Policies", risk: true, detail: "The policy check could not run, so PowerShell itself may be blocked on this PC." }];
  }
  let probe: Record<string, unknown>;
  try {
    probe = rec(JSON.parse(text));
  } catch {
    return [{ name: "Policies", risk: true, detail: "The policy check returned something unreadable." }];
  }
  const findings: PolicyFinding[] = [];

  const mode = String(probe["languageMode"] ?? "");
  if (mode !== "FullLanguage") {
    findings.push({
      name: "PowerShell Constrained Language Mode",
      risk: true,
      detail: `PowerShell runs in ${mode || "a restricted mode"} here — usually AppLocker or Windows Defender Application Control enforcing script rules. The app's helpers compile a little C# with Add-Type, which that mode forbids, so typing and pointing will not work.`,
    });
  }
  const addType = probe["addType"];
  if (addType !== 1 && mode === "FullLanguage") {
    findings.push({
      name: "PowerShell Add-Type",
      risk: true,
      detail: `PowerShell could not compile the helpers' C# (${typeof addType === "string" ? addType : "no answer"}). Typing and pointing will not work.`,
    });
  }

  for (const entry of asArray(probe["executionPolicy"])) {
    const { scope, policy } = rec(entry);
    if ((scope === "MachinePolicy" || scope === "UserPolicy") && (policy === "Restricted" || policy === "AllSigned")) {
      findings.push({
        name: "PowerShell execution policy (Group Policy)",
        risk: true,
        detail: `${String(scope)} sets PowerShell's execution policy to ${String(policy)}. Group Policy overrides the app's "-ExecutionPolicy Bypass", and its helper scripts are not signed, so they will be refused.`,
      });
    }
  }

  const enforced = asArray(probe["appLocker"])
    .map(rec)
    .filter((entry) => Number(entry["enforcement"]) === 1)
    .map((entry) => String(entry["collection"]));
  if (enforced.length > 0) {
    findings.push({
      name: "AppLocker",
      risk: true,
      detail: `AppLocker is enforcing rules for: ${enforced.join(", ")}. Programs in your user folders (whisper-cli, Piper) and scripts in %TEMP% (the app's PowerShell helpers) may be blocked.`,
    });
  }

  const sac = Number(probe["smartAppControl"]);
  if (sac === 1) {
    findings.push({
      name: "Smart App Control",
      risk: true,
      detail: "Smart App Control is on. Windows may block unsigned programs — this app's installer, whisper-cli and Piper are not code-signed in the beta.",
    });
  } else if (sac === 2) {
    findings.push({ name: "Smart App Control", risk: false, detail: "Smart App Control is in evaluation mode; Windows may turn it on later, and then block unsigned programs." });
  }

  for (const entry of asArray(probe["asr"]).map(rec)) {
    const id = String(entry["id"] ?? "").toLowerCase();
    const action = ASR_ACTION[String(entry["action"] ?? "")];
    const rule = ASR_RULES[id];
    if (rule !== undefined && (action === "block" || action === "warn")) {
      findings.push({
        name: `Microsoft Defender attack surface reduction: "${rule}"`,
        risk: true,
        detail: `This rule is set to ${action}. It can stop the app's unsigned helpers or its scripts.`,
      });
    }
  }
  const defender = rec(probe["defender"]);
  if (defender["realTime"] === true) {
    findings.push({
      name: "Microsoft Defender real-time protection",
      risk: false,
      detail: "On. If Defender quarantines a helper, the checks above that start it fail.",
    });
  }
  if (probe["asrReadable"] === false) {
    findings.push({ name: "Microsoft Defender settings", risk: false, detail: "Could not be read without administrator rights." });
  }
  return findings;
}

export function policyCheck(findings: readonly PolicyFinding[]): SmokeCheck {
  const risks = findings.filter((finding) => finding.risk);
  return {
    name: "Policies",
    status: risks.length > 0 ? "warn" : "pass",
    detail: risks.length > 0 ? `${risks.length} that can stop the app: ${risks.map((finding) => finding.name).join("; ")}.` : "nothing found that blocks the app.",
    findings: [...findings],
  };
}

// 0: nothing failed (warnings allowed). 1: a check failed. 2 is the runner itself crashing (main).
export function exitCodeFor(checks: readonly SmokeCheck[]): 0 | 1 {
  return checks.some((check) => check.status === "fail") ? 1 : 0;
}

// The report — written to a file (an installed app has no console) and printed. Every line goes
// through the export masks (core/logRedact.ts): no key, email address or user folder in it, so it
// can be attached to a bug report as it is.
export function formatReport(
  checks: readonly SmokeCheck[],
  meta: Readonly<Record<string, string>>,
): string {
  const failed = checks.filter((check) => check.status === "fail").length;
  const warned = checks.filter((check) => check.status === "warn").length;
  const verdict = failed > 0 ? `FAILED (${failed} failed${warned > 0 ? `, ${warned} warnings` : ""})` : `PASSED${warned > 0 ? ` (${warned} warnings)` : ""}`;
  const lines = [`Voice Agent smoke test: ${verdict}`];
  for (const [name, value] of Object.entries(meta)) lines.push(`${name}: ${value}`);
  lines.push("");
  for (const check of checks) {
    lines.push(`${check.status.toUpperCase().padEnd(4)}  ${check.name}: ${check.detail}`);
    for (const finding of check.findings ?? []) {
      lines.push(`        ${finding.risk ? "RISK" : "note"}  ${finding.name}: ${finding.detail}`);
    }
  }
  lines.push("", `Exit code: ${exitCodeFor(checks)}`);
  return `${lines.map((line) => exportLine(line, { includeContent: true })).join("\r\n")}\r\n`;
}
