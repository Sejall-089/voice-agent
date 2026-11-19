// The decision behind vitest.config.ts's guard (M35), kept here so a test can reach it.
//
// Refuse ONLY a working directory that names the same folder as its real path with different
// letter case — `c:\Users\…` vs `C:\Users\…` — which is what made vitest load one module twice.
// Every other difference is a legitimate way to reach a folder and is left alone: a symlink or
// junction, or a `subst` drive (`S:\proj` for `C:\Users\…\proj`), resolve to a path that differs by
// more than case, and blocking them would refuse setups that never had the bug.
export function caseOnlyMismatch(cwd: string, real: string): boolean {
  return cwd !== real && cwd.toLowerCase() === real.toLowerCase();
}
