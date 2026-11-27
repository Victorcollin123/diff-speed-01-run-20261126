// diff-speed: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly the answer makefun-diff 1.0.0 returns for the
// same input: make.fun's own patch of { old, new }, two texts, as one string.
// The rule, from the competition's kit (the house baseline's index.js states
// it in its header):
//   - Lines: a text is cut after every "\n" (the only separator; "\r" is part
//     of its line); a last line with no "\n" is a line too. Two lines are
//     equal only when they are the same code units, newline or its absence
//     included.
//   - The edit script: the common prefix of lines is kept, then the common
//     suffix of the lines left; between them, Myers's greedy search from the
//     first lines, which keeps on each diagonal the path reaching furthest
//     into the old text and, when a deletion and an insertion reach the same
//     point, the deletion's (jsdiff takes the insertion's), never moves past
//     either text's end, prunes no edge diagonal, and follows every run of
//     lines equal in both as far as it goes; the first path to reach both
//     ends is the script.
//   - The patch: "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I",
//     then per hunk "@ os ol ns nl" and one line per line it covers
//     ("=" kept, "-" deleted, "+" inserted); each run of changes lists its
//     deletions before its insertions and shows up to 3 kept lines before
//     and after it; two runs at most 6 kept lines apart share a hunk. A line
//     that ends its text with no newline is written with one and followed by
//     a line "%". Identical texts are the first line alone.
//
// How this entry is faster than the house baseline (which walks jsdiff's
// linked-list paths, one object per component per step, and compares line
// strings character by character in every snake):
//   1. Lines are interned to small integer ids once per case (a Map from
//      line content plus its newline flag), so every comparison in the
//      search is one integer compare instead of a string scan. Equal lines
//      in a snake are the common case, and a string compare of two equal
//      lines must scan the whole line.
//   2. The search keeps its frontier in one flat Int32Array "trace": row d
//      starts at index d*d and holds the furthest old-line count reached on
//      each diagonal k in [-d, d]. No object is allocated anywhere in the
//      hot loop; the edit script is recovered afterwards by walking the
//      trace backwards, re-deriving each step's move from the same
//      deletion-preferred rule, so the script is the reference's script.
//   3. Prefix/suffix trimming and the patch rendering work on the integer
//      ids and on the split parts directly, with no copies of the line
//      arrays and no per-line string building until the output is joined.
//
// Nothing is cached from one case to the next: every run() call builds its
// own map, ids and trace. The output is a pure function of the input, so
// two executions write byte-identical answers.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Split a text into lines: parts from split('\n'); line i < last ends in '\n'. */
function splitLines(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const count = last + (parts[last] !== '' ? 1 : 0);
  return { parts, last, count };
}

/**
 * Myers's greedy search over two id arrays, returning the edit script as a
 * flat [kind, count, kind, count, ...] array in order. The search is the
 * reference's: furthest into the old text wins on each diagonal, deletion
 * wins a tie, no move past either text's end, no edge-diagonal pruning.
 */
