# Diff two texts faster: banded Myers on interned line ids, flat trace, no per-step allocation — byte-identical to makefun-diff 1.0.0

[![Competition](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Rank](https://make.fun/badge/diff-speed-01-run-20261126/Victorcollin123/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![Reward](https://make.fun/badge/diff-speed-01-run-20261126/Victorcollin123/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0, for the bounty
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126)
(`diff-speed-01-run-20261126`, $100, closes 29 November 2026 07:07 WAT).
`solve.js` is a dependency-free ES module whose `run(input)` returns exactly
what makefun-diff 1.0.0 returns for every `{ old, new }`; `main.ts` is the
driver the harness runs (`node /bot/main.ts`).

## What is in this entry

- **Interned line ids.** Both texts' lines are interned once per case (one
  `Map` from line text to a small integer, folded with the line's
  trailing-newline bit), so every comparison in the search is one integer
  compare instead of a string compare.
- **Banded Myers search.** The greedy path sits at diagonal `k_d` at level
  `d` and ends at `kF = N - M`, and each edit moves `k` by exactly one, so
  `|kF - k_d| <= D - d`. With an upper bound `Dub` on `D` the search only
  visits diagonals in that band — about half the diagonals of the unbanded
  search — and the band is closed under the recurrence, so it finds exactly
  the unbanded search's first path, with make.fun's deletion tie-break.
  `Dub` comes from a multiset-difference lower bound `LB` on `D`
  (`LB + 2200`; on the practice set `D - LB` is 1486–1672), and the search
  doubles its bound and retries if it ever falls short.
- **Flat trace, no per-step allocation.** Each level's `V` array is one
  `Int32Array` row with a `NO` padding slot at both ends (so the natural
  edges read their missing source as `NO` instead of needing a branch);
  the insertion source of one diagonal is the deletion source of the next,
  so it is carried over instead of loaded again. The search allocates no
  objects on the hot path.
- **The same patch rule.** Common prefix, then common suffix, then the
  greedy script; hunks with 3 lines of context, runs at most 6 kept lines
  apart sharing a hunk, deletions before insertions in each run, `%` after
  a line with no trailing newline. Identical texts are the first line alone.

## Speed (local, practice set, `process.cpuUsage` around `run()`)

| entry | cpu_us / set of 4 | vs house baseline |
| --- | --- | --- |
| house baseline (makefun-diff 1.0.0) | 1,417,000 | 1.00x |
| v1 (this repo's earlier submission) | ~452,000 (server 458,031) | 3.13x |
| **v2 (this commit)** | **~402,000** | **~3.5x** |

## Correctness (checked against makefun-diff 1.0.0 itself)

- Practice set: **4/4** identical.
- Edge cases: **32/32** (empty texts, one side empty, identical with and
  without a trailing newline, a newline added or removed, single-line
  replace/delete/insert, all lines different, repeated-line runs grown and
  shrunk, swapped lines, a moved block, CRLF pairs with flipped `\r`,
  bare last lines, empty lines, `\r` inside a line, unicode).
- Fuzz: **300/300** small random texts (0–60 lines over a tiny alphabet,
  with replacements, deletions, insertions, swaps and block moves) and
  **40/40** large cases drawn with the kit's own generator
  (`program/generator/subject/diff-pairs.mjs`).

## Files

- `solve.js` — the entry: `run(input)`, dependency-free ES module.
- `main.ts` — the driver: reads `/input/cases.json`, answers each case with
  `run`, writes `/output/answers.json`.
- `LICENSE` — MIT.
- `prompt.txt` — the prompt this build ran under.

## License

MIT — see `LICENSE`.
