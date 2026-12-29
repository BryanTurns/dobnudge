/**
 * Synthetic star images for tests and the benchmark. The app does not use this.
 *
 * It shares no code with the solver: it projects with spherical trigonometry instead of matrices,
 * and blurs close stars together in pixels instead of using the solver's merged catalog.
 */
import type { DetectedStar, Pixel, RaDec } from "../types";

export type Random = () => number;

/** Small seeded generator (mulberry32). */
export function seededRandom(seed: number): Random {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(random: Random): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

export interface TrueCamera {
  width: number;
  height: number;
  focalPx: number;
  k1: number;
  center: RaDec;
  /** Position angle of image up, from north through east. */
  roll: number;
}

/** Where a sky position falls in the image, or null if it is more than 80° off axis. */
export function truePixel(camera: TrueCamera, sky: RaDec): Pixel | null {
  const { center, roll, focalPx, k1, width, height } = camera;
  const dRa = sky.ra - center.ra;
  const cosDistance = Math.sin(center.dec) * Math.sin(sky.dec) + Math.cos(center.dec) * Math.cos(sky.dec) * Math.cos(dRa);
  if (cosDistance < 0.17) return null;
  const east = Math.cos(sky.dec) * Math.sin(dRa);
  const north = Math.cos(center.dec) * Math.sin(sky.dec) - Math.sin(center.dec) * Math.cos(sky.dec) * Math.cos(dRa);
  const r = Math.hypot(east, north) / cosDistance;
  const angle = Math.atan2(east, north) - roll;
  const rPx = focalPx * r * (1 + k1 * r * r);
  // Looking up at the sky with north up, east is to the left.
  return { x: (width - 1) / 2 - rPx * Math.sin(angle), y: (height - 1) / 2 - rPx * Math.cos(angle) };
}

export interface FieldOptions {
  /** Real stars detected. Fewer come back if the visible sky does not hold that many. */
  real: number;
  /** Share of all detections that are not stars. */
  falseFraction: number;
  /** Centroid error in pixels, one sigma per axis. */
  noisePx: number;
  /** Brightness error in magnitudes, one sigma. */
  magnitudeError: number;
  /** Chance that a star bright enough to be seen is missing anyway. */
  missing: number;
  /** Share of the image hidden behind a straight edge at a random angle. */
  blocked: number;
}

export const TYPICAL_FIELD: FieldOptions = {
  real: 15,
  falseFraction: 0.2,
  noisePx: 0.6,
  magnitudeError: 0.4,
  missing: 0.15,
  blocked: 0,
};

/** A random camera: any direction and roll, portrait or landscape. */
export function randomCamera(random: Random, frame: { width: number; height: number } = { width: 1920, height: 1080 }): TrueCamera {
  const portrait = random() < 0.5;
  const { width, height } = frame;
  return {
    width: portrait ? height : width,
    height: portrait ? width : height,
    focalPx: Math.max(width, height) * (0.74 + 0.26 * random()),
    k1: 0.06 * (random() - 0.5),
    center: { ra: 2 * Math.PI * random(), dec: Math.asin(2 * random() - 1) },
    roll: 2 * Math.PI * random(),
  };
}

/** Detected stars for one image. `sky` rows are ra and dec in degrees, then magnitude. */
export function syntheticField(
  random: Random,
  camera: TrueCamera,
  sky: readonly (readonly number[])[],
  options: FieldOptions,
): { stars: DetectedStar[]; real: number } {
  const { width, height } = camera;
  const hidden = halfPlane(random, width, height, options.blocked);
  const inside = (p: Pixel) => p.x >= 0 && p.y >= 0 && p.x <= width - 1 && p.y <= height - 1 && !hidden(p);
  const blur = (2 * Math.max(width, height)) / 1920;

  const seen: DetectedStar[] = [];
  for (const [ra = 0, dec = 0, magnitude = 99] of sky) {
    const p = truePixel(camera, { ra: (ra * Math.PI) / 180, dec: (dec * Math.PI) / 180 });
    if (!p || !inside(p)) continue;
    const flux = 10 ** (-0.4 * magnitude);
    const close = seen.find((s) => Math.abs(s.x - p.x) < blur && Math.hypot(s.x - p.x, s.y - p.y) < blur);
    if (close) {
      const total = close.flux + flux;
      close.x += ((p.x - close.x) * flux) / total;
      close.y += ((p.y - close.y) * flux) / total;
      close.flux = total;
    } else seen.push({ ...p, flux });
  }

  const stars = seen
    .map((s) => {
      const corner = ((s.x - width / 2) ** 2 + (s.y - height / 2) ** 2) / ((width * width + height * height) / 4);
      return { ...s, flux: s.flux * 10 ** (-0.4 * (0.4 * corner + options.magnitudeError * gaussian(random))) };
    })
    .filter(() => random() >= options.missing)
    .sort((a, b) => b.flux - a.flux)
    .slice(0, options.real)
    .map((s) => ({ ...s, x: s.x + options.noisePx * gaussian(random), y: s.y + options.noisePx * gaussian(random) }));

  const real = stars.length;
  const fakes = Math.round((real * options.falseFraction) / (1 - options.falseFraction));
  for (let i = 0; i < fakes; i++) stars.push(randomDetection(random, width, height, stars[Math.floor(random() * real)]!.flux, hidden));
  return { stars, real };
}

export type FakeKind = "uniform" | "clumped" | "mirrored";

/** An image with no valid solution. "mirrored" flips a real field, so it clumps as real stars do. */
export function fakeField(
  random: Random,
  kind: FakeKind,
  camera: TrueCamera,
  sky: readonly (readonly number[])[],
  count: number,
): DetectedStar[] {
  const { width, height } = camera;
  if (kind === "mirrored") {
    const { stars } = syntheticField(random, camera, sky, { ...TYPICAL_FIELD, real: count, falseFraction: 0 });
    return stars.map((s) => ({ ...s, x: width - 1 - s.x }));
  }
  const nowhere = () => false;
  const clumps = Array.from({ length: 3 }, () => randomDetection(random, width, height, 1, nowhere));
  return Array.from({ length: count }, () => {
    const flux = random() ** -1.2;
    if (kind === "uniform" || random() < 0.3) return randomDetection(random, width, height, flux, nowhere);
    const clump = clumps[Math.floor(random() * 3)]!;
    const spread = 0.06 * width;
    return { x: clump.x + spread * gaussian(random), y: clump.y + spread * gaussian(random), flux };
  });
}

function randomDetection(random: Random, width: number, height: number, flux: number, hidden: (p: Pixel) => boolean): DetectedStar {
  for (;;) {
    const p = { x: random() * (width - 1), y: random() * (height - 1) };
    if (!hidden(p)) return { ...p, flux };
  }
}

/** A test for the hidden side of a random line that covers about this share of the image. */
function halfPlane(random: Random, width: number, height: number, share: number): (p: Pixel) => boolean {
  if (share <= 0) return () => false;
  const angle = 2 * Math.PI * random();
  const along = (p: Pixel) => p.x * Math.cos(angle) + p.y * Math.sin(angle);
  const samples: number[] = [];
  for (let i = 0; i < 40; i++) for (let j = 0; j < 40; j++) samples.push(along({ x: ((i + 0.5) / 40) * width, y: ((j + 0.5) / 40) * height }));
  samples.sort((a, b) => a - b);
  const edge = samples[Math.min(samples.length - 1, Math.floor(share * samples.length))]!;
  return (p) => along(p) < edge;
}
