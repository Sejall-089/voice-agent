import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RENDERER_CSP, injectCsp } from "../src/main/csp.ts";

// M35. The renderer policy, and the build step that puts it on every page. Whether a real
// Chromium ENFORCES it on the built pages, and whether anything the app loads is refused, is
// measured by scripts/csp-recon.cjs — a string test cannot say that.

const directives = new Map(
  RENDERER_CSP.split(";").map((part) => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name!, sources] as const;
  }),
);

describe("the renderer CSP", () => {
  it("defaults to nothing, so an unlisted kind of resource is refused", () => {
    expect(directives.get("default-src")).toEqual(["'none'"]);
  });

  it("runs only the app's own scripts: no inline, no eval, no remote origin", () => {
    expect(directives.get("script-src")).toEqual(["'self'"]);
  });

  it("names no remote origin anywhere", () => {
    for (const [name, sources] of directives) {
      for (const source of sources) {
        expect(`${name} ${source}`).not.toMatch(/https?:|wss?:|\*/);
      }
    }
  });

  // Spoken replies are played from a Blob URL (src/renderer/audio/player.ts), the chime from a
  // bundled file. Dropping `blob:` silenced every spoken reply — caught first by
  // scripts/csp-recon.cjs (M35 mutation), pinned here so the unit suite notices too.
  it("lets the app play its own audio: bundled files and Blob URLs", () => {
    expect(directives.get("media-src")).toEqual(["'self'", "blob:"]);
    const player = readFileSync(new URL("../src/renderer/audio/player.ts", import.meta.url), "utf8");
    expect(player).toContain("URL.createObjectURL(");
  });

  it("never allows eval or a frame", () => {
    expect(RENDERER_CSP).not.toContain("unsafe-eval");
    expect(RENDERER_CSP).not.toContain("frame-src");
    expect(directives.get("object-src")).toEqual(["'none'"]);
  });
});

describe("injectCsp", () => {
  const page = '<!doctype html>\n<html>\n  <head>\n    <meta charset="utf-8" />\n  </head>\n  <body></body>\n</html>';

  it("puts exactly one policy first in <head>", () => {
    const out = injectCsp(page);
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf('charset="utf-8"'));
    expect(out).toContain(`content="${RENDERER_CSP}"`);
  });

  it("refuses a page with no <head> rather than shipping it without a policy", () => {
    expect(() => injectCsp("<html><body></body></html>")).toThrow(/no <head>/);
  });

  it("refuses a page that already declares one", () => {
    expect(() => injectCsp(injectCsp(page))).toThrow(/already declares/);
  });

  // The source pages: each has a <head> to inject into, and none keeps an inline script that
  // `script-src 'self'` would refuse (overlay.html's moved to overlay/marker.ts in M35).
  for (const name of ["index.html", "pill.html", "overlay.html", "settings.html"]) {
    it(`${name} has a <head> and no inline script`, () => {
      const html = readFileSync(new URL(`../src/renderer/${name}`, import.meta.url), "utf8");
      expect(() => injectCsp(html)).not.toThrow();
      const scripts = html.match(/<script\b[^>]*>/g) ?? [];
      expect(scripts.length).toBeGreaterThan(0);
      for (const tag of scripts) expect(tag).toMatch(/\bsrc=/);
    });
  }
});
