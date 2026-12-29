import type { Mat3, Vec3 } from "../types";

export const DEG = Math.PI / 180;
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** w, x, y, z. */
export type Quat = readonly [number, number, number, number];

export function apply(m: Mat3, [x, y, z]: Vec3): Vec3 {
  return [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
}

export function transpose(m: Mat3): Mat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** The product, so `multiply(a, b, c)` applies c first. */
export function multiply(...matrices: readonly Mat3[]): Mat3 {
  return matrices.reduce((a, b) => {
    const [x, y, z] = transpose3(b).map((column) => apply(a, column)) as [Vec3, Vec3, Vec3];
    return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  }, IDENTITY);
}

const transpose3 = (m: Mat3): [Vec3, Vec3, Vec3] => [
  [m[0], m[3], m[6]],
  [m[1], m[4], m[7]],
  [m[2], m[5], m[8]],
];

/** Turns counterclockwise seen from the tip of the z axis. */
export function rotateZ(angle: number): Mat3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const angleBetween = (a: Vec3, b: Vec3) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));

/** Wraps an angle to -π..π. */
export function wrap(angle: number): number {
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}

/** Smallest rotation that takes unit vector `from` to `to`, at most `limit` radians of it. */
export function rotationBetween(from: Vec3, to: Vec3, limit = Math.PI): Mat3 {
  const axis = cross(from, to);
  const length = Math.hypot(...axis);
  if (length < 1e-12) return IDENTITY;
  return rotationAbout([axis[0] / length, axis[1] / length, axis[2] / length], Math.min(limit, angleBetween(from, to)));
}

function rotationAbout([x, y, z]: Vec3, angle: number): Mat3 {
  const s = Math.sin(angle / 2);
  return fromQuat([Math.cos(angle / 2), x * s, y * s, z * s]);
}

export function rotationAngle(m: Mat3): number {
  return Math.atan2(Math.hypot(m[7] - m[5], m[2] - m[6], m[3] - m[1]), m[0] + m[4] + m[8] - 1);
}

/** The same rotation, stopped at `limit` radians. */
export function limitRotation(m: Mat3, limit: number): Mat3 {
  return rotationAngle(m) <= limit ? m : fromQuat(slerp([1, 0, 0, 0], toQuat(m), limit / rotationAngle(m)));
}

export function fromQuat([w, x, y, z]: Quat): Mat3 {
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
  ];
}

export function toQuat(m: Mat3): Quat {
  const [a, b, c, d, e, f, g, h, i] = m;
  let q: [number, number, number, number];
  // Start from the largest component, so nothing is divided by a value near zero.
  if (a + e + i > 0) q = [1 + a + e + i, h - f, c - g, d - b];
  else if (a >= e && a >= i) q = [h - f, 1 + a - e - i, b + d, c + g];
  else if (e >= i) q = [c - g, b + d, 1 - a + e - i, f + h];
  else q = [d - b, c + g, f + h, 1 - a - e + i];
  const n = Math.hypot(...q);
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n];
}

export function quatAngle(a: Quat, b: Quat): number {
  const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
  return 2 * Math.acos(Math.min(1, d));
}

/** From a to b the short way round. */
export function slerp(a: Quat, b: Quat, amount: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = d < 0 ? -1 : 1;
  d = Math.min(1, Math.abs(d));
  const angle = Math.acos(d);
  const s = Math.sin(angle);
  const p = s < 1e-6 ? 1 - amount : Math.sin((1 - amount) * angle) / s;
  const q = sign * (s < 1e-6 ? amount : Math.sin(amount * angle) / s);
  const out = [p * a[0] + q * b[0], p * a[1] + q * b[1], p * a[2] + q * b[2], p * a[3] + q * b[3]] as const;
  const n = Math.hypot(...out);
  return [out[0] / n, out[1] / n, out[2] / n, out[3] / n];
}
