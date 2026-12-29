/**
 * Corrections to the phone's own idea of where it points.
 *
 * The compass can be wrong by tens of degrees, gravity by about one. So a
 * correction is mostly a turn about the vertical, plus a small rotation fixed to
 * the phone for the camera not looking exactly square out of its back.
 */
import type { Mat3, Vec3 } from "../types";
import { apply, DEG, limitRotation, multiply, rotateZ, rotationBetween, transpose, wrap } from "./math";

export interface Correction {
  /** Turn of the gyro's earth axes, counterclockwise, that gives east, north, up. */
  yaw: number;
  /** Applied in phone axes. */
  tilt: Mat3;
}

/** More than this is not a sensor error but the wrong star. */
export const MAX_TILT = 12 * DEG;
/** Above this, a small aiming error becomes a large error in compass direction. */
export const MAX_ALIGN_ALTITUDE = 75 * DEG;

/** Earth axes (east, north, up) to phone axes. */
export function phoneFromEarth(pose: Mat3, { yaw, tilt }: Correction): Mat3 {
  return multiply(tilt, transpose(pose), rotateZ(-yaw));
}

/** Altitude the phone reports for one of its own directions. It needs no compass. */
export function altitudeOf(pose: Mat3, ray: Vec3): number {
  return Math.asin(Math.max(-1, Math.min(1, apply(pose, ray)[2])));
}

/**
 * Changes a correction so that `target`, a direction in earth axes, falls on
 * `ray`, a direction in phone axes. Azimuth goes into the yaw and what is left
 * into the tilt, which stops at MAX_TILT.
 */
export function alignRay(pose: Mat3, target: Vec3, ray: Vec3, from: Correction): Correction {
  const seen = apply(pose, apply(transpose(from.tilt), ray));
  const yaw = wrap(Math.atan2(target[1], target[0]) - Math.atan2(seen[1], seen[0]));
  const now = apply(phoneFromEarth(pose, { yaw, tilt: from.tilt }), target);
  return { yaw, tilt: limitRotation(multiply(rotationBetween(now, ray), from.tilt), MAX_TILT) };
}

/**
 * The correction that makes the pose equal a rotation measured some other way,
 * such as a plate solve. `rotation` takes earth axes to phone axes.
 */
export function alignRotation(pose: Mat3, rotation: Mat3): Correction {
  const m = multiply(pose, rotation);
  // The yaw that leaves the smallest rotation for the tilt.
  const yaw = Math.atan2(m[1] - m[3], m[0] + m[4]);
  return { yaw, tilt: multiply(rotation, rotateZ(yaw), pose) };
}
