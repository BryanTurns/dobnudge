/**
 * Turns what a browser reports about the phone's orientation into rotations.
 *
 * Earth axes here are east, north, up. Phone axes are the W3C ones: x to the
 * right of the portrait screen, y to its top, z out of the glass.
 */
import type { Mat3, Vec3 } from "../types";
import { DEG, toQuat, wrap } from "./math";

/** The way the rear camera looks, in phone axes. */
export const REAR: Vec3 = [0, 0, -1];

/**
 * Phone axes to earth axes, from DeviceOrientationEvent angles in degrees.
 * Safari's alpha starts from an arbitrary direction, so there "north" is only
 * a fixed direction on the horizon until `NorthTracker` finds the real one.
 */
export function earthFromPhone(alpha: number, beta: number, gamma: number): Mat3 {
  const cz = Math.cos(alpha * DEG), sz = Math.sin(alpha * DEG);
  const cx = Math.cos(beta * DEG), sx = Math.sin(beta * DEG);
  const cy = Math.cos(gamma * DEG), sy = Math.sin(gamma * DEG);
  return [
    cz * cy - sz * sx * sy, -cx * sz, cy * sz * sx + cz * sy,
    cy * sz + cz * sx * sy, cz * cx, sz * sy - cz * cy * sx,
    -cx * sy, sx, cx * cy,
  ];
}

/**
 * Phone axes to camera axes as in src/types.ts, for a page turned by
 * `screen.orientation.angle` degrees: +x right on the page, +y down it, +z out
 * of the rear camera.
 */
export function cameraFromPhone(screenAngle: number): Mat3 {
  const c = Math.round(Math.cos(screenAngle * DEG));
  const s = Math.round(Math.sin(screenAngle * DEG));
  return [c, -s, 0, -s, -c, 0, 0, 0, -1];
}

/**
 * The headings a phone in this pose could report, clockwise from north in
 * radians. They agree when it lies flat and drift apart as it is raised.
 */
export function possibleHeadings(pose: Mat3): { untilted: number; topEdge: number } {
  const [w, , , z] = toQuat(pose);
  return {
    // What is left after undoing the tilt by the shortest way. Measurements on an iPhone match this one:
    // https://github.com/AR-js-org/locar.js/pull/39
    untilted: wrap(-2 * Math.atan2(z, w)),
    topEdge: Math.atan2(pose[1], pose[4]),
  };
}
