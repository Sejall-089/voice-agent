// The Content-Security-Policy every renderer page ships with (M35).
//
// All three windows (command bar, status pill, pointing overlay) load local files only, and this
// policy holds them to that: no remote origin can supply a script, a style, a frame or a
// connection, and nothing can be evaluated from a string. It is the second line behind
// contextIsolation and nodeIntegration:false — what makes "the renderer loads no remote
// content" a property the browser enforces rather than one the code merely happens to have.
//
// What each source is for, measured rather than assumed (`scripts/csp-recon.cjs` loads every
// built page under this policy in a real Electron and reports any violation):
//   script-src 'self'          the bundled modules. No inline script anywhere — overlay.html's
//                              marker script moved to overlay/marker.ts for exactly this.
//   style-src 'unsafe-inline'  pill.html and overlay.html keep their styles in a <style> block.
//                              Styles cannot run code; scripts are the half that matters.
//   media-src blob:            spoken replies are played from a Blob URL (renderer/audio/player.ts);
//                              'self' covers the needs-you chime, a bundled file.
//   img-src data:              reserved for small inlined images; there are none today.
//
// Injected at BUILD time only (electron.vite.config.ts). Vite's dev server injects an inline
// module script for React refresh, which `script-src 'self'` would block, and a dev-only page is
// never what a user runs.
export const RENDERER_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

const META = `<meta http-equiv="Content-Security-Policy" content="${RENDERER_CSP}" />`;

// Puts the policy first in <head>, so it governs everything the page loads after it. Throws on a
// page with no <head> or one that already has a policy: either means the page is not what this
// was written for, and a build that silently shipped a page without its policy is the failure
// this exists to prevent.
export function injectCsp(html: string): string {
  if (/http-equiv=["']Content-Security-Policy["']/i.test(html)) {
    throw new Error("page already declares a Content-Security-Policy");
  }
  const head = /<head[^>]*>/i.exec(html);
  if (head === null) throw new Error("page has no <head> to put a Content-Security-Policy in");
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}\n    ${META}${html.slice(at)}`;
}
