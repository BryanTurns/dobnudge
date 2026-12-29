import type { DetectedStar, Mat3, Solution } from "../types";
import { cellIndex, getCatalog, LOOKUP_AREA, separationBucket, type Catalog } from "./catalog";
import { asMat3, fitPose, poseErrorPx, projectCentered, type CameraPrior, type Pose } from "./fit";
import { log10AtLeast, log10FalseMatches, MAX_LOG10_FALSE_MATCHES } from "./significance";

export { catalogStars, type CatalogStar } from "./stars";

export interface SolveOptions {
  /** Approximate focal length in pixels, good to about 3%. */
  focalPx?: number;
  /**
   * Digital zoom or cropping: 2 when the image shows half the usual width. Without `focalPx` or
   * `previous`, only lenses close to a phone's normal main camera times this are tried. Default 1.
   */
  zoom?: number;
  /**
   * An earlier solution from the same camera, zoom and resolution. Only its lens is reused, so it
   * stays valid after the telescope moves. It makes solving faster and lets it work with fewer stars.
   * Best taken from a solve that matched a dozen stars or more.
   */
  previous?: Solution;
  /**
   * Roughly where the camera points, for example from motion sensors. Directions within the error are
   * searched first, then the whole sky. A match must pass the same test either way.
   */
  near?: DirectionHint;
}

export interface DirectionHint {
  /** Rotates a J2000 unit vector into camera axes, like `Solution.rotation`. */
  rotation: Mat3;
  /** Largest angle in radians between this and the true rotation, about any axis, roll included. */
  maxError: number;
}

export interface SolveReport {
  /** Null when no match can be trusted. */
  solution: Solution | null;
  /** log10 of the expected number of accidental matches as good as the best one found. */
  log10FalseMatches: number;
  /** Largest expected pointing error anywhere in the frame, one sigma, in radians. */
  maxError: number;
}

/** Focal length over the long side of the image, from the full sensor width to a heavy video crop. */
const FOCAL_RATIO = 0.8;
const FOCAL_RATIO_MIN = 0.68;
const FOCAL_RATIO_MAX = 1.12;
const FOCAL_STEP = 0.012;

const MAX_DETECTIONS = 50;
const MAX_BASE_PAIRS = 60;
/** Trial poses are checked against this many of the brightest detections before the rest. */
const FIRST_CHECKS = 12;
const MIN_MATCHES = 5;
const MAX_REFINED_PER_PAIR = 40;
/** One sigma, in radians, at the worst corner. The calibrated telescope pixel can be anywhere. */
const MAX_POINTING_ERROR = (0.2 * Math.PI) / 180;
/** Leaving out any one star may not move a corner by more than this, in radians. */
const MAX_SINGLE_STAR_SHIFT = (0.3 * Math.PI) / 180;
/** Below this, a match is certainly right, so there is no point in looking for another. */
const CERTAIN_LOG10 = -8;

/** Builds the lookup tables, which otherwise happens during the first solve. */
export function prepareSolver(): void {
  getCatalog();
}

/** Works out where the camera points from the stars in one image. Null means no trustworthy match. */
export function solveStars(
  stars: readonly DetectedStar[],
  width: number,
  height: number,
  options: SolveOptions = {},
): Solution | null {
  return solveWithReport(stars, width, height, options).solution;
}

