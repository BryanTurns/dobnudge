/**
 * Types shared between modules. Angles are radians, sky coordinates are J2000.
 *
 * Camera axes: +x right in the image, +y down, +z out of the lens.
 * Pixel (0, 0) is the center of the top-left pixel.
 */
export type Vec3 = readonly [number, number, number];

/** Row-major 3x3 matrix. */
export type Mat3 = readonly [number, number, number, number, number, number, number, number, number];

export interface RaDec {
  ra: number;
  dec: number;
}

export interface Pixel {
  x: number;
  y: number;
}

/** Linear or near-linear luminance, row-major, any scale. */
export interface Frame {
  width: number;
  height: number;
  data: Float32Array;
}

export interface DetectedStar extends Pixel {
  flux: number;
}

export interface CameraModel {
  width: number;
  height: number;
  /** Focal length in pixels. */
  focalPx: number;
  /** Radial distortion: r_distorted = r * (1 + k1 * r^2), r in focal lengths. */
  k1: number;
}

/** Where the camera was pointing for one frame. */
export interface Solution {
  camera: CameraModel;
  /** Rotates a J2000 unit vector into camera axes. */
  rotation: Mat3;
  matchedStars: number;
  rmsPx: number;
}
