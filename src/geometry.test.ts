import { expect, test } from "vitest";
import { pixelToSky, separation, skyToPixel } from "./geometry";
import type { Mat3, Solution } from "./types";

const ARCSEC = Math.PI / 180 / 3600;

// An arbitrary rotation: about z by 0.7, then about x by -1.1.
const [cz, sz, cx, sx] = [Math.cos(0.7), Math.sin(0.7), Math.cos(-1.1), Math.sin(-1.1)];
const rotation: Mat3 = [cz, -sz, 0, cx * sz, cx * cz, -sx, sx * sz, sx * cz, cx];

const solution: Solution = {
  camera: { width: 4032, height: 3024, focalPx: 2900, k1: -0.05 },
  rotation,
  matchedStars: 0,
  rmsPx: 0,
};

test("pixel to sky and back, out to the corners with distortion", () => {
  for (const pixel of [{ x: 0, y: 0 }, { x: 4031, y: 3023 }, { x: 2015.5, y: 1511.5 }, { x: 2300, y: 1410 }]) {
    const back = skyToPixel(solution, pixelToSky(solution, pixel));
    expect(back?.x).toBeCloseTo(pixel.x, 3);
    expect(back?.y).toBeCloseTo(pixel.y, 3);
  }
});

test("directions behind the camera have no pixel", () => {
  const { ra, dec } = pixelToSky(solution, { x: 2015.5, y: 1511.5 });
  expect(skyToPixel(solution, { ra: ra + Math.PI, dec: -dec })).toBeNull();
});

test("separation is accurate for tiny angles", () => {
  expect(separation({ ra: 1, dec: 0 }, { ra: 1 + ARCSEC, dec: 0 }) / ARCSEC).toBeCloseTo(1, 6);
});
