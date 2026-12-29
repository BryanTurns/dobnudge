import type { Mat3, Pixel, Vec3 } from "../types";
import { DEG, wrap } from "./math";

/**
 * Stereographic, unlike the lens model in src/geometry.ts: constellations keep
 * their shape at wide angles instead of stretching toward the corners.
 */
export interface View {
  width: number;
  height: number;
  /** Angle across the longer side of the screen. */
  fov: number;
}

export const MIN_FOV = 12 * DEG;
export const MAX_FOV = 120 * DEG;

/** Pixels per radian at the center. */
export function viewScale({ width, height, fov }: View): number {
  return Math.max(width, height) / (4 * Math.tan(fov / 4));
}

/** Null for directions far behind the viewer, which would land far off screen. */
export function projectView(view: View, [x, y, z]: Vec3): Pixel | null {
  if (z < -0.5) return null;
  const k = (2 * viewScale(view)) / (1 + z);
  return { x: view.width / 2 + k * x, y: view.height / 2 + k * y };
}

export function unprojectView(view: View, { x, y }: Pixel): Vec3 {
  const k = 2 * viewScale(view);
  const u = (x - view.width / 2) / k;
  const v = (y - view.height / 2) / k;
  const d = 1 + u * u + v * v;
  return [(2 * u) / d, (2 * v) / d, (2 - d) / d];
}

export const clampFov = (fov: number) => Math.max(MIN_FOV, Math.min(MAX_FOV, fov));

/** Unit vector in east, north, up axes. Azimuth is clockwise from north. */
export function earthVector(az: number, alt: number): Vec3 {
  return [Math.cos(alt) * Math.sin(az), Math.cos(alt) * Math.cos(az), Math.sin(alt)];
}

export function earthAngles([e, n, u]: Vec3): { az: number; alt: number } {
  const az = Math.atan2(e, n);
  return { az: az < 0 ? az + 2 * Math.PI : az, alt: Math.atan2(u, Math.hypot(e, n)) };
}

/** Earth axes to camera axes for a level view, for moving the view by hand. */
export function levelCamera(az: number, alt: number): Mat3 {
  const [x, y, z] = earthVector(az, alt);
  const [dx, dy, dz] = earthVector(az, alt - Math.PI / 2);
  return [Math.cos(az), -Math.sin(az), 0, dx, dy, dz, x, y, z];
}

/** Moves a level view so that the sky follows a finger dragged by dx, dy pixels. */
export function dragLevel(view: View, { az, alt }: { az: number; alt: number }, dx: number, dy: number) {
  const scale = viewScale(view);
  return {
    az: wrap(az - dx / scale / Math.max(0.2, Math.cos(alt))),
    alt: Math.max(-Math.PI / 2, Math.min(Math.PI / 2, alt + dy / scale)),
  };
}


/** The shortest way to turn from the middle of the view to a direction in camera axes. */
export function guideTo([x, y, z]: Vec3): { angle: number; x: number; y: number } {
  const across = Math.hypot(x, y);
  // Exactly behind, every way is as short.
  return { angle: Math.atan2(across, z), x: across ? x / across : 1, y: across ? y / across : 0 };
}
