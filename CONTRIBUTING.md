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

`npm test` rebuilds the SQLite binary for Node first, so close the app if it is running from
source (`npm run dev`); the running app holds that file open.

To see the app as a new user would — a fresh data folder, no `.env` — without touching your own
settings, use the throwaway first-run command in `docs/M35-release-checklist.md` (`--data-dir` and
`--ignore-env`, which work only when running from source).

No test calls a real model. The opt-in evals in `tests/eval/` stay dry unless you set
`REAL_MODEL=1`, which spends your own API credits (spec.md §3d).

## Before you open a pull request

- `npm run typecheck` and `npm test` pass.
- New behaviour has a test, and you have seen that test fail at least once (break the rule,
  watch the test go red, put it back).
- Read `CLAUDE.md`'s "Testing discipline" section. Most of it was learned from a real bug.
