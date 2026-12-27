# Contributing

Thanks for looking. This is a small, one-person project, so issues and focused pull requests are
both welcome. Please open an issue before a large change.

## Running the tests

```
npm install
npm test
```

**Use `npm test`, or `node scripts/vitest.mjs run <file>` for a single file. Don't run a bare
`npx vitest`.** On Windows a terminal can start in `c:\…` while the folder's real spelling is
`C:\…`. Vitest started from the other spelling occasionally loads one module twice, and
`instanceof` checks then fail at random (about 1 run in 35 when this was found). The launcher
starts vitest in the real spelling. A bare `npx vitest` from a folder spelled with different
letter case stops with a message explaining this. Symlinks, junctions and `subst` drives are not
affected.

On Windows, Node before 24.16 sometimes crashes when it opens a network connection, and vitest then
says only "Worker exited unexpectedly", with tests missing from the count. On such a Node the
launcher runs the tests on the repo's own Electron instead, and prints a line saying so. If Electron
isn't downloaded yet it prints a warning: update Node, or run `npm run dev` once.

You can run the tests while the app is running from source. Close the app before `npm install`,
though: Windows won't replace files a running app has open.

To see the app as a new user would — a fresh data folder, no `.env` — without touching your own
settings, use the throwaway first-run command in `docs/M35-release-checklist.md` (`--data-dir` and
`--ignore-env`, which work only when running from source).

No test calls a real model. The opt-in evals in `tests/eval/` stay dry unless you set
`REAL_MODEL=1`, which spends your own API credits (spec.md §3d).

## Building the installer

```
npm run release
```

`scripts/release.mjs` does it in order and stops at the first failure:
1. typecheck;
2. `npm test`;
3. build;
4. the licence file;
5. electron-builder (NSIS, per-user, unsigned);
6. `dist\Voice-Agent-Setup-<version>.exe.sha256`, and `dist\RELEASE_NOTES.md` with the hash and the
   `Get-FileHash` line.

`--skip-tests` is for local
iteration only; it says so in its output, and a release is never made with it.

Check the result without installing it:
`dist\win-unpacked\Voice Agent.exe --smoke-test="$env:TEMP\smoke.txt"` should exit 0.

## Making a release

Only the maintainer does this ([docs/SIGNING.md](docs/SIGNING.md)).

1. Set `version` in `package.json` (for example `1.0.0-beta.2`), write what is new in `docs/releases/<version>.md` (it goes into the notes; without it nothing is built),
   commit both on `master` and push.
2. Tag that commit `v<version>` and push the tag.
3. `.github/workflows/release.yml` checks that the tag matches `package.json` and is on `master`, runs
   `npm run release` on GitHub's Windows, installs the result silently, runs `--smoke-test` on the installed
   copy, and leaves a **draft** release: the installer, its `.blockmap`, `.sha256` and `latest.yml`, with the notes as its text. A
   version with a `-` in it is marked as a pre-release.
4. Read the draft and press **Publish**. Installed copies find it within a day. Don't leave it long: from the tag until then, every installed copy's look for updates fails.

Running the workflow by hand (**Run workflow** on the Actions tab) builds and checks everything and publishes
nothing: a rehearsal.

## Before you open a pull request

- `npm run typecheck` and `npm test` pass.
- New behaviour has a test, and you have seen that test fail at least once (break the rule,
  watch the test go red, put it back).
- Read `CLAUDE.md`'s "Testing discipline" section. Most of it was learned from a real bug.
