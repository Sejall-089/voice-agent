import type { FileSelection } from "../types.ts";

// M43c. Which selection is ONE readable file, decided here and not in the window reader's host, so a test can
// reach every rule (CLAUDE.md, M27: a rule inside a script string cannot be tested from node). The host only
// reports what it saw (EXPLORERSEL, src/main/uia/WindowsElements.ts): how many items were selected and, for
// one, whether the disk has it as a regular file, its attributes and its size.
//
// The rules, each from the recon (scripts/explorer-selection-recon.ps1, her runs, 2026-12-16):
//   - nothing selected → "nothing" (a focused item is not selected, and the host does not count it);
//   - more than one → "several";
//   - not a regular file ON DISK → "not-a-file". The shell's IsFolder is never asked: it called a zip a folder
//     (and the disk a file), and a file inside a zip is not on disk at all;
//   - a cloud-only OneDrive file → "cloud-only", before anything could fetch it: her online-only .xlsx carried
//     0x501620, which holds RecallOnDataAccess (0x400000) and Offline (0x1000), and reading its attributes
//     did not download it. RecallOnOpen (0x40000) is the older flag for the same thing.

export const CLOUD_ATTRIBUTES = 0x400000 | 0x40000 | 0x1000;

export interface SelectionFacts {
  how: "tab-top" | "single-tab" | "desktop" | "chosen";
  count: number;
  path: string;
  regularFile: boolean;
  attributes: number;
  bytes: number;
}

export function judgeSelection(facts: SelectionFacts): FileSelection {
  if (facts.count === 0) return { kind: "none", why: "nothing" };
  if (facts.count > 1) return { kind: "none", why: "several" };
  if (!facts.regularFile || facts.path === "") return { kind: "none", why: "not-a-file" };
  if ((facts.attributes & CLOUD_ATTRIBUTES) !== 0) return { kind: "none", why: "cloud-only" };
  return { kind: "file", path: facts.path, bytes: facts.bytes, how: facts.how };
}
