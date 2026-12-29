import type { Frame, Pixel } from "../types";

/**
 * A small turn of the camera as a rotation vector (radians, camera axes). Both
 * the drifting sky and a wobbling scope turn the view, which shifts the middle
 * of the image and also twists and stretches the edges.
 */
export interface Motion {
  x: number;
  y: number;
  z: number;
}

export interface Optics {
  width: number;
  height: number;
  focalPx: number;
}

export const NO_MOTION: Motion = { x: 0, y: 0, z: 0 };

/** Assumes the 1x lens's 65° across the long side. An error of 20% moves the corners by well under a pixel. */
export function assumedOptics(width: number, height: number): Optics {
  return { width, height, focalPx: Math.max(width, height) / 2 / Math.tan((65 / 2) * (Math.PI / 180)) };
}

/** Homography taking reference pixels to where the same sky falls after `motion`. */
function homography({ width, height, focalPx: f }: Optics, { x, y, z }: Motion): number[] {
  const angle = Math.hypot(x, y, z);
  const s = angle < 1e-9 ? 1 : Math.sin(angle) / angle;
  const c = angle < 1e-6 ? 0.5 : (1 - Math.cos(angle)) / (angle * angle);
  const r = [
    1 - c * (y * y + z * z), c * x * y - s * z, c * x * z + s * y,
    c * x * y + s * z, 1 - c * (x * x + z * z), c * y * z - s * x,
    c * x * z - s * y, c * y * z + s * x, 1 - c * (x * x + y * y),
  ] as const;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const [g, h] = [r[6] / f, r[7] / f];
  const i = r[8] - g * cx - h * cy;
  return [
    r[0] + cx * g, r[1] + cx * h, r[2] * f - r[0] * cx - r[1] * cy + cx * i,
    r[3] + cy * g, r[4] + cy * h, r[5] * f - r[3] * cx - r[4] * cy + cy * i,
    g, h, i,
  ];
}

/** Returns a function mapping reference pixels to pixels of the moved image. */
export function motionMap(optics: Optics, motion: Motion): (p: Pixel) => Pixel {
  const h = homography(optics, motion);
  return ({ x, y }) => {
    const w = h[6]! * x + h[7]! * y + h[8]!;
    return { x: (h[0]! * x + h[1]! * y + h[2]!) / w, y: (h[3]! * x + h[4]! * y + h[5]!) / w };
  };
}

/** The furthest any part of the image moves, in pixels. */
export function largestShift(optics: Optics, motion: Motion): number {
  const map = motionMap(optics, motion);
  let largest = 0;
  for (const x of [0, optics.width - 1]) {
    for (const y of [0, optics.height - 1]) {
      const to = map({ x, y });
      largest = Math.max(largest, Math.hypot(to.x - x, to.y - y));
    }
  }
  return largest;
}

/** Adds `source` to `sum`, undoing `motion`. Edges without data repeat the nearest pixel. */
export function addAligned(sum: Float32Array, source: Float32Array, optics: Optics, motion: Motion): void {
  const { width, height } = optics;
  if (largestShift(optics, motion) < 0.02) {
    for (let i = 0; i < sum.length; i++) sum[i]! += source[i]!;
    return;
  }
  const h = homography(optics, motion) as [number, number, number, number, number, number, number, number, number];
  const maxX = width - 1.001;
  const maxY = height - 1.001;
  for (let y = 0; y < height; y++) {
    let u = h[1] * y + h[2];
    let v = h[4] * y + h[5];
    let w = h[7] * y + h[8];
    for (let x = 0, out = y * width; x < width; x++, out++) {
      let sx = u / w;
      let sy = v / w;
      u += h[0];
      v += h[3];
      w += h[6];
      sx = sx < 0 ? 0 : sx > maxX ? maxX : sx;
      sy = sy < 0 ? 0 : sy > maxY ? maxY : sy;
      const ix = sx | 0;
      const iy = sy | 0;
      const fx = sx - ix;
      const fy = sy - iy;
      const p = iy * width + ix;
      const top = source[p]! + (source[p + 1]! - source[p]!) * fx;
      const bottom = source[p + width]! + (source[p + width + 1]! - source[p + width]!) * fx;
      sum[out]! += top + (bottom - top) * fy;
    }
  }
}

/** Averages frames, undoing each one's motion relative to the first. */
export function stackFrames(frames: readonly Frame[], motions?: readonly Motion[], optics?: Optics): Frame {
  const first = frames[0];
  if (!first) throw new Error("Nothing to stack");
  const { width, height } = first;
  const data = new Float32Array(width * height);
  frames.forEach((frame, i) => {
    if (frame.width !== width || frame.height !== height) throw new Error("Frames differ in size");
    addAligned(data, frame.data, optics ?? assumedOptics(width, height), motions?.[i] ?? NO_MOTION);
  });
  for (let i = 0; i < data.length; i++) data[i]! /= frames.length;
  return { width, height, data };
}

export interface MotionEstimate {
  motion: Motion;
  matches: number;
  rmsPx: number;
}

