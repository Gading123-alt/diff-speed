// Fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly makefun-diff 1.0.0's patch of { old, new } for every
// input, by the rule in that program's header: lines are cut after every "\n"
// only, two lines are equal when they are the same code units (their "\n", or
// its absence, included); the common prefix is kept, then the common suffix of
// what is left; between them Myers's greedy search runs from the first lines
// with the deletion preferred when a deletion and an insertion reach the same
// point, no pruning of diagonals at the edges, and every run of equal lines
// followed as far as it goes; the first path to reach both ends is the script.
// The patch is then built the same way: hunks hold change runs at most 2 * 3
// kept lines apart, each line written with its op and a "%" line after a line
// that ends its file without a newline, identical texts giving the first line
// alone.
//
// Speed: line strings are interned once to integer ids (one shared Map, so the
// two texts share ids), the search runs on ints in flat Int32Array traces
// (one array per depth, V[d][j] = furthest old position + 2, 0 = unreachable),
// and nothing is allocated inside the search's hot loop. The backtrack walks
// the same trace the search wrote, so it rebuilds the very script the search
// found. No dependencies, no I/O, no network.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Split a text into its lines (each with its "\n", the last one without when
 *  the text does not end in one) and the matching integer ids. A line's id is
 *  its content's id times two, plus one when it has no trailing newline, so
 *  two lines share an id exactly when they are the same code units. */
function splitLines(text, map, next) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const hasLast = parts[last] !== '';
  const lines = new Array(last + (hasLast ? 1 : 0));
  const ids = new Int32Array(lines.length);
  for (let i = 0; i < last; i++) {
    const s = parts[i];
    let id = map.get(s);
    if (id === undefined) {
      id = next.value++;
      map.set(s, id);
    }
    lines[i] = s + '\n';
    ids[i] = id * 2;
  }
  if (hasLast) {
    const s = parts[last];
    let id = map.get(s);
    if (id === undefined) {
      id = next.value++;
      map.set(s, id);
    }
    lines[last] = s;
    ids[last] = id * 2 + 1;
  }
  return { lines, ids };
}

/** The edit script of the trimmed middle (a into b) as runs [{kind, count}],
 *  in order, by the documented greedy search. */
function myersRuns(a, b) {
  const n = a.length;
  const m = b.length;
  if (n === 0) return m === 0 ? [] : [{ kind: INS, count: m }];
  if (m === 0) return [{ kind: DEL, count: n }];

  // trace[d] is the furthest old position each diagonal of depth d reached,
  // stored + 2 (0 = never reached), at index (k + d) / 2.
  const trace = [];
  let D = -1;

  // Depth 0: the common run from the start.
  let v0 = new Int32Array(1);
  let x = -1;
  let y = -1;
  while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) {
    x++;
    y++;
  }
  v0[0] = x + 2;
  trace.push(v0);
  if (x + 1 >= n && y + 1 >= m) D = 0;

  for (let d = 1; D < 0 && d <= n + m; d++) {
    const vd = new Int32Array(2 * d + 1);
    const vp = trace[d - 1];
    const vpLen = vp.length;
    let done = false;
    for (let k = -d; k <= d; k += 2) {
      const j1 = (k + d - 2) >> 1; // diagonal k - 1 at depth d - 1 (or -1)
      const j2 = (k + d) >> 1; // diagonal k + 1 at depth d - 1
      const rm = j1 >= 0 ? vp[j1] : 0;
      const ad = j2 < vpLen ? vp[j2] : 0;
      // A move past the end of either text is no candidate.
      const canRemove = rm !== 0 && rm - 1 < n;
      const canAdd = ad !== 0 && ad - 2 - k < m;
      if (!canRemove && !canAdd) continue;
      // The candidate further into the old text, the deletion on a tie.
      const byDel = canRemove ? rm - 1 : -2;
      const byIns = canAdd ? ad - 2 : -2;
      let xx = byDel >= byIns ? byDel : byIns;
      let yy = xx - k;
      while (xx + 1 < n && yy + 1 < m && a[xx + 1] === b[yy + 1]) {
        xx++;
        yy++;
      }
      vd[(k + d) >> 1] = xx + 2;
      if (xx + 1 >= n && yy + 1 >= m) {
        D = d;
        done = true;
        break;
      }
    }
    trace.push(vd);
    if (done) break;
  }
  if (D < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack the path the search took, from the end, using the same
  // candidate rule at each depth, so the script is the search's own.
  const rev = [];
  x = n - 1;
  y = m - 1;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const vp = trace[d - 1];
    const vpLen = vp.length;
    const j1 = (k + d - 2) >> 1;
    const j2 = (k + d) >> 1;
    const rm = j1 >= 0 ? vp[j1] : 0;
    const ad = j2 < vpLen ? vp[j2] : 0;
    const canRemove = rm !== 0 && rm - 1 < n;
    const canAdd = ad !== 0 && ad - 2 - k < m;
    const byDel = canRemove ? rm - 1 : -2;
    const byIns = canAdd ? ad - 2 : -2;
    const isDel = byDel >= byIns;
    const px = isDel ? byDel : byIns;
    const py = px - k;
    while (x > px) {
      rev.push(KEEP);
      x--;
      y--;
    }
    if (isDel) {
      rev.push(DEL);
      x = px - 1;
    } else {
      rev.push(INS);
      y = py - 1;
    }
  }
  while (x >= 0) {
    rev.push(KEEP);
    x--;
    y--;
  }

  // Runs, in order, merging neighbours of one kind.
  const runs = [];
  let i = rev.length - 1;
  while (i >= 0) {
    const kind = rev[i];
    let count = 0;
    while (i >= 0 && rev[i] === kind) {
      count++;
      i--;
    }
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a
 *  line of its own when the line had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const next = { value: 0 };
  const a = splitLines(input.old, map, next);
  const b = splitLines(input.new, map, next);
  const aLines = a.lines;
  const bLines = b.lines;
  const aIds = a.ids;
  const bIds = b.ids;
  const n = aLines.length;
  const m = bLines.length;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (const r of myersRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix))) pushRun(r.kind, r.count);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
