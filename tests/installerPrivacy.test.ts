import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error — a plain .mjs script with no type declarations; its shape is pinned below.
import { POLICY_URL, privacyText } from "../scripts/installer-privacy.mjs";
import { INSTALL_OFF_FILE } from "../src/main/recovery/CrashStore.ts";

// M42 (for SignPath): the installer shows PRIVACY.md (build/privacy.txt) and offers a "Send crash reports" box,
// which writes INSTALL_OFF_FILE when unticked (build/installer.nsh). The page itself and the file it writes on a
// real PC are scripts/installer-privacy-recon.mjs and her look (docs/M42-live-checklist.md R7).

const toText = privacyText as (markdown: string) => string;
const root = join(import.meta.dirname, "..");
const privacyMd = readFileSync(join(root, "PRIVACY.md"), "utf8");
const nsh = readFileSync(join(root, "build", "installer.nsh"), "utf8");
const lf = (text: string): string => text.replace(/\r\n/g, "\n");

describe("the installer's privacy text", () => {
  const text = toText(privacyMd);

  it("has every section of PRIVACY.md, in order", () => {
    const headings = [...privacyMd.matchAll(/^##\s+(.*)$/gm)].map((m) => m[1]!.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").toUpperCase());
    expect(headings.length).toBeGreaterThan(5);
    let from = 0;
    for (const heading of headings) {
      const at = text.indexOf(`\r\n${heading}\r\n`, from);
      expect(at, heading).toBeGreaterThan(from - 1);
      from = at + 1;
    }
  });

  it("keeps the crash-report facts a person decides on: where it goes, and how to turn it off", () => {
    expect(text).toContain("Sentry (https://sentry.io)");
    expect(text).toContain("on by default");
    expect(text).toContain("/CRASHREPORTS=0");
  });

  it("is plain ASCII with Windows line ends, no Markdown marks, and says where the current one is", () => {
    expect([...text].every((ch) => ch.charCodeAt(0) < 128)).toBe(true);
    expect(text.replace(/\r\n/g, "")).not.toMatch(/\n|\r/);
    expect(text).not.toMatch(/\*\*|`|\]\(/);
    expect(text).toContain(POLICY_URL);
  });

  it("a paragraph is one line however PRIVACY.md wraps it; a list item too", () => {
    const sample = toText("# T\n\n## Part\n\nOne paragraph\nwrapped here.\n\n- an item\n  carried on\n- **two** and [a](#x) and [b](https://b.example)\n");
    expect(sample).toContain("\r\nPART\r\n\r\nOne paragraph wrapped here.\r\n\r\n- an item carried on\r\n- two and a and b (https://b.example)\r\n");
  });

  it("refuses a character it has no plain form for, rather than show it garbled", () => {
    expect(() => toText("# T\n\nA snowman ☃.\n")).toThrow(/U\+2603/);
  });

  it("the copy built into the installer is current (run `node scripts/installer-privacy.mjs` after changing PRIVACY.md)", () => {
    expect(lf(readFileSync(join(root, "build", "privacy.txt"), "utf8"))).toBe(lf(text));
  });
});

describe("the installer script", () => {
  it("writes the very file the app reads", () => {
    expect(nsh).toContain(`$APPDATA\\\${APP_PACKAGE_NAME}\\${INSTALL_OFF_FILE}`);
  });

  it("writes it only when unticked or /CRASHREPORTS=0, and never on an update", () => {
    const install = /!macro customInstall\r?\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? "";
    expect(install).toMatch(/\$\{ifNot\} \$\{isUpdated\}\s+\$\{andIf\} \$crashReportsOff == "1"/);
    expect(install).toContain(INSTALL_OFF_FILE);
    expect(nsh).toMatch(/\$\{GetOptions\} \$crashReportsArgs "\/CRASHREPORTS=" \$crashReportsOpt/);
  });

  it("shows the box ticked unless /CRASHREPORTS=0 said otherwise, skips it on an update, and shows privacy.txt", () => {
    const show = /Function crashReportsShow\r?\n([\s\S]*?)FunctionEnd/.exec(nsh)?.[1] ?? "";
    expect(show).toMatch(/\$\{if\} \$\{isUpdated\}\s+Abort/);
    expect(show).toMatch(/\$\{if\} \$crashReportsOff == "1"\s+\$\{NSD_Uncheck\}[\s\S]*\$\{else\}\s+\$\{NSD_Check\}/);
    expect(nsh).toContain('!insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\\privacy.txt"');
  });

  it("is the installer's alone: the uninstaller built from the same file skips it", () => {
    const start = nsh.indexOf("!ifndef BUILD_UNINSTALLER");
    expect(start).toBeGreaterThan(-1);
    for (const name of ["!macro customInit", "!macro licensePage", "!macro customPageAfterChangeDir", "!macro customInstall"]) {
      expect(nsh.indexOf(name), name).toBeGreaterThan(start);
    }
  });
});
