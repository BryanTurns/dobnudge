import type { Frame, Pixel } from "../types";
import { analyzeFrame, createScratch, defaultPsfSigma, detectStars, filterFrame, type Detection } from "./detect";
import { addLuminance, BLACK_STEP, LevelMeter, stretchFrame, type LevelStats, type Stretch } from "./luminance";
import {
  addAligned, assumedOptics, estimateMotion, largestShift, motionMap, NO_MOTION, type Motion, type Optics,
} from "./stack";

export interface RunOptions {
  width: number;
  height: number;
  /** Frames are added up unaligned for this long, then aligned as one block. 0 aligns every frame. */
  blockMs?: number;
  /** The run is done after this many good blocks. Use a power of two. */
  targetBlocks?: number;
}

/**
 * "sky": sharper when stacked along the sky's motion, so it moved with the stars.
 * "fixed": sharper when stacked without alignment, so a hot pixel or a light on the ground.
 * "unknown": not enough motion to tell.
 */
export type Origin = "sky" | "fixed" | "unknown";

export interface ConfirmedStar extends Detection {
  origin: Origin;
}

/** Everything learned from one stack length. */
export interface StackResult {
  frames: number;
  blocks: number;
  seconds: number;
  /** Seen separately in both halves of the frames, and not fixed to the sensor. Brightest first. */
  stars: ConfirmedStar[];
  /** Seen in both halves, but fixed to the sensor or the ground. */
  fixed: ConfirmedStar[];
  /** Seen in the full stack but not in both halves, so not counted. */
  unconfirmed: number;
  /** Matches between the halves expected from luck alone. */
  chanceMatches: number;
  /** Noise of a star measurement in the averaged stack, linear units. */
  noise: number;
  background: number;
  /** Median width of the brighter stars, pixels. */
  fwhm: number | null;
  /** The furthest any part of the image moved so far, pixels. */
  motionPx: number;
}

export interface StackImage {
  gray: Uint8ClampedArray<ArrayBuffer>;
  stretch: Stretch;
}

export interface BlockLog {
  startMs: number;
  frames: number;
  detections: number;
  /** Stars used to align it, or 0 when it was added without alignment. */
  matches: number;
  used: boolean;
  motion: Motion;
}

export interface RunAnalysis {
  width: number;
  height: number;
  /** A single frame first, then stacks of doubling length. */
  results: StackResult[];
  levels: LevelStats;
  blocks: BlockLog[];
  durationMs: number;
}

export interface RunProgress {
  frames: number;
  usedBlocks: number;
  rejectedBlocks: number;
  rejectedInARow: number;
  targetBlocks: number;
  done: boolean;
}

/** Each half must show the star on its own, so noise has to strike twice in the same spot. */
const HALF_THRESHOLD = 4;
const STACK_THRESHOLD = 5;

/**
 * Turns a stream of video frames into star counts. Holds no DOM objects.
 *
 * Every stack is compared as two halves, earlier and later. When a stack
 * doubles, the old stack is the first half and the frames since are the second.
 */
export class RunAnalyzer {
  readonly results: StackResult[] = [];
  private readonly optics: Optics;
  private readonly blockMs: number;
  private readonly targetBlocks: number;
  private readonly psf: number;
  private readonly levels = new LevelMeter();
  private readonly log: BlockLog[] = [];
  private readonly scratch;
  private readonly block: Float32Array;
  private readonly earlier: Float32Array;
  private readonly later: Float32Array;
  private readonly unaligned: Float32Array;

  private blockFrames = 0;
  private blockStart = 0;
  private firstTime: number | null = null;
  private lastTime = 0;
  private earlierFrames = 0;
  private earlierBlocks = 0;
  private laterFrames = 0;
  private laterBlocks = 0;
  private frames = 0;
  private rejectedInARow = 0;
  private motion: Motion = NO_MOTION;
  private motionPx = 0;
  /** Motions of the blocks in use, for tracing where each star sat on the sensor. */
  private readonly motions: Motion[] = [];
  private reference: Detection[] = [];
  /** Enough spots are strong, or have lined up once, to be sure they aren't noise. */
  private starsAreReal = false;
  private single: { stars: Detection[]; strong: Detection[]; noise: number; background: number; image: StackImage } | null = null;

  constructor(
    options: RunOptions,
    private readonly onResult: (result: StackResult, image: StackImage) => void = () => {},
  ) {
    const { width, height } = options;
    this.optics = assumedOptics(width, height);
    this.blockMs = options.blockMs ?? 1000;
    this.targetBlocks = options.targetBlocks ?? 64;
    this.psf = defaultPsfSigma(width, height);
    this.scratch = createScratch(width, height);
    this.block = new Float32Array(width * height);
    this.earlier = new Float32Array(width * height);
    this.later = new Float32Array(width * height);
    this.unaligned = new Float32Array(width * height);
  }