/** Like `solveStars`, and also says how sure it is. */
export function solveWithReport(
  stars: readonly DetectedStar[],
  width: number,
  height: number,
  options: SolveOptions = {},
): SolveReport {
  const image = prepareDetections(stars, width, height);
  const none: SolveReport = { solution: null, log10FalseMatches: 0, maxError: Infinity };
  if (image.length / 2 < MIN_MATCHES) return none;
  const long = Math.max(width, height);
  const zoom = options.zoom && options.zoom > 0 ? options.zoom : 1;
  const wide: CameraPrior = { focal: FOCAL_RATIO * zoom * long, focalSigma: 0.15, k1: 0, k1Sigma: 0.03 };
  const priors = [wide];
  // Corners are nearer the middle in focal lengths when zoomed in, so the same bend there needs a larger k1.
  // Sparse images can't pin that down, so the usual limit is the fallback.
  if (zoom > 1) priors.unshift({ ...wide, k1Sigma: wide.k1Sigma * zoom ** 2 });
  const { previous, focalPx } = options;
  if (focalPx && focalPx > 0) priors.unshift({ ...wide, focal: focalPx, focalSigma: 0.02 });
  if (previous && Math.max(previous.camera.width, previous.camera.height) === long) {
    const { focalPx: focal, k1 } = previous.camera;
    priors.unshift({ focal, focalSigma: 0.005, k1, k1Sigma: 0.005 });
  }
  const { near } = options;
  const useHint = near !== undefined && near.maxError > 0 && near.maxError < 2 && near.rotation.every(Number.isFinite);
  const searches = priors.flatMap((prior) => (useHint ? [{ prior, near }, { prior }] : [{ prior }]));
  let best = none;
  for (const s of searches) {
    const report = search(getCatalog(), image, width, height, s.prior, s.near, searches.length);
    if (report.log10FalseMatches < best.log10FalseMatches) best = report;
    // A certain match can still be too imprecise, perhaps because the given lens is wrong. Try the next.
    if (report.solution) return report;
  }
  return best;
}

/** Brightest first, as pixels from the image center. Drops bad values and double detections. */
function prepareDetections(stars: readonly DetectedStar[], width: number, height: number): Float64Array {
  const minGap = Math.max(4, 0.002 * Math.max(width, height));
  const kept: DetectedStar[] = [];
  const usable = stars.filter((s) => Number.isFinite(s.x) && Number.isFinite(s.y) && s.flux > 0);
  for (const s of usable.sort((a, b) => b.flux - a.flux)) {
    if (kept.length === MAX_DETECTIONS) break;
    if (kept.every((k) => Math.hypot(k.x - s.x, k.y - s.y) >= minGap)) kept.push(s);
  }
  return Float64Array.from(kept.flatMap((s) => [s.x - (width - 1) / 2, s.y - (height - 1) / 2]));
}

interface Candidate {
  hits: number;
  focal: number;
  /** Camera pair basis and sky pair basis, as rows. Their product is the rotation. */
  camera: Float64Array;
  sky: number[];
}

