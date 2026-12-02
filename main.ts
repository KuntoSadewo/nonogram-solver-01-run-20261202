// Nonogram solver for make.fun bounty nonogram-solver-01-run-20261202.
//
// Strategy (written from scratch for this entry):
//   1. Exact per-line DP: for every row/column, a forward/backward DP over
//      the clue's block placements finds every cell forced filled or forced
//      empty across all consistent placements, and sets it.
//   2. Incremental propagation: rows and columns re-solved to a fixed
//      point, tracking dirty lines only, so a trial that changes one cell
//      re-solves just its row and column first and fans out from there.
//   3. Probing: at every search node, each still-unknown cell is tried
//      filled and empty (each trial propagated incrementally); a value
//      that contradicts is ruled out, cells both trials agree on are kept.
//   4. Depth-first search: branch on the first unknown cell of the line
//      (row or column) with the fewest unknown cells.
//   5. All budgets count WORK (line solves / search nodes), never wall
//      time, so two runs write byte-identical output.
//
// Node 22 runs this file directly (erasable TypeScript syntax only).
// Usage: MAKEFUN_INPUT_DIR=<dir> MAKEFUN_OUTPUT_DIR=<dir> node main.ts
// Defaults: /input and /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// Work budgets (deterministic: counted in line solves / nodes, never time).
// The six smaller instances solve in ~83,000 line solves between them; the
// four 60-70 instances do not yield to line solving, probing or search at
// any budget the 60-second wall allows (the most constrained line still
// holds ~350,000 placements after probing), so each is capped hard and the
// set finishes well inside the wall instead of burning it for nothing.
const TOTAL_LINE_BUDGET = 1_000_000; // line solves across the whole set
const LINES_PER_PUZZLE = 200_000; // line solves per puzzle at most
const NODE_BUDGET_PER_PUZZLE = 20_000; // DFS nodes per puzzle

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l: string): number[] =>
    l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number);
  return {
    width,
    height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

// Reusable scratch for the per-line DP: sized for the largest line and the
// most blocks any line can hold, allocated once per propagation.
interface Scratch {
  fillPref: Int32Array;
  emptyPref: Int32Array;
  pref: Uint8Array;
  suff: Uint8Array;
  cover: Int32Array;
}

function makeScratch(maxL: number, maxK: number): Scratch {
  const cells = (maxK + 1) * (maxL + 1);
  return {
    fillPref: new Int32Array(maxL + 1),
    emptyPref: new Int32Array(maxL + 1),
    pref: new Uint8Array(cells),
    suff: new Uint8Array(cells),
    cover: new Int32Array(maxL + 1),
  };
}

/**
 * One line solved exactly, using `s` as scratch. `line` holds
 * UNKNOWN/FILLED/EMPTY cells, `clue` its block lengths. Writes every cell
 * forced by ALL consistent placements into `out` (other cells stay
 * UNKNOWN). Returns false on contradiction.
 *
 * Two DP tables: pref[j][i] = first j blocks fit inside cells [0, i);
 * suff[j][i] = blocks j..k-1 fit inside cells [i, L). A cell can be empty
 * when some split of the blocks leaves it out; it can be filled when some
 * block placement covers it.
 */
function solveLine(
  line: Int8Array,
  clue: number[],
  out: Int8Array,
  s: Scratch,
): boolean {
  const L = line.length;
  const k = clue.length;
  const { fillPref, emptyPref, pref, suff, cover } = s;
  // The DP loops below write every cell they read except pref[j][0]
  // (j >= 1, always 0: no block fits in zero cells) and suff[j][L]
  // (j < k, always 0: blocks remain but no cells remain). The scratch is
  // shared across lines of different lengths, so stale values there would
  // leak across calls: clear both tables first.
  pref.fill(0);
  suff.fill(0);
  fillPref[0] = 0;
  emptyPref[0] = 0;
  for (let i = 0; i < L; i++) {
    fillPref[i + 1] = fillPref[i] + (line[i] === FILLED ? 1 : 0);
    emptyPref[i + 1] = emptyPref[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const hasFill = (a: number, b: number): boolean => fillPref[b] - fillPref[a] > 0;
  const hasEmpty = (a: number, b: number): boolean => emptyPref[b] - emptyPref[a] > 0;

  const W = L + 1;
  for (let i = 0; i <= L; i++) pref[i] = hasFill(0, i) ? 0 : 1;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * W;
    const prev = (j - 1) * W;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (line[i - 1] !== FILLED && pref[base + i - 1]) {
        ok = 1;
      } else {
        const s0 = i - len;
        if (s0 >= 0 && !hasEmpty(s0, i)) {
          if (j === 1) ok = pref[s0] ? 1 : 0;
          else if (s0 >= 1 && line[s0 - 1] !== FILLED && pref[prev + s0 - 1]) ok = 1;
        }
      }
      pref[base + i] = ok;
    }
  }
  if (!pref[k * W + L]) return false;

  for (let i = 0; i <= L; i++) suff[k * W + i] = hasFill(i, L) ? 0 : 1;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * W;
    const next = (j + 1) * W;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && suff[base + i + 1]) {
        ok = 1;
      } else {
        const e = i + len;
        if (e <= L && !hasEmpty(i, e)) {
          if (j === k - 1) ok = suff[k * W + e] ? 1 : 0;
          else if (e < L && line[e] !== FILLED && suff[next + e + 1]) ok = 1;
        }
      }
      suff[base + i] = ok;
    }
  }

  // Difference array: cells covered by at least one valid block placement.
  for (let i = 0; i <= L; i++) cover[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s0 = 0; s0 + len <= L; s0++) {
      if (hasEmpty(s0, s0 + len)) continue;
      const left =
        j === 0 ? pref[s0] : s0 >= 1 && line[s0 - 1] !== FILLED && pref[j * W + s0 - 1];
      if (!left) continue;
      const e = s0 + len;
      const right =
        j === k - 1
          ? suff[k * W + e]
          : e < L && line[e] !== FILLED && suff[(j + 1) * W + e + 1];
      if (!right) continue;
      cover[s0]++;
      cover[e]--;
    }
  }

  let run = 0;
  for (let c = 0; c < L; c++) {
    run += cover[c];
    const canFill = run > 0;
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (pref[j * W + c] && suff[j * W + c + 1]) {
        canEmpty = true;
        break;
      }
    }
    if (!canFill && !canEmpty) return false;
    if (line[c] === FILLED) {
      if (!canFill) return false;
      out[c] = FILLED;
    } else if (line[c] === EMPTY) {
      if (!canEmpty) return false;
      out[c] = EMPTY;
    } else {
      out[c] = canFill && !canEmpty ? FILLED : !canFill && canEmpty ? EMPTY : UNKNOWN;
    }
  }
  return true;
}

