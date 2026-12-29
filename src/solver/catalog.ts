import { toVector } from "../geometry";
import rows from "./data/stars.json";

/** Stars closer than this blur into one at about 2 arcminutes per pixel. */
const BLEND_RADIUS = (3 / 60) * (Math.PI / 180);
const FAINTEST = 6;
/** A 30° circle covers about as much sky as one phone image. */
const RANK_RADIUS = Math.PI / 6;

const PAIR_MAX_RANK = 30;
const PAIR_MIN_SEPARATION = (5 * Math.PI) / 180;
const PAIR_MAX_SEPARATION = (50 * Math.PI) / 180;
const BUCKETS_PER_RADIAN = 5000;

const CELLS = 360;
/** Generous, because a trial pose ignores distortion and steps through focal lengths. */
const LOOKUP_RADIUS = (0.5 * Math.PI) / 180;
export const LOOKUP_AREA = Math.PI * LOOKUP_RADIUS ** 2;

/**
 * Stars ordered by local rank: the number of brighter stars within RANK_RADIUS.
 * Taking the first N therefore gives an even depth over the sky, including sparse areas.
 */
export interface Catalog {
  count: number;
  /** Unit vectors, x y z for each star. */
  vectors: Float64Array;
  magnitudes: Float32Array;
  /** `countBelowRank[r]` stars have a rank below r. */
  countBelowRank: Int32Array;
  /** Star pairs in order of separation. Bucket b holds pairs pairStart[b] to pairStart[b + 1]. */
  pairA: Uint16Array;
  pairB: Uint16Array;
  pairStart: Int32Array;
  /** Cube map of the lowest-ranked star near each cell, plus one. Zero is empty. */
  cells: Uint16Array;
}

export type StarRow = readonly number[]; // ra and dec in degrees, magnitude

let shared: Catalog | undefined;

export function getCatalog(): Catalog {
  return (shared ??= buildCatalog(rows));
}

/** Merges close stars into one with their total light, at the light-weighted center. */
export function blendStars(stars: readonly StarRow[], radius: number): { v: [number, number, number]; mag: number }[] {
  const groups: { v: [number, number, number]; center: readonly number[]; flux: number }[] = [];
  const byBand = new Map<number, number[]>();
  const band = (z: number) => Math.floor(Math.asin(Math.max(-1, Math.min(1, z))) / radius);
  const minDot = Math.cos(radius);
  for (const [ra = 0, dec = 0, mag = 99] of [...stars].sort((a, b) => a[2]! - b[2]!)) {
    const v = toVector({ ra: (ra * Math.PI) / 180, dec: (dec * Math.PI) / 180 });
    const flux = 10 ** (-0.4 * mag);
    const b = band(v[2]);
    let merged = false;
    for (let near = b - 1; near <= b + 1 && !merged; near++) {
      for (const i of byBand.get(near) ?? []) {
        const g = groups[i]!;
        if (g.center[0]! * v[0] + g.center[1]! * v[1] + g.center[2]! * v[2] < minDot) continue;
        for (let k = 0; k < 3; k++) g.v[k] = g.v[k]! + flux * v[k]!;
        g.flux += flux;
        merged = true;
        break;
      }
    }
    if (merged) continue;
    const list = byBand.get(b);
    if (list) list.push(groups.length);
    else byBand.set(b, [groups.length]);
    groups.push({ v: [v[0] * flux, v[1] * flux, v[2] * flux], center: v, flux });
  }
  return groups.map(({ v, flux }) => {
    const n = Math.hypot(...v);
    return { v: [v[0] / n, v[1] / n, v[2] / n], mag: -2.5 * Math.log10(flux) };
  });
}

export function buildCatalog(stars: readonly StarRow[]): Catalog {
  const blended = blendStars(stars, BLEND_RADIUS)
    .filter((s) => s.mag <= FAINTEST)
    .sort((a, b) => a.mag - b.mag);
  const minDot = Math.cos(RANK_RADIUS);
  const flat = Float64Array.from(blended.flatMap((s) => s.v));
  const ranked = blended.map((s, i) => {
    let rank = 0;
    const [x, y, z] = s.v;
    for (let j = 0; j < 3 * i; j += 3) if (flat[j]! * x + flat[j + 1]! * y + flat[j + 2]! * z > minDot) rank++;
    return { ...s, rank };
  });
  ranked.sort((a, b) => a.rank - b.rank || a.mag - b.mag);

  const count = ranked.length;
  const vectors = Float64Array.from(ranked.flatMap((s) => s.v));
  const countBelowRank = new Int32Array(ranked[count - 1]!.rank + 2);
  for (const s of ranked) countBelowRank[s.rank + 1]!++;
  for (let r = 1; r < countBelowRank.length; r++) countBelowRank[r]! += countBelowRank[r - 1]!;

  return {
    count,
    vectors,
    magnitudes: Float32Array.from(ranked, (s) => s.mag),
    countBelowRank,
    ...buildPairs(vectors, countBelowRank[PAIR_MAX_RANK]!),
    cells: buildCells(vectors, count),
  };
}

