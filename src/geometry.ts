import type { CameraModel, Pixel, RaDec, Solution, Vec3 } from "./types";

export function toVector({ ra, dec }: RaDec): Vec3 {
  const c = Math.cos(dec);
  return [c * Math.cos(ra), c * Math.sin(ra), Math.sin(dec)];
}

export function toRaDec([x, y, z]: Vec3): RaDec {
  const ra = Math.atan2(y, x);
  return { ra: ra < 0 ? ra + 2 * Math.PI : ra, dec: Math.atan2(z, Math.hypot(x, y)) };
}

/** Angle between two directions. Stays accurate for very small angles. */
export function separation(a: RaDec, b: RaDec): number {
  const [ax, ay, az] = toVector(a);
  const [bx, by, bz] = toVector(b);
  const cross = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
  return Math.atan2(cross, ax * bx + ay * by + az * bz);
}

/** Projects a direction in camera axes, or returns null if it is behind the lens. */
export function project(camera: CameraModel, [x, y, z]: Vec3): Pixel | null {
  if (z <= 0) return null;
  const u = x / z;
  const v = y / z;
  const scale = camera.focalPx * (1 + camera.k1 * (u * u + v * v));
  return { x: (camera.width - 1) / 2 + u * scale, y: (camera.height - 1) / 2 + v * scale };
}

/** Inverse of `project`, as a unit vector in camera axes. */
export function unproject(camera: CameraModel, pixel: Pixel): Vec3 {
  const du = (pixel.x - (camera.width - 1) / 2) / camera.focalPx;
  const dv = (pixel.y - (camera.height - 1) / 2) / camera.focalPx;
  const distorted = Math.hypot(du, dv);
  let r = distorted;
  for (let i = 0; i < 20; i++) r = distorted / (1 + camera.k1 * r * r);
  const undo = distorted === 0 ? 1 : r / distorted;
  const u = du * undo;
  const v = dv * undo;
  const n = Math.hypot(u, v, 1);
  return [u / n, v / n, 1 / n];
}

export function skyToPixel({ camera, rotation: m }: Solution, sky: RaDec): Pixel | null {
  const [x, y, z] = toVector(sky);
  return project(camera, [
    m[0] * x + m[1] * y + m[2] * z,
    m[3] * x + m[4] * y + m[5] * z,
    m[6] * x + m[7] * y + m[8] * z,
  ]);
}

/**
 * With the calibrated telescope pixel, this gives the telescope's aim.
 * To calibrate, apply `skyToPixel` to the star centered in the eyepiece.
 */
export function pixelToSky({ camera, rotation: m }: Solution, pixel: Pixel): RaDec {
  const [x, y, z] = unproject(camera, pixel);
  return toRaDec([
    m[0] * x + m[3] * y + m[6] * z,
    m[1] * x + m[4] * y + m[7] * z,
    m[2] * x + m[5] * y + m[8] * z,
  ]);
}
