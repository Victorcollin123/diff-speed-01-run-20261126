// diff-speed-01 v2 — a fast drop-in for makefun-diff 1.0.0.
//
// The rule (from the competition): cut both texts into lines after every "\n"
// (a last line with no "\n" is a line too); keep the common prefix, then the
// common suffix of what is left; between them run Myers's greedy search with
// make.fun's tie-break — when a deletion and an insertion reach the same point
// the deletion wins, no move passes either text's end, no edge diagonal is
// pruned, and every run of lines equal in both is followed as far as it goes;
// the first path to reach both ends is the script. Then render the patch:
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", each hunk's
// "@ os ol ns nl" line and one line per line it covers ("=" kept, "-" deleted,
// "+" inserted), each change run's deletions before its insertions, up to 3
// kept lines before and after each run, runs at most 6 kept lines apart sharing
// a hunk, a line with no trailing newline written with one and followed by "%".
// Identical texts are the first line alone.
//
// Speed comes from three places:
//   1. Lines are interned once per case: a Map from line text to a small
//      integer, folded with the line's trailing-newline bit, so every
//      comparison in the search is one integer compare instead of a string
//      compare.
//   2. The search keeps every V array in one flat Int32Array (V_d lives at
//      trace[d*d + k + d]) and allocates nothing on the hot path — no path
//      objects, no component chains, no per-step allocation at all.
//   3. The patch is rendered straight from the runs, with no copies of the
//      texts and no per-line string building before the final join.
//
// Nothing is kept from one case to the next: the intern table, the trace and
// the runs are all built fresh inside run().

const NO = 1e9; // no path on this diagonal: fails both guards (NO + 1 < N and NO - k < M are false)
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  // --- tokenize + intern -------------------------------------------------
  // One Map for both texts, so a line shared by old and new gets one id.
  // The folded id is (base id << 1) | hasNewline: two lines are equal exactly
  // when their folded ids are equal (same code units, newline included).
  const map = new Map();
  const A = tokenize(input.old, map);
  const B = tokenize(input.new, map);
  const a = A.ids;
  const b = B.ids;
  const n = a.length;
  const m = b.length;

  // --- the common prefix, then the common suffix of what is left ---------
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  // --- the runs of the whole diff, as [kind, count] pairs in order -------
  const kinds = [];
  const counts = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = kinds.length - 1;
    if (last >= 0 && kinds[last] === kind) counts[last] += count;
    else {
      kinds.push(kind);
      counts.push(count);
    }
  };
  // A lower bound on the edit distance: the multiset difference of the two
  // texts' folded line ids. One edit changes it by at most one, so LB <= D.
  // D exceeds LB only by edits that leave the multiset alone (moved blocks,
  // swapped lines, a fresh line coinciding with a deleted one); on the
  // practice set D - LB is 1486..1672, so LB + 2200 bounds D with room, and
  // the search doubles its bound and retries if it ever falls short.
  const cnt = new Int32Array(2 * map.size + 2);
  for (let i = 0; i < n; i++) cnt[a[i]]++;
  for (let i = 0; i < m; i++) cnt[b[i]]--;
  let LB = 0;
  for (let i = 0; i < cnt.length; i++) {
    const v = cnt[i];
    if (v !== 0) LB += v < 0 ? -v : v;
  }
  const Dub = LB + 2200;

  if (prefix > 0) pushRun(KEEP, prefix);
  const a0 = prefix;
  const a1 = n - suffix;
  const b0 = prefix;
  const b1 = m - suffix;
  const N = a1 - a0;
  const M = b1 - b0;
  if (N === 0) {
    if (M > 0) pushRun(INSERT, M);
  } else if (M === 0) {
    pushRun(DELETE, N);
  } else {
    myers(a, b, a0, b0, N, M, pushRun, Dub);
  }
  if (suffix > 0) pushRun(KEEP, suffix);

  // --- the patch ----------------------------------------------------------
  return render(A, B, n, m, kinds, counts);
}

/** A text's lines as folded ids, with the split parts kept for rendering. */
function tokenize(text, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = parts[last] === '' ? last : parts.length;
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    let id = map.get(part);
    if (id === undefined) {
      id = map.size;
      map.set(part, id);
    }
    ids[i] = (id << 1) | (i < last ? 1 : 0);
  }
  return { ids, parts, n };
}

/**
 * The runs of the edit script of the middle (a[a0..a0+N) into b[b0..b0+M)),
 * pushed in order through pushRun. Positions are relative to the middle:
 * x the last old line consumed (-1 for none), y = x - k the last new line.
 *
 * The search is banded: the greedy path sits at diagonal k_d at level d and
 * ends at kF = N - M, and each edit moves k by exactly one, so
 * |kF - k_d| <= D - d <= Dub - d. Only diagonals in that band can lie on the
 * path, and the band is closed under the recurrence (a diagonal's sources are
 * the band's neighbours at the level below), so the banded search computes
 * exactly the unbanded search's V values on the band and finds the same
 * first path. The band halves the diagonals visited.
 *
 * Each row is stored with a NO padding slot at both ends, so the natural
 * edges (k = -d, k = d) read their missing source as NO instead of needing
 * a branch: a row's diagonal k lives at row[(k - lo) / 2 + 1].
 */