function search(
  catalog: Catalog,
  image: Float64Array,
  width: number,
  height: number,
  prior: CameraPrior,
  near: DirectionHint | undefined,
  searches: number,
): SolveReport {
  const n = image.length / 2;
  const long = Math.max(width, height);
  const known = prior.focalSigma < 0.1;
  const focalMin = known ? prior.focal * (1 - 2 * prior.focalSigma) : (prior.focal * FOCAL_RATIO_MIN) / FOCAL_RATIO;
  const focalMax = known ? prior.focal * (1 + 2 * prior.focalSigma) : (prior.focal * FOCAL_RATIO_MAX) / FOCAL_RATIO;
  const steps = Math.max(1, Math.ceil(Math.log(focalMax / focalMin) / FOCAL_STEP));
  const focalAt = (step: number) => focalMin * (focalMax / focalMin) ** (step / steps);

  // Pairs of detections to try, brightest first.
  const pairs: { i: number; j: number }[] = [];
  let trials = 0;
  for (let sum = 1; sum < 2 * n && pairs.length < MAX_BASE_PAIRS; sum++) {
    for (let i = Math.max(0, sum - n + 1); 2 * i < sum && pairs.length < MAX_BASE_PAIRS; i++) {
      const j = sum - i;
      const near = angleAt(image, i, j, focalMax);
      const far = angleAt(image, i, j, focalMin);
      if (near < 0.1 || far > 0.85) continue;
      pairs.push({ i, j });
      trials += 2 * (catalog.pairStart[separationBucket(far) + 1]! - catalog.pairStart[separationBucket(near)]!);
    }
  }
  if (near) {
    // Share of all rotations within the hint's error, doubled because stars are not spread evenly.
    trials *= Math.min(1, (2 * (near.maxError - Math.sin(near.maxError))) / Math.PI);
  }
  const trialsPerPair = Math.max(1, trials / Math.max(1, pairs.length));
  trials = Math.max(1, trials * searches);
  // The trace of the rotation between a trial pose and the hint gives the angle between them.
  const minTrace = near ? 1 + 2 * Math.cos(near.maxError) : -Infinity;

  const maxRank = Math.min(catalog.countBelowRank.length - 1, Math.max(25, Math.min(110, 3 * n)));
  const lookupCount = catalog.countBelowRank[maxRank]!;
  const minHits = coarseThreshold(n - 2, (lookupCount * LOOKUP_AREA) / (4 * Math.PI), trialsPerPair);

  let best: SolveReport = { solution: null, log10FalseMatches: 0, maxError: Infinity };
  const rays = new Float64Array(3 * n);
  for (const { i, j } of pairs) {
    const candidates: Candidate[] = [];
    for (let step = 0; step < steps; step++) {
      const focal = focalAt(step + 0.5);
      const from = separationBucket(angleAt(image, i, j, focalAt(step + 1)));
      const to = separationBucket(angleAt(image, i, j, focalAt(step)));
      const camera = pairBasis(image, i, j, focal);
      let others = 0;
      for (let s = 0; s < n; s++) {
        if (s === i || s === j) continue;
        const x = image[2 * s]!;
        const y = image[2 * s + 1]!;
        const at = 3 * others++;
        for (let r = 0; r < 3; r++) rays[at + r] = camera[3 * r]! * x + camera[3 * r + 1]! * y + camera[3 * r + 2]! * focal;
      }
      const hint = near ? times(camera, near.rotation) : camera;
      scan(catalog, catalog.pairStart[from]!, catalog.pairStart[to + 1]!, rays, others, lookupCount, minHits, hint, minTrace, (hits, sky) =>
        candidates.push({ hits, focal, camera, sky }),
      );
    }
    candidates.sort((a, b) => b.hits - a.hits);
    for (const c of candidates.slice(0, MAX_REFINED_PER_PAIR)) {
      const pose = refine(catalog, image, c, lookupCount, prior, long);
      if (!pose) continue;
      const report = verify(catalog, image, width, height, pose, prior, trials);
      if (report.log10FalseMatches < best.log10FalseMatches) best = report;
      if (report.solution || report.log10FalseMatches < CERTAIN_LOG10) return report;
    }
  }
  return best;
}

/** Product of two row-major 3x3 matrices. */
function times(a: ArrayLike<number>, b: ArrayLike<number>): Float64Array {
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) out[3 * r + c]! += a[3 * r + k]! * b[3 * k + c]!;
  return out;
}

/** Fewest lookup hits that leaves at most about 20 accidental candidates per pair of detections. */
function coarseThreshold(others: number, chance: number, trials: number): number {
  const chances = new Array<number>(others).fill(Math.min(0.5, chance));
  let hits = MIN_MATCHES - 2;
  while (hits < others && 10 ** log10AtLeast(hits, chances) * trials > 20) hits++;
  return hits;
}

function angleAt(image: Float64Array, i: number, j: number, focal: number): number {
  const ax = image[2 * i]!;
  const ay = image[2 * i + 1]!;
  const bx = image[2 * j]!;
  const by = image[2 * j + 1]!;
  const cross = Math.hypot((ay - by) * focal, (bx - ax) * focal, ax * by - ay * bx);
  return Math.atan2(cross, ax * bx + ay * by + focal * focal);
}