function myersRuns(a, n, b, m) {
  if (n === 0 && m === 0) return [];
  // The trace: one Int32Array per depth d, holding the furthest old-line
  // count reached on each diagonal k in [-d, d] at index k + d. A dead
  // diagonal holds DEAD (past either text's end, so no move can start from
  // it). Rows are kept whole so the script can be walked back afterwards;
  // each row is its own array, so nothing is ever copied to grow a buffer.
  const DEAD = 1000000000;
  const trace = [];
  // d = 0: the opening snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[x] === b[y]) { x++; y++; }
  const row0 = new Int32Array(1);
  row0[0] = x;
  trace.push(row0);
  if (x >= n && y >= m) return [];
  let D = -1;
  let K = 0;
  outer:
  for (let d = 1; d <= n + m; d++) {
    const Vp = trace[d - 1];
    const Vc = new Int32Array(2 * d + 1);
    // k = -d: only an insertion (from diagonal -d+1) can start here.
    {
      const vp1 = Vp[0];
      let xx = DEAD;
      if (vp1 - 1 + d < m) { // the new line to insert exists
        xx = vp1;
        let yy = xx + d;
        while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
        if (xx >= n && yy >= m) { D = d; K = -d; trace.push(Vc); break outer; }
      }
      Vc[0] = xx;
    }
    // Interior diagonals: both predecessors are in range.
    let pi = 0; // index of diagonal k - 1 in Vp
    for (let k = -d + 2, ci = 2; k <= d - 2; k += 2, pi += 2, ci += 2) {
      const vm1 = Vp[pi];
      const vp1 = Vp[pi + 2];
      const canDel = vm1 < n;
      const canIns = vp1 - 1 - k < m;
      if (!canDel && !canIns) { Vc[ci] = DEAD; continue; }
      // Furthest into the old text wins; deletion wins the tie.
      let xx;
      if (canDel && (!canIns || vm1 >= vp1 - 1)) xx = vm1 + 1;
      else xx = vp1;
      let yy = xx - k;
      while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
      Vc[ci] = xx;
      if (xx >= n && yy >= m) { D = d; K = k; trace.push(Vc); break outer; }
    }
    // k = d: only a deletion (from diagonal d-1) can start here.
    {
      const vm1 = Vp[2 * d - 2];
      let xx = DEAD;
      if (vm1 < n) { // the old line to delete exists
        xx = vm1 + 1;
        let yy = xx - d;
        while (xx < n && yy < m && a[xx] === b[yy]) { xx++; yy++; }
        if (xx >= n && yy >= m) { D = d; K = d; trace.push(Vc); break outer; }
      }
      Vc[2 * d] = xx;
    }
    trace.push(Vc);
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');
  // Walk the trace backwards, re-deriving each move from the same rule.
  const rev = []; // flat [kind, count, ...] in reverse order
  const push = (kind, count) => {
    if (count <= 0) return;
    const L = rev.length;
    if (L >= 2 && rev[L - 2] === kind) rev[L - 1] += count;
    else { rev.push(kind, count); }
  };
  let cx = n;
  let cy = m;
  let ck = K;
  for (let d = D; d >= 1; d--) {
    const Vp = trace[d - 1];
    const vm1 = ck - 1 >= -(d - 1) ? Vp[ck - 1 + d - 1] : DEAD;
    const vp1 = ck + 1 <= (d - 1) ? Vp[ck + 1 + d - 1] : DEAD;
    const canDel = vm1 < n;
    const canIns = vp1 - 1 - ck < m;
    if (canDel && (!canIns || vm1 >= vp1 - 1)) {
      const xm = vm1 + 1; // the deletion's landing point; the snake ran on to (cx, cy)
      push(KEEP, cx - xm);
      push(DEL, 1);
      cx = vm1;
      cy = vm1 - (ck - 1);
      ck = ck - 1;
    } else {
      const xm = vp1; // the insertion's landing point; the snake ran on to (cx, cy)
      push(KEEP, cx - xm);
      push(INS, 1);
      cx = vp1;
      cy = vp1 - (ck + 1);
      ck = ck + 1;
    }
  }
  push(KEEP, cx); // the opening snake
  const fwd = new Array(rev.length);
  for (let i = 0, j = rev.length - 2; i < rev.length; i += 2, j -= 2) {
    fwd[i] = rev[j];
    fwd[i + 1] = rev[j + 1];
  }
  return fwd;
}

/** make.fun's own patch of oldText into newText. */
function diffPatch(oldText, newText) {
  const A = splitLines(oldText);
  const B = splitLines(newText);
  const n = A.count;
  const m = B.count;
  // Intern lines to integer ids. Two maps keep the with-newline and
  // without-newline ids apart, since two lines are equal only with the
  // same newline-or-absence included; only a text's last line can lack one.
  const mapNL = new Map();
  const mapNoNL = new Map();
  let nextId = 0;
  const aIds = new Int32Array(n);
  const bIds = new Int32Array(m);
  for (let i = 0; i < n; i++) {
    const map = i < A.last ? mapNL : mapNoNL;
    const content = A.parts[i];
    let id = map.get(content);
    if (id === undefined) { id = nextId++; map.set(content, id); }
    aIds[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const map = i < B.last ? mapNL : mapNoNL;
    const content = B.parts[i];
    let id = map.get(content);
    if (id === undefined) { id = nextId++; map.set(content, id); }
    bIds[i] = id;
  }
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const mid = myersRuns(aIds.subarray(prefix, n - suffix), n - prefix - suffix, bIds.subarray(prefix, m - suffix), m - prefix - suffix);
  const runs = [];
  if (prefix > 0) runs.push(KEEP, prefix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const count = runs[i + 1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const emit = (op, parts, idx, last) => {
    // The line as the patch writes it: its op, the line, a newline, and "%"
    // on a line of its own when it had none. Pieces are pushed separately
    // so no per-line string is built before the final join.
    if (idx < last) out.push(op, parts[idx], '\n');
    else out.push(op, parts[idx], '\n%\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const lastC = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (lastC.o + lastC.dels));
    const oldEnd = lastC.o + lastC.dels + after;
    const newEnd = lastC.p + lastC.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) emit('=', A.parts, at, A.last);
      for (let i = 0; i < c.dels; i++) emit('-', A.parts, c.o + i, A.last);
      for (let i = 0; i < c.ins; i++) emit('+', B.parts, c.p + i, B.last);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) emit('=', A.parts, at, A.last);
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
