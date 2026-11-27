# Diff Two Texts Faster

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Gading123-alt/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Gading123-alt/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for make.fun's own **makefun-diff 1.0.0**, entered in
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126).

`run({ old, new })` returns exactly makefun-diff 1.0.0's patch for every
input — same lines, same edit script, same hunks — only faster.

## How it is faster

- Every distinct line string is interned once to an integer id (one shared
  `Map` for both texts), so the whole search compares small ints, never
  strings.
- The common prefix and suffix are trimmed on the id arrays before the
  search starts.
- Myers's greedy search runs on flat `Int32Array` traces — one array per
  depth, holding the furthest old position of each diagonal — with nothing
  allocated inside the hot loop.
- The backtrack walks the very trace the search wrote, so it rebuilds the
  exact script the search found, with the same deletion-preferred tie-break.
- The patch is formatted in a single pass and joined once.

No dependencies, no network, no I/O at runtime.

## How to run

```sh
node main.ts
```

`main.ts` reads the cases from `/input/cases.json` (or
`$MAKEFUN_INPUT_DIR`) and writes the answers to `/output/answers.json`
(or `$MAKEFUN_OUTPUT_DIR`), one answer per case, in order. Node 22 or
later.

## Files

- `solve.js` — the fast diff (`run`)
- `main.ts` — the harness driver
- `LICENSE` — MIT