/** Orthonormal rows: toward the middle of the pair, along it, and across it. */
function pairBasis(image: Float64Array, i: number, j: number, focal: number): Float64Array {
  const [ax, ay, bx, by] = [image[2 * i]!, image[2 * i + 1]!, image[2 * j]!, image[2 * j + 1]!];
  const na = Math.hypot(ax, ay, focal);
  const nb = Math.hypot(bx, by, focal);
  const a = [ax / na, ay / na, focal / na];
  const b = [bx / nb, by / nb, focal / nb];
  const out = new Float64Array(9);
  const sum = Math.hypot(a[0]! + b[0]!, a[1]! + b[1]!, a[2]! + b[2]!);
  const diff = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
  for (let k = 0; k < 3; k++) {
    out[k] = (a[k]! + b[k]!) / sum;
    out[3 + k] = (b[k]! - a[k]!) / diff;
  }
  out[6] = out[1]! * out[5]! - out[2]! * out[4]!;
  out[7] = out[2]! * out[3]! - out[0]! * out[5]!;
  out[8] = out[0]! * out[4]! - out[1]! * out[3]!;
  return out;
}

/**
 * Lays the detections over the sky for every catalog pair in the range, both ways round, and counts
 * how many land near a catalog star. This is the hot loop. `rays` holds the other detections in the
 * basis of the detected pair. `hint` is that basis on the sky according to the direction hint.
 */
function scan(
  catalog: Catalog,
  from: number,
  to: number,
  rays: Float64Array,
  others: number,
  lookupCount: number,
  minHits: number,
  hint: Float64Array,
  minTrace: number,
  found: (hits: number, sky: number[]) => void,
): void {
  const { pairA, pairB, vectors: v, cells } = catalog;
  const [h0 = 0, h1 = 0, h2 = 0, h3 = 0, h4 = 0, h5 = 0, h6 = 0, h7 = 0, h8 = 0] = hint;
  const first = Math.min(others, FIRST_CHECKS);
  const last = 3 * others;
  for (let p = from; p < to; p++) {
    const a = 3 * pairA[p]!;
    const b = 3 * pairB[p]!;
    const ax = v[a]!, ay = v[a + 1]!, az = v[a + 2]!;
    const bx = v[b]!, by = v[b + 1]!, bz = v[b + 2]!;
    const dot = ax * bx + ay * by + az * bz;
    const is = 1 / Math.sqrt(2 + 2 * dot);
    const id = 1 / Math.sqrt(2 - 2 * dot);
    const mx = (ax + bx) * is, my = (ay + by) * is, mz = (az + bz) * is;
    let dx = (bx - ax) * id, dy = (by - ay) * id, dz = (bz - az) * id;
    let cx = my * dz - mz * dy, cy = mz * dx - mx * dz, cz = mx * dy - my * dx;
    for (let flip = 0; flip < 2; flip++) {
      let hits = 0;
      let r = 0;
      const trace = h0 * mx + h1 * my + h2 * mz + h3 * dx + h4 * dy + h5 * dz + h6 * cx + h7 * cy + h8 * cz;
      for (let end = trace >= minTrace ? 3 * first : 0; r < end; ) {
        const p0 = rays[r]!, p1 = rays[r + 1]!, p2 = rays[r + 2]!;
        const star = cells[cellIndex(p0 * mx + p1 * dx + p2 * cx, p0 * my + p1 * dy + p2 * cy, p0 * mz + p1 * dz + p2 * cz)]!;
        if (star !== 0 && star <= lookupCount) hits++;
        r += 3;
        if (r === end && end < last && hits >= 2) end = last;
      }
      if (hits >= minHits) found(hits, [mx, my, mz, dx, dy, dz, cx, cy, cz]);
      dx = -dx, dy = -dy, dz = -dz, cx = -cx, cy = -cy, cz = -cz;
    }
  }
}