  get progress(): RunProgress {
    const used = this.earlierBlocks + this.laterBlocks;
    return {
      frames: this.frames,
      usedBlocks: used,
      rejectedBlocks: this.log.filter((b) => !b.used).length,
      rejectedInARow: this.rejectedInARow,
      targetBlocks: this.targetBlocks,
      done: used >= this.targetBlocks,
    };
  }

  addFrame(rgba: Uint8ClampedArray, timeMs: number): RunProgress {
    if (this.progress.done) return this.progress;
    if (this.blockFrames === 0) {
      this.blockStart = timeMs;
      this.block.fill(0);
    }
    this.firstTime ??= timeMs;
    this.lastTime = timeMs;
    addLuminance(rgba, this.block);
    this.levels.add(rgba, this.optics.width, this.optics.height);
    this.blockFrames++;
    this.frames++;
    if (this.blockFrames === 1) this.compareSingleFrames();
    // Close it now, not on the next frame: the slow work then falls between blocks instead of eating into one.
    if (timeMs - this.blockStart >= this.blockMs) this.closeBlock();
    return this.progress;
  }

  /** Call once, after the last frame. */
  finish(): RunAnalysis {
    if (this.blockFrames > 0 && !this.progress.done) this.closeBlock();
    // A run stopped early still gets a result if its halves are not too unequal.
    if (this.laterBlocks > 0 && this.laterBlocks * 2 >= this.earlierBlocks) this.evaluate();
    return {
      width: this.optics.width,
      height: this.optics.height,
      results: this.results,
      levels: this.levels.stats(),
      blocks: this.log,
      durationMs: this.lastTime - (this.firstTime ?? 0),
    };
  }

  private frameOf(data: Float32Array): Frame {
    return { width: this.optics.width, height: this.optics.height, data };
  }

  /** Options for a sum of `frames` frames. Rounding to 8 bits alone leaves this much noise. */
  private options(frames: number, threshold: number) {
    return {
      threshold,
      psfSigma: this.psf,
      scratch: this.scratch,
      border: Math.ceil(this.motionPx),
      noiseFloor: 0.15 * BLACK_STEP * Math.sqrt(frames),
    };
  }

  /** Checks one frame against another from the next block, when `block` holds exactly one frame. */
  private compareSingleFrames(): void {
    if (this.results.length > 0) return;
    const frame = this.frameOf(this.block);
    const report = analyzeFrame(frame, this.options(1, HALF_THRESHOLD));
    if (!this.single) {
      const strong = report.stars.filter((s) => s.snr >= STACK_THRESHOLD);
      this.single = { stars: report.stars, strong, noise: report.noise, background: report.background, image: stretchFrame(frame) };
      return;
    }
    const { stars, strong, noise, background, image } = this.single;
    // The two frames are a second apart and not aligned yet, so allow for a little motion.
    const confirmed = strong.filter((s) => nearest(s, report.stars, 3));
    this.publish(
      {
        frames: 1,
        blocks: 0,
        seconds: 0,
        stars: confirmed.map((s) => ({ ...s, origin: "unknown" })),
        fixed: [],
        unconfirmed: strong.length - confirmed.length,
        chanceMatches: chanceMatches(stars, report.stars, 3),
        noise,
        background,
        fwhm: typicalWidth(confirmed),
        motionPx: 0,
      },
      image,
    );
  }

  private closeBlock(): void {
    const frames = this.blockFrames;
    this.blockFrames = 0;
    const found = detectStars(this.frameOf(this.block), { ...this.options(frames, STACK_THRESHOLD), border: 0 });
    let matches = 0;
    let used = true;
    if (this.earlierBlocks === 1 && this.laterBlocks === 0 && this.rejectedInARow >= 3) {
      // Nothing agrees with the first block, so that was the bad one. Start over from here.
      this.log.filter((b) => b.used).forEach((b) => (b.used = false));
      this.unaligned.fill(0);
      this.motions.length = 0;
      this.motion = NO_MOTION;
      this.motionPx = 0;
      this.earlierBlocks = 0;
    }
    if (this.earlierBlocks === 0) {
      this.reference = found;
      this.starsAreReal = found.filter((s) => s.snr >= 8).length >= 6;
    } else {
      const estimate = estimateMotion(this.reference, found, this.optics, this.motion);
      if (estimate) {
        this.motion = estimate.motion;
        matches = estimate.matches;
        if (matches >= 6) this.starsAreReal = true;
      } else {
        // With real stars in view, a mismatch means clouds or a bump. Otherwise the
        // spots may just be noise, so carry on unaligned: the sky drifts slowly.
        used = !this.starsAreReal;
      }
    }
    this.log.push({ startMs: this.blockStart - (this.firstTime ?? 0), frames, detections: found.length, matches, used, motion: this.motion });
    if (!used) {
      this.rejectedInARow++;
      return;
    }
    this.rejectedInARow = 0;
    this.motions.push(this.motion);
    this.motionPx = Math.max(this.motionPx, largestShift(this.optics, this.motion));
    for (let i = 0; i < this.block.length; i++) this.unaligned[i]! += this.block[i]!;
    if (this.earlierBlocks === 0) {
      this.earlier.set(this.block);
      this.earlierFrames = frames;
      this.earlierBlocks = 1;
      return;
    }
    addAligned(this.later, this.block, this.optics, this.motion);
    this.laterFrames += frames;
    this.laterBlocks++;
    if (this.laterBlocks === this.earlierBlocks) this.evaluate();
  }

