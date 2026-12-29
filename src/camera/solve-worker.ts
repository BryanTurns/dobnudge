/** Runs the star solver on each stack of a finished run, away from the page. */
import { prepareSolver, solveWithReport } from "../solver";
import type { DetectedStar, Solution } from "../types";

export interface SolveJob {
  width: number;
  height: number;
  /** Zoom reported by the camera. It may or may not narrow the usual view, so both are tried. */
  zoom: number;
  /** Stars of each stack, shortest stack first. */
  stacks: DetectedStar[][];
}

export interface StackSolution {
  index: number;
  solution: Solution | null;
  log10FalseMatches: number;
  /** Radians, one sigma, at the worst corner. */
  maxError: number;
  workMs: number;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SolveJob>) => void) | null;
  postMessage(message: StackSolution): void;
};

scope.onmessage = ({ data: { width, height, zoom, stacks } }) => {
  prepareSolver();
  // The longest first, because it is the one shown. Each is solved from scratch, to see what it can do alone.
  for (let index = stacks.length - 1; index >= 0; index--) {
    const started = performance.now();
    let report = solveWithReport(stacks[index]!, width, height);
    if (!report.solution && zoom > 1.15) {
      const zoomed = solveWithReport(stacks[index]!, width, height, { zoom });
      if (zoomed.solution) report = zoomed;
    }
    scope.postMessage({ index, ...report, workMs: performance.now() - started });
  }
};