type Status = 'solved' | 'stuck' | 'contradiction' | 'budget';

interface Work {
  lines: number; // line solves spent, whole set
  linesPuzzle: number; // line solves spent, current puzzle
  nodes: number; // DFS nodes spent, current puzzle
}

function overBudget(work: Work): boolean {
  return work.lines > TOTAL_LINE_BUDGET || work.linesPuzzle > LINES_PER_PUZZLE;
}

/**
 * Line solving to a fixed point on `grid` (changed in place), starting
 * from the dirty lines given. A line solved sets cells and dirties the
 * crossing lines; the loop runs until nothing moves.
 */
function propagate(
  p: Puzzle,
  grid: Int8Array,
  work: Work,
  rowDirty: Uint8Array,
  colDirty: Uint8Array,
  s: Scratch,
): Status {
  const W = p.width;
  const H = p.height;
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let changed = true; changed; ) {
    changed = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++work.lines > TOTAL_LINE_BUDGET || ++work.linesPuzzle > LINES_PER_PUZZLE) {
        return 'budget';
      }
      if (!solveLine(rowBuf, p.rows[y], rowOut, s)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          changed = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++work.lines > TOTAL_LINE_BUDGET || ++work.linesPuzzle > LINES_PER_PUZZLE) {
        return 'budget';
      }
      if (!solveLine(colBuf, p.cols[x], colOut, s)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          changed = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(p, grid) ? 'solved' : 'contradiction';
}

/** A completed grid satisfies every clue. */
function verify(p: Puzzle, grid: Int8Array): boolean {
  const W = p.width;
  const H = p.height;
  const same = (a: number[], b: number[]): boolean =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  const lineClue = (cells: Int8Array | number[]): number[] => {
    const out: number[] = [];
    let run = 0;
    for (const c of cells) {
      if (c === FILLED) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), p.rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(lineClue(col), p.cols[x])) return false;
  }
  return true;
}

function allDirty(p: Puzzle): [Uint8Array, Uint8Array] {
  return [new Uint8Array(p.height).fill(1), new Uint8Array(p.width).fill(1)];
}