function myers(a, b, a0, b0, N, M, pushRun, Dub) {
  const av = a.subarray(a0, a0 + N);
  const bv = b.subarray(b0, b0 + M);
  const kF = N - M;

  let rows;
  let los;
  let D;
  for (;;) {
    const r = bandedSearch(av, bv, N, M, kF, Dub);
    if (r !== null) {
      rows = r.rows;
      los = r.los;
      D = r.D;
      break;
    }
    Dub = Dub * 2 + 1; // the bound was too small; the band widens and the search re-runs
  }

  // --- backtrack: rebuild the runs from the trace, last step first -------
  const rk = [];
  const rc = [];
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rk.length - 1;
    if (last >= 0 && rk[last] === kind) rc[last] += count;
    else {
      rk.push(kind);
      rc.push(count);
    }
  };
  let x = N - 1;
  let y = M - 1;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const prev = rows[d - 1];
    const prevLo = los[d - 1];
    let del;
    let px;
    if (k === -d) {
      del = false;
      px = prev[1]; // V_{d-1}[-(d-1)], the row's first diagonal
    } else if (k === d) {
      del = true;
      px = prev[prev.length - 2]; // V_{d-1}[d-1], the row's last diagonal
    } else {
      const sDel = prev[(k - 1 - prevLo) / 2 + 1]; // V_{d-1}[k-1]
      const sIns = prev[(k + 1 - prevLo) / 2 + 1]; // V_{d-1}[k+1]
      const canDel = sDel + 1 < N;
      const canIns = sIns - k < M;
      del = canDel && (!canIns || sDel + 1 >= sIns);
      px = del ? sDel : sIns;
    }
    if (del) {
      const py = px - (k - 1);
      pushRev(KEEP, x - (px + 1));
      pushRev(DELETE, 1);
      x = px;
      y = py;
    } else {
      const py = px - (k + 1);
      pushRev(KEEP, x - px);
      pushRev(INSERT, 1);
      x = px;
      y = py;
    }
  }
  pushRev(KEEP, x + 1); // the d = 0 snake, from (-1, -1) to (x, y)
  for (let i = rk.length - 1; i >= 0; i--) pushRun(rk[i], rc[i]);
}

/**
 * The banded forward search. Returns { rows, los, D } with rows[d] the V
 * values of level d and los[d] its smallest diagonal, or null when the bound
 * Dub is too small to reach both ends (the caller doubles Dub and retries).
 */
function bandedSearch(av, bv, N, M, kF, Dub) {
  const rows = [];
  const los = [];

  // The d = 0 snake, from (-1, -1); the band at d = 0 holds k = 0.
  const row0 = new Int32Array(3);
  row0[0] = NO;
  row0[2] = NO;
  let x = -1;
  let y = -1;
  while (x + 1 < N && y + 1 < M && av[x + 1] === bv[y + 1]) {
    x++;
    y++;
  }
  row0[1] = x;
  rows.push(row0);
  los.push(0);
  if (x === N - 1 && y === M - 1) return { rows, los, D: 0 };

  for (let d = 1; d <= Dub; d++) {
    let lo = kF - (Dub - d);
    if (lo < -d) lo = -d;
    let hi = kF + (Dub - d);
    if (hi > d) hi = d;
    if (((lo - d) & 1) !== 0) lo++;
    if (((hi - d) & 1) !== 0) hi--;
    if (lo > hi) return null;
    const len = (hi - lo) / 2 + 1;
    const row = new Int32Array(len + 2);
    row[0] = NO;
    row[len + 1] = NO;
    const prev = rows[d - 1];
    const prevLo = los[d - 1];

    // The insertion source of k is the deletion source of k + 2, so it is
    // carried over instead of loaded again.
    let iIns = (lo + 1 - prevLo) / 2 + 1; // index of V_{d-1}[k+1] for k = lo
    let sDel = prev[(lo - 1 - prevLo) / 2 + 1]; // V_{d-1}[k-1] for k = lo
    let sIns = prev[iIns];
    let iSto = 1; // index of V_d[k] in row for k = lo
    let D = -1;
    for (let k = lo; k <= hi; k += 2, iIns++, iSto++) {
      const canDel = sDel + 1 < N;
      const canIns = sIns - k < M;
      let xx;
      if (canDel && (!canIns || sDel + 1 >= sIns)) xx = sDel + 1;
      else if (canIns) xx = sIns;
      else xx = NO;
      let yy = xx - k;
      while (xx + 1 < N && yy + 1 < M && av[xx + 1] === bv[yy + 1]) {
        xx++;
        yy++;
      }
      row[iSto] = xx;
      if (xx === N - 1 && yy === M - 1) {
        D = d;
        break;
      }
      sDel = sIns;
      sIns = prev[iIns + 1];
    }
    rows.push(row);
    los.push(lo);
    if (D >= 0) return { rows, los, D };
  }
  return null;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function pushLine(out, op, part, hasNL) {
  out.push(op, part, hasNL ? '\n' : '\n%\n');
}

/** The patch of the two texts, from the runs (the competition's rule). */
function render(A, B, n, m, kinds, counts) {
  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const count = counts[i];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const aParts = A.parts;
  const bParts = B.parts;
  const aIds = A.ids;
  const bIds = B.ids;
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine(out, '=', aParts[at], aIds[at] & 1);
      for (let i = 0; i < c.dels; i++) pushLine(out, '-', aParts[c.o + i], aIds[c.o + i] & 1);
      for (let i = 0; i < c.ins; i++) pushLine(out, '+', bParts[c.p + i], bIds[c.p + i] & 1);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', aParts[at], aIds[at] & 1);
  }
  return out.join('');
}
