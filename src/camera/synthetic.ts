/** Made-up video frames with known stars, for tests. Not part of the app. */
import type { Pixel } from "../types";
import { assumedOptics, motionMap, type Motion } from "./stack";

export interface Scene {
  width: number;
  height: number;
  /** Peak height above the sky, in 8-bit codes before rounding. */
  stars: (Pixel & { peak: number })[];
  /** Same, but fixed to the sensor. `sigma` 0 is a single pixel. */
  fixed?: (Pixel & { peak: number; sigma: number })[];
  sky?: number;
  /** Extra sky brightness from the left edge to the right one, in codes. */
  gradient?: number;
  noise?: number;
  /** Pixels per noise blob. Above 1 imitates noise reduction and compression. */
  blotch?: number;
  starSigma?: number;
  /** Paints foreground over the sky, in codes. Return null for open sky. */
  foreground?: (x: number, y: number) => number | null;
}

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(next: () => number): () => number {
  return () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
}

/** Drawing from a table is much quicker than computing each value. */
const NORMAL = Float32Array.from({ length: 1 << 18 }, gaussian(random(12345)));

export function scatter(count: number, width: number, height: number, seed: number, apart = 18): Pixel[] {
  const next = random(seed);
  const points: Pixel[] = [];
  while (points.length < count) {
    const p = { x: 20 + next() * (width - 40), y: 20 + next() * (height - 40) };
    if (points.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > apart)) points.push(p);
  }
  return points;
}

/** Draws one 8-bit video frame. */
export function render(scene: Scene, seed: number, motion?: Motion): Uint8ClampedArray {
  const { width, height } = scene;
  const values = new Float32Array(width * height);
  const sky = scene.sky ?? 12;
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) values[i] = sky + ((scene.gradient ?? 0) * x) / width;
  }
  const draw = (x: number, y: number, peak: number, sigma: number) => {
    const reach = Math.ceil(sigma * 4);
    for (let v = Math.max(0, Math.round(y) - reach); v <= Math.min(height - 1, Math.round(y) + reach); v++) {
      for (let u = Math.max(0, Math.round(x) - reach); u <= Math.min(width - 1, Math.round(x) + reach); u++) {
        values[v * width + u]! += sigma === 0 ? peak : peak * Math.exp(-((u - x) ** 2 + (v - y) ** 2) / (2 * sigma * sigma));
      }
    }
  };
  const map = motion ? motionMap(assumedOptics(width, height), motion) : (p: Pixel) => p;
  for (const star of scene.stars) {
    const p = map(star);
    draw(p.x, p.y, star.peak, scene.starSigma ?? 1.1);
  }
  if (scene.foreground) {
    for (let i = 0; i < values.length; i++) {
      const v = scene.foreground(i % width, Math.floor(i / width));
      if (v !== null) values[i] = v;
    }
  }
  for (const spot of scene.fixed ?? []) draw(Math.round(spot.x), Math.round(spot.y), spot.peak, spot.sigma);

  const next = random(seed);
  const noise = scene.noise ?? 2;
  const blotch = scene.blotch ?? 1;
  const nx = Math.ceil(width / blotch);
  const grid = Float32Array.from({ length: nx * Math.ceil(height / blotch) }, () => NORMAL[(next() * NORMAL.length) | 0]! * noise);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const v = values[i]! + grid[Math.floor(y / blotch) * nx + Math.floor(x / blotch)]!;
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = 255;
    }
  }
  return rgba;
}