/** Fits the pose to the stars the lookup found, with a shrinking tolerance. */
function refine(
  catalog: Catalog,
  image: Float64Array,
  { camera, sky: basis, focal }: Candidate,
  lookupCount: number,
  prior: CameraPrior,
  long: number,
): Pose | null {
  const n = image.length / 2;
  const unit = Math.max(1, long / 1920);
  const inverse = [0, 3, 6, 1, 4, 7, 2, 5, 8].map((k) => camera[k]!);
  const m = [...times(inverse, basis)];
  const pose: Pose = { m, focal, k1: prior.k1 };
  const sky = new Float64Array(3 * n);
  const pixels = new Float64Array(2 * n);
  const out = new Float64Array(2);
  const { vectors: v, cells } = catalog;
  let count = 0;
  for (const tolerance of [25, 12, 6, 4]) {
    count = 0;
    const limit = (tolerance * unit) ** 2;
    for (let s = 0; s < n; s++) {
      const px = image[2 * s]!;
      const py = image[2 * s + 1]!;
      const undo = 1 - (pose.k1 * (px * px + py * py)) / (pose.focal * pose.focal);
      const x = px * undo;
      const y = py * undo;
      const q = pose.m;
      const f = pose.focal;
      const star = cells[cellIndex(q[0]! * x + q[3]! * y + q[6]! * f, q[1]! * x + q[4]! * y + q[7]! * f, q[2]! * x + q[5]! * y + q[8]! * f)]!;
      if (star === 0 || star > lookupCount) continue;
      const at = 3 * (star - 1);
      if (!projectCentered(pose, v[at]!, v[at + 1]!, v[at + 2]!, out)) continue;
      if ((out[0]! - px) ** 2 + (out[1]! - py) ** 2 > limit) continue;
      for (let k = 0; k < 3; k++) sky[3 * count + k] = v[at + k]!;
      pixels[2 * count] = px;
      pixels[2 * count + 1] = py;
      count++;
    }
    if (count < MIN_MATCHES - 1) return null;
    if (tolerance > 4 && !fitPose(pose, sky, pixels, count, prior, tolerance * unit * 0.3, 2)) return null;
  }
  return pose;
}

/** Matches against the full catalog, fits once more and applies the acceptance tests. */
function verify(
  catalog: Catalog,
  image: Float64Array,
  width: number,
  height: number,
  pose: Pose,
  prior: CameraPrior,
  trials: number,
): SolveReport {
  const n = image.length / 2;
  const unit = Math.max(1, Math.max(width, height) / 1920);
  const limit = 4 * unit;
  const rejected: SolveReport = { solution: null, log10FalseMatches: 0, maxError: Infinity };
  let covariance: Float64Array | null = null;
  let noise = unit;
  let match = matchAll(catalog, image, width, height, pose, limit);
  for (let round = 0; round < 3; round++) {
    if (match.count < MIN_MATCHES) return rejected;
    noise = Math.max(0.7 * unit, match.rms / Math.SQRT2);
    covariance = fitPose(pose, match.sky, match.pixels, match.count, prior, noise, 3);
    if (!covariance) return rejected;
    match = matchAll(catalog, image, width, height, pose, limit);
  }
  if (match.count < MIN_MATCHES || !covariance) return rejected;

  const significance = log10FalseMatches({ ...match, image, width, height, unit, trials });
  let worst = 0;
  for (const x of [-1, 0, 1])
    for (const y of [-1, 0, 1])
      worst = Math.max(worst, poseErrorPx(pose, covariance, (x * width) / 2 / pose.focal, (y * height) / 2 / pose.focal));
  const maxError = worst / pose.focal;
  const accepted =
    significance <= MAX_LOG10_FALSE_MATCHES &&
    maxError <= MAX_POINTING_ERROR &&
    Math.abs(pose.k1 - prior.k1) < 4 * prior.k1Sigma &&
    singleStarShift(match, pose, prior, noise, width, height) <= MAX_SINGLE_STAR_SHIFT;
  return {
    solution: accepted
      ? {
          camera: { width, height, focalPx: pose.focal, k1: pose.k1 },
          rotation: asMat3(pose.m),
          matchedStars: match.count,
          rmsPx: match.rms,
        }
      : null,
    log10FalseMatches: significance,
    maxError,
  };
}

/**
 * How far a corner moves, in radians, when the most influential star is left out. With few stars, one
 * false detection close to a catalog star can fit well and still bend the lens model.
 */
