/** Solves live video over and over, each time from as few frames as will do. Nothing here touches the DOM. */
import { createScratch, detectStars } from "../camera/detect";
import { addLuminance, BLACK_STEP } from "../camera/luminance";
import { solveWithReport } from "../solver";
import type { Solution } from "../types";

/** A failed stack is tried again each time it has grown by this much. */
export const STEP_MS = 1000;
/** Then it starts over. Stars drift up to 1' in this time, less than a pixel. */
const LONGEST_MS = 4000;
/** A lens is worth reusing from solutions with this many stars. */
const LENS_STARS = 12;
const FAINTEST_SNR = 5;

export interface Attempt {
  /** Null when the stars don't match for certain. */
  solution: Solution | null;
  /** First and last frame used, on the clock given to `addFrame`. */
  from: number;
  to: number;
  frames: number;
  /** Spots that could be stars. */
  spots: number;
}

export interface FixFinderOptions {
  width: number;
  height: number;
  /** Zoom the camera reports. */
  zoom?: number;
  /** An earlier solution from the same camera. Its lens lets shorter stacks solve. */
  lens?: Solution | undefined;
}

export class FixFinder {
  private readonly sum: Float32Array;
  private readonly scratch;
  private lens: Solution | undefined;
  private frames = 0;
  private from = 0;
  private tries = 0;

  constructor(private readonly options: FixFinderOptions) {
    const { width, height, lens } = options;
    this.sum = new Float32Array(width * height);
    this.scratch = createScratch(width, height);
    this.lens = lens;
  }

  /** Forgets the frames so far. Call when the telescope moves, because they no longer line up. */
  reset(): void {
    this.frames = 0;
    this.tries = 0;
  }

  /** Returns an attempt when there were enough frames for one. */
  addFrame(rgba: Uint8ClampedArray, time: number): Attempt | null {
    if (this.frames === 0) {
      this.sum.fill(0);
      this.from = time;
    }
    addLuminance(rgba, this.sum);
    this.frames++;
    if (time - this.from < STEP_MS * (this.tries + 1)) return null;
    this.tries++;
    const attempt = this.solve(time);
    if (attempt.solution || time - this.from >= LONGEST_MS) this.reset();
    return attempt;
  }

  private solve(to: number): Attempt {
    const { width, height, zoom = 1 } = this.options;
    const spots = detectStars({ width, height, data: this.sum }, {
      threshold: FAINTEST_SNR,
      scratch: this.scratch,
      noiseFloor: 0.15 * BLACK_STEP * Math.sqrt(this.frames),
    });
    // The solver tries the brightest first. By peak, sharp stars come before wide blotches of noise.
    const stars = spots.map(({ x, y, peak }) => ({ x, y, flux: peak }));
    let { solution } = solveWithReport(stars, width, height, this.lens ? { previous: this.lens } : {});
    if (!solution && !this.lens && zoom > 1.15) solution = solveWithReport(stars, width, height, { zoom }).solution;
    if (solution && solution.matchedStars >= Math.max(LENS_STARS, this.lens?.matchedStars ?? 0)) this.lens = solution;
    return { solution, from: this.from, to, frames: this.frames, spots: spots.length };
  }
}
