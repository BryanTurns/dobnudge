import type { Mat3 } from "../types";

/** Rotation and lens, mutable while fitting. Focal length in pixels. */
export interface Pose {
  m: number[];
  focal: number;
  k1: number;
}

export interface CameraPrior {
  focal: number;
  /** Expected relative error of `focal`. */
  focalSigma: number;
  k1: number;
  k1Sigma: number;
}

/** Projects like `project` in geometry.ts, relative to the image center. Returns false behind the lens. */
export function projectCentered(pose: Pose, x: number, y: number, z: number, out: Float64Array): boolean {
  const m = pose.m;
  const cz = m[6]! * x + m[7]! * y + m[8]! * z;
  if (cz <= 0.05) return false;
  const u = (m[0]! * x + m[1]! * y + m[2]! * z) / cz;
  const v = (m[3]! * x + m[4]! * y + m[5]! * z) / cz;
  const scale = pose.focal * (1 + pose.k1 * (u * u + v * v));
  out[0] = u * scale;
  out[1] = v * scale;
  return true;
}

/** Pixel change per unit of each parameter: three small camera-axis rotations, log focal length, k1. */
function jacobian(pose: Pose, u: number, v: number, jx: Float64Array, jy: Float64Array): void {
  const r2 = u * u + v * v;
  const f = pose.focal;
  const s = 1 + pose.k1 * r2;
  const du = [-u * v, 1 + u * u, -v];
  const dv = [-1 - v * v, u * v, u];
  for (let i = 0; i < 3; i++) {
    const ds = 2 * pose.k1 * (u * du[i]! + v * dv[i]!);
    jx[i] = f * (s * du[i]! + u * ds);
    jy[i] = f * (s * dv[i]! + v * ds);
  }
  jx[3] = f * s * u;
  jy[3] = f * s * v;
  jx[4] = f * r2 * u;
  jy[4] = f * r2 * v;
}

const N = 5;

/** Inverts a symmetric positive definite 5x5 matrix, or returns false. */
function invert(a: Float64Array): boolean {
  for (let p = 0; p < N; p++) {
    const pivot = a[p * N + p]!;
    if (!(pivot > 1e-12)) return false;
    a[p * N + p] = 1;
    for (let c = 0; c < N; c++) a[p * N + c]! /= pivot;
    for (let r = 0; r < N; r++) {
      if (r === p) continue;
      const factor = a[r * N + p]!;
      a[r * N + p] = 0;
      for (let c = 0; c < N; c++) a[r * N + c]! -= factor * a[p * N + c]!;
    }
  }
  return true;
}

/**
 * Weighted least squares on pixel error, by Gauss-Newton. `sky` holds unit vectors and
 * `image` holds centered pixels. `noise` is the expected centroid error in pixels.
 * Updates the pose and returns its covariance, or null when the stars cannot fix it.
 */
export function fitPose(
  pose: Pose,
  sky: Float64Array,
  image: Float64Array,
  count: number,
  prior: CameraPrior,
  noise: number,
  iterations: number,
): Float64Array | null {
  const a = new Float64Array(N * N);
  const g = new Float64Array(N);
  const jx = new Float64Array(N);
  const jy = new Float64Array(N);
  const weight = 1 / (noise * noise);
  for (let iteration = 0; ; iteration++) {
    a.fill(0);
    g.fill(0);
    const { m, focal, k1 } = pose;
    for (let i = 0; i < count; i++) {
      const x = sky[3 * i]!;
      const y = sky[3 * i + 1]!;
      const z = sky[3 * i + 2]!;
      const cz = m[6]! * x + m[7]! * y + m[8]! * z;
      if (cz <= 0.05) return null;
      const u = (m[0]! * x + m[1]! * y + m[2]! * z) / cz;
      const v = (m[3]! * x + m[4]! * y + m[5]! * z) / cz;
      const scale = focal * (1 + k1 * (u * u + v * v));
      const ex = image[2 * i]! - u * scale;
      const ey = image[2 * i + 1]! - v * scale;
      // Cauchy weight, so a blended or wrongly matched star cannot drag the pose far.
      const w = weight / (1 + ((ex * ex + ey * ey) * weight) / 9);
      jacobian(pose, u, v, jx, jy);
      for (let r = 0; r < N; r++) {
        g[r]! += w * (jx[r]! * ex + jy[r]! * ey);
        for (let c = 0; c < N; c++) a[r * N + c]! += w * (jx[r]! * jx[c]! + jy[r]! * jy[c]!);
      }
    }
    const wf = 1 / prior.focalSigma ** 2;
    const wk = 1 / prior.k1Sigma ** 2;
    a[3 * N + 3]! += wf;
    a[4 * N + 4]! += wk;
    g[3]! += wf * Math.log(prior.focal / focal);
    g[4]! += wk * (prior.k1 - k1);
    if (!invert(a)) return null;
    if (iteration === iterations) return a;

    const step = new Float64Array(N);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) step[r]! += a[r * N + c]! * g[c]!;
    pose.m = rotate(step[0]!, step[1]!, step[2]!, m);
    pose.focal = focal * Math.exp(Math.max(-0.1, Math.min(0.1, step[3]!)));
    pose.k1 = k1 + step[4]!;
  }
}

/** Left-multiplies m by the rotation vector (x, y, z), and removes rounding drift. */
function rotate(x: number, y: number, z: number, m: number[]): number[] {
  const angle = Math.hypot(x, y, z);
  const s = angle < 1e-9 ? 1 : Math.sin(angle) / angle;
  const c = angle < 1e-9 ? 0.5 : (1 - Math.cos(angle)) / (angle * angle);
  const cos = Math.cos(angle);
  const q = [
    cos + c * x * x, c * x * y - s * z, c * x * z + s * y,
    c * x * y + s * z, cos + c * y * y, c * y * z - s * x,
    c * x * z - s * y, c * y * z + s * x, cos + c * z * z,
  ];
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++)
    for (let k = 0; k < 3; k++) out[3 * r + k] = q[3 * r]! * m[k]! + q[3 * r + 1]! * m[3 + k]! + q[3 * r + 2]! * m[6 + k]!;
  return orthonormalize(out);
}

function orthonormalize(m: number[]): number[] {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = m;
  const n = Math.hypot(a, b, c);
  const x = [a / n, b / n, c / n] as const;
  const dot = x[0] * d + x[1] * e + x[2] * f;
  const p = [d - dot * x[0], e - dot * x[1], f - dot * x[2]] as const;
  const k = Math.hypot(...p);
  const y = [p[0] / k, p[1] / k, p[2] / k] as const;
  return [...x, ...y, x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
}

export const asMat3 = (m: number[]): Mat3 => m as unknown as Mat3;

/** Expected pose error in pixels, where the ray (u, v, 1) lands. `covariance` comes from `fitPose`. */
export function poseErrorPx(pose: Pose, covariance: Float64Array, u: number, v: number): number {
  const jx = new Float64Array(N);
  const jy = new Float64Array(N);
  jacobian(pose, u, v, jx, jy);
  let sum = 0;
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) sum += covariance[r * N + c]! * (jx[r]! * jx[c]! + jy[r]! * jy[c]!);
  return Math.sqrt(sum);
}