function singleStarShift(
  match: { sky: Float64Array; pixels: Float64Array; count: number },
  pose: Pose,
  prior: CameraPrior,
  noise: number,
  width: number,
  height: number,
): number {
  if (match.count > 15) return 0;
  const last = match.count - 1;
  const sky = new Float64Array(3 * match.count);
  const pixels = new Float64Array(2 * match.count);
  const out = new Float64Array(2);
  const corners = [-1, 1].flatMap((sx) =>
    [-1, 1].map((sy) => {
      const x = (sx * width) / 2;
      const y = (sy * height) / 2;
      let undo = 1;
      for (let i = 0; i < 5; i++) undo = 1 / (1 + (pose.k1 * (x * x + y * y) * undo * undo) / pose.focal ** 2);
      const m = pose.m;
      const ray = [0, 1, 2].map((c) => m[c]! * x * undo + m[3 + c]! * y * undo + m[6 + c]! * pose.focal);
      return { x, y, ray };
    }),
  );
  let worst = 0;
  for (let skip = 0; skip <= last; skip++) {
    // Overwrite the skipped star with the last one, and fit one fewer.
    sky.set(match.sky);
    pixels.set(match.pixels);
    sky.copyWithin(3 * skip, 3 * last);
    pixels.copyWithin(2 * skip, 2 * last);
    const trial = { ...pose };
    if (!fitPose(trial, sky, pixels, last, prior, noise, 3)) return Infinity;
    for (const { x, y, ray } of corners) {
      if (!projectCentered(trial, ray[0]!, ray[1]!, ray[2]!, out)) return Infinity;
      worst = Math.max(worst, Math.hypot(out[0]! - x, out[1]! - y) / pose.focal);
    }
  }
  return worst;
}

/** Pairs each detection with its nearest catalog star, one to one. */
function matchAll(catalog: Catalog, image: Float64Array, width: number, height: number, pose: Pose, limit: number) {
  const n = image.length / 2;
  const { vectors: v, magnitudes, countBelowRank } = catalog;
  const count = countBelowRank[Math.min(countBelowRank.length - 1, Math.max(60, 6 * n))]!;
  const margin = 0.15 * Math.max(width, height);
  const out = new Float64Array(2);
  const near: { x: number; y: number; star: number }[] = [];
  for (let star = 0; star < count; star++) {
    if (!projectCentered(pose, v[3 * star]!, v[3 * star + 1]!, v[3 * star + 2]!, out)) continue;
    const [x = 0, y = 0] = out;
    if (Math.abs(x) < width / 2 + margin && Math.abs(y) < height / 2 + margin) near.push({ x, y, star });
  }
  near.sort((a, b) => magnitudes[a.star]! - magnitudes[b.star]!);

  const residuals = new Array<number>(n).fill(Infinity);
  const depths = new Array<number>(n).fill(Infinity);
  const owner = new Map<number, number>();
  for (let i = 0; i < n; i++) {
    let best = limit;
    let which = -1;
    for (let c = 0; c < near.length; c++) {
      const d = Math.hypot(near[c]!.x - image[2 * i]!, near[c]!.y - image[2 * i + 1]!);
      if (d < best) (best = d), (which = c);
    }
    if (which < 0) continue;
    const other = owner.get(which);
    if (other !== undefined) {
      if (residuals[other]! <= best) continue;
      residuals[other] = depths[other] = Infinity;
    }
    owner.set(which, i);
    residuals[i] = best;
    depths[i] = which;
  }

  const sky = new Float64Array(3 * owner.size);
  const pixels = new Float64Array(2 * owner.size);
  let matched = 0;
  let sum = 0;
  for (const [c, i] of owner) {
    const at = 3 * near[c]!.star;
    for (let k = 0; k < 3; k++) sky[3 * matched + k] = v[at + k]!;
    pixels[2 * matched] = image[2 * i]!;
    pixels[2 * matched + 1] = image[2 * i + 1]!;
    sum += residuals[i]! ** 2;
    matched++;
  }
  return {
    count: matched,
    rms: matched ? Math.sqrt(sum / matched) : 0,
    sky,
    pixels,
    residuals,
    depths,
    catalog: Float64Array.from(near.flatMap((s) => [s.x, s.y])),
  };
}
