# Nonogram Solver

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/Node-22-green.svg)](https://nodejs.org)
[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, deterministic nonogram solver written from scratch in TypeScript for the
[make.fun bounty "Build the best nonogram solver, 2 December 2026"](https://make.fun/bounty/nonogram-solver-01-run-20261202).

## How it works

1. **Exact line solving** — for every row and column, a forward/backward DP over
   the clue's block placements finds every cell forced filled or forced empty
   across all consistent placements, and sets it.
2. **Propagation** — rows and columns are re-solved to a fixed point.
3. **Probing** — at the root, every still-unknown cell is tried both ways; a
   value that contradicts is ruled out, cells both trials agree on are kept.
4. **Depth-first search** — backtracking with propagation at every node,
   branching on a cell of the line (row or column) with the fewest unknown cells.

All budgets count *work* (line solves / search nodes), never wall time, so two
runs write byte-identical output.

## Usage

```sh
MAKEFUN_INPUT_DIR=<input-dir> MAKEFUN_OUTPUT_DIR=<output-dir> node main.ts
```

Reads `<input-dir>/<id>/puzzle.txt` for every instance id, writes
`<output-dir>/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## License

MIT — see [LICENSE](LICENSE).