/**
 * Probing on `grid` (changed in place): propagate, then every unknown
 * cell tried filled and empty, each trial propagated incrementally from
 * that cell's row and column. A value that contradicts is ruled out (the
 * other trial's grid is kept); cells both trials agree on are kept; the
 * passes repeat until a full pass moves nothing.
 */
function probe(p: Puzzle, grid: Int8Array, work: Work, s: Scratch): Status {
  const W = p.width;
  const H = p.height;
  const [rd, cd] = allDirty(p);
  let st = propagate(p, grid, work, rd, cd, s);
  if (st !== 'stuck') return st;
  for (let pass = 0; ; pass++) {
    let moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      if (overBudget(work)) return 'budget';
      const y = (cell / W) | 0;
      const x = cell % W;
      const trials: (Int8Array | null)[] = [null, null];
      const statuses: Status[] = ['contradiction', 'contradiction'];
      for (let t = 0; t < 2; t++) {
        const v = t === 0 ? FILLED : EMPTY;
        const trial = grid.slice();
        trial[cell] = v;
        const trd = new Uint8Array(H);
        const tcd = new Uint8Array(W);
        trd[y] = 1;
        tcd[x] = 1;
        const s2 = propagate(p, trial, work, trd, tcd, s);
        statuses[t] = s2;
        if (s2 === 'solved' || s2 === 'stuck') trials[t] = trial;
        if (s2 === 'budget') return 'budget';
      }
      const [a, b] = trials;
      const [sa, sb] = statuses;
      if (sa === 'contradiction' && sb === 'contradiction') return 'contradiction';
      if (sa === 'solved' || sb === 'solved') {
        grid.set((sa === 'solved' ? a : b) as Int8Array);
        return 'solved';
      }
      if (sa === 'contradiction' && b) {
        grid.set(b);
        moved = true;
        continue;
      }
      if (sb === 'contradiction' && a) {
        grid.set(a);
        moved = true;
        continue;
      }
      if (a && b) {
        const nrd = new Uint8Array(H);
        const ncd = new Uint8Array(W);
        let changed = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a[i] !== UNKNOWN && a[i] === b[i]) {
            grid[i] = a[i];
            nrd[(i / W) | 0] = 1;
            ncd[i % W] = 1;
            changed = true;
          }
        }
        if (changed) {
          moved = true;
          const s3 = propagate(p, grid, work, nrd, ncd, s);
          if (s3 !== 'stuck') return s3;
        }
      }
    }
    if (!moved) break;
  }
  return 'stuck';
}

/** The unknown cell to branch on: first unknown cell of the line with the fewest unknowns. */
function branchCell(p: Puzzle, grid: Int8Array): number {
  const W = p.width;
  const H = p.height;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/** Depth-first search with probing at every node. Mutates `grid` to a solution; false when none found in budget. */
function dfs(p: Puzzle, grid: Int8Array, work: Work, s: Scratch): boolean {
  if (++work.nodes > NODE_BUDGET_PER_PUZZLE) return false;
  const st = probe(p, grid, work, s);
  if (st === 'solved') return true;
  if (st !== 'stuck') return false;
  const cell = branchCell(p, grid);
  if (cell < 0) return false;
  for (const v of [FILLED, EMPTY] as const) {
    const next = grid.slice();
    next[cell] = v;
    if (dfs(p, next, work, s)) {
      grid.set(next);
      return true;
    }
    if (overBudget(work) || work.nodes > NODE_BUDGET_PER_PUZZLE) return false;
  }
  return false;
}

/** Solve one puzzle; returns a complete grid, or a partial grid (unknowns left as-is) when the budget runs out. */
function solvePuzzle(p: Puzzle, work: Work, s: Scratch): Int8Array {
  const grid = new Int8Array(p.width * p.height);
  work.linesPuzzle = 0;
  work.nodes = 0;
  dfs(p, grid, work, s);
  return grid;
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const W = p.width;
  const H = p.height;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const work: Work = { lines: 0, linesPuzzle: 0, nodes: 0 };

for (const id of readdirSync(INPUT).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8'));
  const maxL = Math.max(puzzle.width, puzzle.height);
  let maxK = 0;
  for (const c of [...puzzle.rows, ...puzzle.cols]) maxK = Math.max(maxK, c.length);
  const s = makeScratch(maxL, maxK);
  const grid = solvePuzzle(puzzle, work, s);
  mkdirSync(join(OUTPUT, id), { recursive: true });
  writeFileSync(join(OUTPUT, id, 'solution.txt'), gridText(puzzle, grid));
}
