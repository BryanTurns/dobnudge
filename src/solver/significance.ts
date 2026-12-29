/**
 * How likely a match this good is by accident.
 *
 * Suppose the detections have nothing to do with the catalog. A wrong pose still puts some
 * detections within a few pixels of a catalog star. Detection i does so with chance
 * 1 - exp(-density_i * pi * tolerance^2), where density_i is the catalog star density around it.
 * Two stars define the trial pose, so they always match and prove nothing. The chance that enough of
 * the others match follows a Poisson binomial distribution. Multiplying by the number of poses and
 * tolerances tried gives the expected number of accidental matches this good, per image.
 */

/**
 * The search accepts a pose below this expected number of accidental matches, as a power of ten.
 *
 * In 7200 images with no solution, the estimate was about ten times too cautious down to 1e-2. It was
 * only about right at 1e-4, where one image got through. Real star patterns are not fully random, so
 * the limit is set well below the rate of wrong answers that would be acceptable.
 */
export const MAX_LOG10_FALSE_MATCHES = -6;

const TOLERANCES = [1, 1.5, 2.5, 4];
const DEPTHS = [1, 2, 4, 8];

/** log10 of the chance that at least k of the independent events with these probabilities happen. */
export function log10AtLeast(k: number, probabilities: readonly number[]): number {
  if (k <= 0) return 0;
  if (k > probabilities.length) return -Infinity;
  // chance[j] is the probability of j events so far. The last entry collects "k or more".
  const chance = new Float64Array(k + 1);
  chance[0] = 1;
  for (const p of probabilities) {
    chance[k] = chance[k]! + chance[k - 1]! * p;
    for (let j = k - 1; j > 0; j--) chance[j] = chance[j]! * (1 - p) + chance[j - 1]! * p;
    chance[0]! *= 1 - p;
  }
  return Math.log10(Math.max(chance[k]!, 1e-300));
}

export interface MatchEvidence {
  /** For each detection, brightest first: distance in pixels to its catalog star, or Infinity. */
  residuals: readonly number[];
  /** For each detection, the brightness order of its catalog star among those in the frame, from 0. */
  depths: readonly number[];
  /** Detections, as centered pixels x y. */
  image: Float64Array;
  /** Catalog stars around the frame, brightest first, as centered pixels x y. */
  catalog: Float64Array;
  width: number;
  height: number;
  /** One "small" pixel unit: 1 at 1080p, larger for sharper images. */
  unit: number;
  /** Poses tried in the whole search. */
  trials: number;
}

/** log10 of the expected number of accidental matches as good as this one. */
export function log10FalseMatches(e: MatchEvidence): number {
  const n = e.residuals.length;
  const total = e.catalog.length / 2;
  const area = e.width * e.height;
  const radius = 0.15 * Math.max(e.width, e.height);
  const localArea = Math.PI * radius * radius;
  let best = 0;
  for (const depth of DEPTHS) {
    // Bright detections should match bright stars, so also try with only the brightest catalog stars.
    const m = Math.min(total, depth * n);
    const density = new Array<number>(n).fill(0);
    let inFrame = 0;
    for (let c = 0; c < m; c++) {
      const x = e.catalog[2 * c]!;
      const y = e.catalog[2 * c + 1]!;
      if (Math.abs(x) <= e.width / 2 && Math.abs(y) <= e.height / 2) inFrame++;
      for (let i = 0; i < n; i++) {
        if ((x - e.image[2 * i]!) ** 2 + (y - e.image[2 * i + 1]!) ** 2 < radius * radius) density[i]!++;
      }
    }
    for (let i = 0; i < n; i++) density[i] = Math.max(density[i]! / localArea, inFrame / area);
    for (const tolerance of TOLERANCES) {
      const limit = tolerance * e.unit;
      let matched = 0;
      for (let i = 0; i < n; i++) if (e.residuals[i]! <= limit && e.depths[i]! < m) matched++;
      if (matched < 4) continue;
      // The fit pulled the pose toward these stars, which shrinks the residuals.
      const inflated = limit * limit * (matched / (matched - 2.5));
      const chances = density.map((d) => 1 - Math.exp(-d * Math.PI * inflated)).sort((a, b) => b - a);
      best = Math.min(best, log10AtLeast(matched - 2, chances.slice(0, n - 2)));
    }
    if (m === total) break;
  }
  return best + Math.log10(e.trials * TOLERANCES.length * DEPTHS.length);
}