  /** Counts stars in the stack so far, then makes it the first half of the next one. */
  private evaluate(): void {
    const first = detectStars(this.frameOf(this.earlier), this.options(this.earlierFrames, HALF_THRESHOLD));
    const second = detectStars(this.frameOf(this.later), this.options(this.laterFrames, HALF_THRESHOLD));
    for (let i = 0; i < this.earlier.length; i++) this.earlier[i]! += this.later[i]!;
    this.later.fill(0);
    this.earlierFrames += this.laterFrames;
    this.earlierBlocks += this.laterBlocks;
    this.laterFrames = 0;
    this.laterBlocks = 0;

    const frames = this.earlierFrames;
    const stack = this.frameOf(this.earlier);
    const report = analyzeFrame(stack, this.options(frames, STACK_THRESHOLD));
    const tolerance = 1.5 * this.psf;
    const confirmed = report.stars.filter((s) => nearest(s, first, tolerance) && nearest(s, second, tolerance));
    const classified = this.classify(confirmed, frames);
    const stars = classified.filter((s) => s.origin !== "fixed");
    this.reference = report.stars;
    this.publish(
      {
        frames,
        blocks: this.earlierBlocks,
        seconds: Math.round((this.earlierBlocks * this.blockMs) / 100) / 10,
        stars,
        fixed: classified.filter((s) => s.origin === "fixed"),
        unconfirmed: report.stars.length - confirmed.length,
        chanceMatches: chanceMatches(first, second, tolerance),
        noise: report.noise / frames,
        background: report.background / frames,
        fwhm: typicalWidth(stars),
        motionPx: this.motionPx,
      },
      stretchFrame(stack, 1 / frames),
    );
  }

  /** Compares each star in the aligned stack with the best spot along its path in the unaligned one. */
  private classify(stars: Detection[], frames: number): ConfirmedStar[] {
    if (stars.length === 0) return [];
    const { width, height } = this.optics;
    filterFrame(this.frameOf(this.unaligned), this.psf, this.scratch);
    const { filtered } = this.scratch;
    const step = Math.max(1, Math.floor(this.motions.length / 64));
    const maps = this.motions.filter((_, i) => i % step === 0).map((m) => motionMap(this.optics, m));
    return stars.map((star) => {
      let still = -Infinity;
      for (const map of maps) {
        const p = map(star);
        const px = Math.round(p.x);
        const py = Math.round(p.y);
        for (let y = Math.max(0, py - 1); y <= Math.min(height - 1, py + 1); y++) {
          for (let x = Math.max(0, px - 1); x <= Math.min(width - 1, px + 1); x++) {
            still = Math.max(still, filtered[y * width + x]!);
          }
        }
      }
      const margin = Math.max((1.5 * star.peak) / star.snr, 0.15 * star.peak);
      const origin: Origin = star.peak - still > margin ? "sky" : still - star.peak > margin ? "fixed" : "unknown";
      return { ...star, flux: star.flux / frames, peak: star.peak / frames, origin };
    });
  }

  private publish(result: StackResult, image: StackImage): void {
    this.results.push(result);
    this.onResult(result, image);
  }
}

function nearest(star: Pixel, list: readonly Pixel[], radius: number): boolean {
  return list.some((other) => Math.hypot(other.x - star.x, other.y - star.y) <= radius);
}

/** Counts matches after sliding one list aside, where every match is a coincidence. */
export function chanceMatches(a: readonly Pixel[], b: readonly Pixel[], radius: number): number {
  let matches = 0;
  const shifts = 12;
  for (let k = 0; k < shifts; k++) {
    const angle = (k * 2 * Math.PI) / shifts;
    const by = 25 + 5 * (k % 3);
    const moved = b.map((s) => ({ x: s.x + by * Math.cos(angle), y: s.y + by * Math.sin(angle) }));
    matches += a.filter((s) => nearest(s, moved, radius)).length;
  }
  return matches / shifts;
}

function typicalWidth(stars: readonly Detection[]): number | null {
  const widths = stars.slice(0, 15).map((s) => s.fwhm).sort((a, b) => a - b);
  return widths[widths.length >> 1] ?? null;
}