function buildPairs(v: Float64Array, stars: number) {
  const pairStart = new Int32Array(Math.ceil(PAIR_MAX_SEPARATION * BUCKETS_PER_RADIAN) + 2);
  const found: number[] = [];
  const maxDot = Math.cos(PAIR_MIN_SEPARATION);
  const minDot = Math.cos(PAIR_MAX_SEPARATION);
  for (let a = 0; a < stars; a++) {
    for (let b = a + 1; b < stars; b++) {
      const dot = v[3 * a]! * v[3 * b]! + v[3 * a + 1]! * v[3 * b + 1]! + v[3 * a + 2]! * v[3 * b + 2]!;
      if (dot > maxDot || dot < minDot) continue;
      const bucket = separationBucket(Math.acos(dot));
      found.push(a, b, bucket);
      pairStart[bucket + 1]!++;
    }
  }
  for (let i = 1; i < pairStart.length; i++) pairStart[i]! += pairStart[i - 1]!;
  const next = pairStart.slice();
  const pairA = new Uint16Array(found.length / 3);
  const pairB = new Uint16Array(found.length / 3);
  for (let i = 0; i < found.length; i += 3) {
    const slot = next[found[i + 2]!]!++;
    pairA[slot] = found[i]!;
    pairB[slot] = found[i + 1]!;
  }
  return { pairA, pairB, pairStart };
}

export function separationBucket(radians: number): number {
  const clamped = Math.max(PAIR_MIN_SEPARATION, Math.min(PAIR_MAX_SEPARATION, radians));
  return Math.floor(clamped * BUCKETS_PER_RADIAN);
}

/** Cell of a direction. Its length does not matter. */
export function cellIndex(x: number, y: number, z: number): number {
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face: number, major: number, s: number, t: number;
  if (ax >= ay && ax >= az) (face = x > 0 ? 0 : 1), (major = ax), (s = y), (t = z);
  else if (ay >= az) (face = y > 0 ? 2 : 3), (major = ay), (s = x), (t = z);
  else (face = z > 0 ? 4 : 5), (major = az), (s = x), (t = y);
  const i = Math.min(CELLS - 1, ((s / major + 1) * (CELLS / 2)) | 0);
  const j = Math.min(CELLS - 1, ((t / major + 1) * (CELLS / 2)) | 0);
  return (face * CELLS + j) * CELLS + i;
}

function buildCells(v: Float64Array, count: number): Uint16Array {
  const cells = new Uint16Array(6 * CELLS * CELLS);
  const minDot = Math.cos(LOOKUP_RADIUS);
  // Last to first, so the lowest rank wins where stars overlap.
  for (let star = count - 1; star >= 0; star--) {
    for (let face = 0; face < 6; face++) {
      const axis = face >> 1;
      const sign = face & 1 ? -1 : 1;
      const [sAxis, tAxis] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
      const major = sign * v[3 * star + axis]!;
      if (major < 0.5) continue;
      const vs = v[3 * star + sAxis]!;
      const vt = v[3 * star + tAxis]!;
      const s0 = (vs / major + 1) * (CELLS / 2);
      const t0 = (vt / major + 1) * (CELLS / 2);
      const reach = (LOOKUP_RADIUS * CELLS) / 2 / (major * major) + 1;
      for (let j = Math.max(0, Math.floor(t0 - reach)); j <= Math.min(CELLS - 1, t0 + reach); j++) {
        for (let i = Math.max(0, Math.floor(s0 - reach)); i <= Math.min(CELLS - 1, s0 + reach); i++) {
          const s = (2 * (i + 0.5)) / CELLS - 1;
          const t = (2 * (j + 0.5)) / CELLS - 1;
          if ((major + s * vs + t * vt) / Math.hypot(1, s, t) >= minDot) cells[(face * CELLS + j) * CELLS + i] = star + 1;
        }
      }
    }
  }
  return cells;
}