type Spot = Pixel & { flux: number };

/**
 * Finds the camera motion that carries `reference` stars onto `current` ones,
 * searching around `prior`. Returns null when no motion is convincing.
 */
export function estimateMotion(
  reference: readonly Spot[],
  current: readonly Spot[],
  optics: Optics,
  prior: Motion = NO_MOTION,
): MotionEstimate | null {
  const brightest = (spots: readonly Spot[]) => [...spots].sort((a, b) => b.flux - a.flux).slice(0, 60);
  const from = brightest(reference);
  const to = brightest(current);
  const map = motionMap(optics, prior);
  const reach = 0.05 * Math.max(optics.width, optics.height);
  const offsets: Pixel[] = [];
  for (const star of from) {
    const p = map(star);
    for (const spot of to) {
      const d = { x: spot.x - p.x, y: spot.y - p.y };
      if (Math.hypot(d.x, d.y) < reach) offsets.push(d);
    }
  }

  const center = { x: (optics.width - 1) / 2, y: (optics.height - 1) / 2 };
  const moved = map(center);
  /** The offset at which things fixed to the sensor or the ground would line up. */
  const still = { x: center.x - moved.x, y: center.y - moved.y };
  const cluster = (skipStill: boolean) => {
    let best: Pixel[] = [];
    for (const a of offsets) {
      if (skipStill && Math.hypot(a.x - still.x, a.y - still.y) < 3) continue;
      const near = offsets.filter((b) => Math.hypot(a.x - b.x, a.y - b.y) < 2);
      if (near.length > best.length) best = near;
    }
    return best;
  };
  const mean = (points: Pixel[]) => ({
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  });

  let group = cluster(false);
  if (group.length < 3) return null;
  let shift = mean(group);
  if (Math.hypot(shift.x - still.x, shift.y - still.y) < 1.5) {
    // Hot pixels and lights agree on "no motion". Prefer a second group that moved together: the sky.
    const moving = cluster(true);
    if (moving.length >= 5 && moving.length >= group.length / 4) {
      group = moving;
      shift = mean(group);
    }
  }
  if (Math.hypot(shift.x, shift.y) > 6 && group.length < 4) return null;

  const f = optics.focalPx;
  let motion: Motion = { x: prior.x - shift.y / f, y: prior.y + shift.x / f, z: prior.z };
  let matches = 0;
  let rmsPx = 0;
  for (const tolerance of [3, 2.5, 2, 1.5, 1.5, 1.5]) {
    const at = motionMap(optics, motion);
    const pairs: { u: number; v: number; dx: number; dy: number }[] = [];
    for (const star of from) {
      const p = at(star);
      let best: { dx: number; dy: number } | null = null;
      let distance = tolerance;
      for (const spot of to) {
        const d = Math.hypot(spot.x - p.x, spot.y - p.y);
        if (d < distance) {
          distance = d;
          best = { dx: spot.x - p.x, dy: spot.y - p.y };
        }
      }
      if (best) pairs.push({ u: (p.x - center.x) / f, v: (p.y - center.y) / f, ...best });
    }
    matches = pairs.length;
    if (matches < 3) return null;
    rmsPx = Math.sqrt(pairs.reduce((sum, p) => sum + p.dx ** 2 + p.dy ** 2, 0) / matches);
    const step = solveRotation(pairs, f);
    if (!step) return null;
    motion = { x: motion.x + step.x, y: motion.y + step.y, z: motion.z + step.z };
  }
  return { motion, matches, rmsPx };
}

/** Least-squares small rotation that explains the leftover offsets. */
function solveRotation(pairs: { u: number; v: number; dx: number; dy: number }[], f: number): Motion | null {
  let [xx, xy, xz, yy, yz, zz, bx, by, bz] = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const { u, v, dx, dy } of pairs) {
    for (const [a, b, c, d] of [
      [-u * v, 1 + u * u, -v, dx / f],
      [-(1 + v * v), u * v, u, dy / f],
    ] as const) {
      xx += a * a;
      xy += a * b;
      xz += a * c;
      yy += b * b;
      yz += b * c;
      zz += c * c;
      bx += a * d;
      by += b * d;
      bz += c * d;
    }
  }
  // A few stars close together can't fix the roll, so lean gently towards no change.
  zz += 1e-3 * pairs.length;
  const det = xx * (yy * zz - yz * yz) - xy * (xy * zz - yz * xz) + xz * (xy * yz - yy * xz);
  if (Math.abs(det) < 1e-12) return null;
  return {
    x: (bx * (yy * zz - yz * yz) - xy * (by * zz - yz * bz) + xz * (by * yz - yy * bz)) / det,
    y: (xx * (by * zz - yz * bz) - bx * (xy * zz - yz * xz) + xz * (xy * bz - by * xz)) / det,
    z: (xx * (yy * bz - by * yz) - xy * (xy * bz - by * xz) + bx * (xy * yz - yy * xz)) / det,
  };
}
