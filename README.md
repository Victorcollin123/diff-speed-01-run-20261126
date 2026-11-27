[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Victorcollin123/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Victorcollin123/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# Diff-Speed: a faster drop-in for makefun-diff 1.0.0

Entry for [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126) ($100, 10 × $10).

`solve.js` is a dependency-free ES module whose `run(input)` returns exactly
the answer makefun-diff 1.0.0 returns for the same `{ old, new }`: make.fun's
own patch, as one string. `main.ts` is the kit's harness driver: it reads
every case from `/input/cases.json`, answers each with `run`, and writes
`/output/answers.json`.

## Contents

- **Exact makefun-diff output** — common prefix, then common suffix, then
  Myers's greedy search with the reference's own tie-break (furthest into
  the old text wins; deletion wins a tie, where jsdiff takes the insertion),
  no move past either text's end, no edge-diagonal pruning, full snakes;
  the patch format (`makefun-diff/1` header, `@ os ol ns nl` hunks, `=` /
  `-` / `+` lines, 3 kept lines of context, hunks merged within 6 kept
  lines, `%` after a line with no trailing newline).
- **Interned line ids** — every line is mapped once per case to a small
  integer (separate maps for lines with and without a trailing newline, so
  two lines are equal only with the same newline-or-absence included), so
  every comparison in the search is one integer compare instead of a
  string scan.
- **Flat Int32Array Myers trace** — one typed array per depth, no object
  allocated anywhere in the hot loop; the edit script is recovered by
  walking the trace backwards, re-deriving each move from the same rule.
- **No per-line string building** — patch pieces are pushed separately and
  joined once; nothing is cached from one case to the next, so two
  executions write byte-identical answers.

## Verification

- Practice set: **4/4 answers identical** to the reference expected output
  and to a live run of makefun-diff 1.0.0.
- **26/26 edge cases** identical (empty texts, missing trailing newlines,
  `\r` lines, identical texts, pure insertions/deletions, repeated lines,
  reversed lines).
- **300/300 small randomized cases** and **40/40 large randomized cases**
  (500–3,500 lines, scattered delete/insert/replace clusters) identical to
  makefun-diff 1.0.0.
- Determinism: running the practice set twice gives byte-identical output.

## Speed (local, Node v24.22.1, this machine)

Practice set, CPU time per set (median of 10 runs, `process.cpuUsage`):

| | ms/set | µs/set |
|---|---:|---:|
| House baseline (makefun-diff 1.0.0) | 1,435 | 1,434,644 |
| This entry | 458 | 458,031 |

**3.13× faster than the house baseline.** Per case: 3.32×–3.81×.

## License

MIT. See [LICENSE](LICENSE).
